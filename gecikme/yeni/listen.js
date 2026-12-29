/**
 * Yayını sayfanın içinde çalar. Yayın canlıdır: durdurulup yeniden açılınca kaldığı yerden değil,
 * şu andan devam eder. Tarayıcı birkaç saniyelik sesi önden biriktirir; odadaki komutlar bu birikeni
 * beklemesin diye eski ses hemen susar, sunucu komutu uygulayınca yenisine bağlanılır. Bağlantı koparsa ya da link değişirse kullanıcı durdurana kadar yeniden dener.
 *
 * state: "off", "connecting", "playing", "retrying" (ses gelmedi, yeniden deneniyor),
 *        "waiting" (yayın uykuda ya da link yenileniyor), "held" (telefon ya da başka uygulama duraklattı)
 */
import { storage } from "./storage.js?v=12";
import { isIOS, tagStream } from "./utils.js?v=12";

const PAGE = Math.random().toString(36).slice(2, 8) || "0"; // aynı cihazdaki iki sekme birbirini kapatmasın
const RETRY = [1500, 3000, 6000, 10_000, 10_000, 10_000, 20_000, 30_000]; // uzun kesintide telefon boşuna çalışmasın
const SILENT_FOR = 15_000; // bu kadar süre ilerlemezse bağlantı ölmüştür
const TOO_LATE = 10; // canlıdan bu kadar geri kalan yeniden bağlanır; azı duyulmadan hızlanarak kapatılır
const LAG = 4; // iki cihaz da canlıyı bu kadar saniye geriden çalar: hem aynı yerdedirler hem kısa kopmada ses kesilmez
const ASK_EVERY = 15_000;
const ANSWER_IN = 8000; // komut verildi ama sunucudan ses çıkmadıysa susmayı bırak

export class Listener {
  constructor(onChange) {
    this.onChange = onChange;
    this.state = "off";
    this.url = "";
    this.failures = 0;
    this.reachable = null; // başarısızlıktan sonra: sunucu telefonuna ulaşılıyor mu
    this.blocked = false; // tarayıcı dokunuş olmadan ses açtırmadı
    this.timer = 0;
    this.watch = 0;
    this.heldAt = 0;
    this.last = 0; // en son görülen çalma yeri ve zamanı
    this.since = 0;
    this.hushed = 0;
    this.edge = null; // sunucunun bu bağlantıya kaç saniyelik ses verdiği ve bunu ne zaman söylediği
    this.asked = 0;
    this.lags = [];
    this.steer = null; // hızı değiştirmeye başlarkenki gecikme ve zaman
    this.steady = false; // bu tarayıcıda hız gecikmeyi değiştirmiyor, dokunma
    this.session = 0; // eski denemelerin yanıtı yenisini bozmasın
  }

  get on() { return this.state !== "off"; }

  /** Ses geliyor ya da gelmek üzere: sayfa arkadayken de odada kalınmalı. */
  get busy() { return ["connecting", "playing", "retrying"].includes(this.state); }

  start(url) {
    this.audio ??= this._createAudio();
    this.url = url;
    this.failures = 0;
    this.reachable = null;
    this.blocked = false;
    if (!url) {
      this._set("waiting");
      return;
    }
    this._connect("connecting");
  }

  stop() {
    this.blocked = false;
    this._drop();
    this.url = "";
    this._set("off");
  }

  /** Kilit ekranındaki duraklatma: ses susar, bildirim ve düğmesi kalır. */
  hold() {
    if (this.busy) this.audio.pause();
  }

  /** Odadaki link her değiştiğinde çağrılır; boş link "şu an yayın yok" demektir. */
  follow(url) {
    if (!this.on || url === this.url) return;
    this.url = url;
    if (this.state === "held") return;
    if (url) {
      this.failures = 0;
      this.reachable = null;
      this._connect("connecting");
    } else {
      this._drop();
      this._set("waiting");
    }
  }

  /**
   * Odada durdur, atla ya da gezin komutu verildi: tampondaki birkaç saniyelik eski ses beklenmeden susar.
   * Kilitli iPhone'da susturulan sayfa uyutulabilir; orada ses birkaç saniye sonra kendiliğinden durur.
   */
  hush() {
    if (!this.busy || (document.hidden && isIOS())) return;
    this.audio.muted = true;
    clearTimeout(this.hushed);
    this.hushed = setTimeout(() => this._unhush(), ANSWER_IN);
  }

  /** Sunucu duraklattı: tampondaki eski ses bitip sessizlik gelince sesi açar, sayfa arkada uyutulmasın. */
  settle() {
    if (!this.audio?.muted) return;
    clearTimeout(this.hushed);
    this.hushed = setTimeout(() => this._unhush(), ((this._lag() ?? LAG) + 2) * 1000);
  }

  /** Sunucu yeni sese geçti: eski tamponu bırakıp yeni sesin başından bağlanır. */
  jump() {
    if (!this.busy) return;
    if (document.hidden && isIOS()) return; // kilitli iPhone'da çalan sese dokunma, yenisi arkasından gelir
    this.failures = 0;
    this._connect(this.state);
  }

  /** Sunucu yeni sesi peşin göndermiş olabilir: ne kadar geride olunduğu yeniden sorulur. */
  recheck() {
    this.edge = null;
    this.asked = 0;
    this.lags = [];
    this.steady = false;
  }

  _unhush() {
    clearTimeout(this.hushed);
    if (this.audio) this.audio.muted = false;
  }

  _createAudio() {
    const audio = new Audio();
    audio.preload = "none";
    audio.addEventListener("playing", () => {
      if (!this.on || !audio.src) return;
      this.failures = 0;
      this.reachable = null;
      this._set("playing");
    });
    for (const name of ["error", "ended"]) audio.addEventListener(name, () => this._failed());
    audio.addEventListener("pause", () => {
      // Kendi durdurmamızda src boştur. Kalanı: telefon araması, kulaklığın çıkması, bildirimdeki düğme.
      if (!this.busy || audio.ended || audio.error || !audio.hasAttribute("src")) return;
      this.heldAt = Date.now();
      this._set("held");
    });
    audio.addEventListener("play", () => {
      if (this.state !== "held") return;
      if (Date.now() - this.heldAt > 2000 || audio.src !== this._live) this.start(this.url);
      else this._set("connecting");
    });
    return audio;
  }

  _set(state) {
    if (this.state === state) return;
    this.state = state;
    clearInterval(this.watch);
    if (this.busy) this.watch = setInterval(() => this._check(), 1000);
    this.onChange();
  }

  /** Ses ilerliyor mu, canlıdan geri mi kaldı? */
  _check() {
    const { currentTime } = this.audio;
    if (currentTime !== this.last) {
      this.last = currentTime;
      this.since = Date.now();
    } else if (Date.now() - this.since > SILENT_FOR) {
      this._failed();
      return;
    }
    if (this.state !== "playing" || tagStream(this.url, "") === this.url) return;
    if (Date.now() - this.asked > ASK_EVERY) this._askEdge();
    const lag = this._lag();
    if (lag > TOO_LATE) this._connect("playing");
    else if (lag !== null) this._keepPace(lag);
  }

  /** Sunucunun son ürettiği sesin kaç saniye gerisinde çalıyor. Bilinmiyorsa null. */
  _lag() {
    if (!this.edge) return null;
    const lag = this.edge.seconds + (performance.now() - this.edge.at) / 1000 - this.audio.currentTime;
    return lag > 0 && lag < 60 ? lag : null;
  }

  /** Tarayıcı ne kadar geride olduğunu bilmez (audio.buffered yalnızca çözdüğü kadarını gösterir), sunucu bilir. */
  async _askEdge() {
    this.asked = Date.now();
    const session = this.session;
    const from = performance.now();
    try {
      const { search } = new URL(this._live);
      const reply = await fetch(`${this.url}/burada${search}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const seconds = Number(reply.headers.get("content-type")?.includes("json") && (await reply.json()).seconds);
      const to = performance.now();
      if (session !== this.session || !(seconds > 0) || to - from > 1500) return;
      this.edge = { seconds, at: (from + to) / 2 };
    } catch { /* bir dahakine */ }
  }

  /** Geride ya da önde kalan cihaz, tonu değişmeden yüzde birkaç hızlanıp yavaşlayarak diğerinin yerine gelir. */
  _keepPace(lag) {
    this.lags = [...this.lags, lag].slice(-3);
    if (this.steady || this.lags.length < 3) return;
    const now = [...this.lags].sort((a, b) => a - b)[1];
    const off = now - LAG;
    if (this.steer) {
      const { from, at } = this.steer;
      if (Math.abs(off) < 0.05 || (from > LAG) !== (off > 0)) this._setPace(1);
      else if (Date.now() - at > 20_000) {
        this.steady = Math.abs(now - from) < 0.3;
        if (this.steady) this._setPace(1);
        else this.steer = { from: now, at: Date.now() };
      } else this.audio.playbackRate = this._pace(off);
    } else if (Math.abs(off) > 0.15 && this._pace(off) !== 1) {
      this.steer = { from: now, at: Date.now() };
      this._setPace(this._pace(off));
    }
  }

  /** Kulağın seçemeyeceği bir hız farkı. Ses zaten zor yetişiyorsa hızlanmaz, yoksa kesilirdi. */
  _pace(off) {
    const { currentTime, buffered } = this.audio;
    const ready = buffered.length ? buffered.end(buffered.length - 1) - currentTime : 0;
    if (off > 0 && ready < 1.5) return 1;
    return off > 1.5 ? 1.07 : off > 0 ? 1.03 : 0.97;
  }

  _setPace(rate) {
    if (rate === 1) this.steer = null;
    this.audio.playbackRate = rate;
  }

  _connect(state) {
    clearTimeout(this.timer);
    this.since = Date.now();
    this._set(state);
    // Aynı adres yeniden verilirse tarayıcı yarım kalan eski yanıtı kullanabilir.
    // Sunucu aynı sayfanın bir önceki bağlantısını bu numaralardan tanır ve hemen kapatır.
    const url = tagStream(this.url, `${storage.getDevice()}.${PAGE}`);
    this._live = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    const session = ++this.session;
    this._unhush();
    this.recheck();
    this._setPace(1);
    this.audio.src = this._live;
    this.audio.play().catch((err) => {
      if (session !== this.session || err?.name !== "NotAllowedError") return; // kalanı "error" olayına düşer
      this._drop();
      this.url = "";
      this.blocked = true;
      this._set("off");
    });
  }

  _drop() {
    clearTimeout(this.timer);
    this.session += 1;
    if (!this.audio) return;
    this._unhush();
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  _failed() {
    if (!this.busy || !this.audio.hasAttribute("src")) return;
    this._drop();
    const wait = RETRY[Math.min(this.failures, RETRY.length - 1)];
    this.failures += 1;
    this._set("retrying");
    this.onChange();
    this._probe();
    this.timer = setTimeout(() => this._connect("retrying"), wait);
  }

  /** Ses neden gelmiyor: telefona mı ulaşılamıyor, yoksa yayın mı susmuş? */
  async _probe() {
    const session = this.session;
    let ok = false;
    try {
      const reply = await fetch(`${this.url.split("?")[0]}/burada`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      ok = reply.ok;
    } catch { /* ulaşılamadı */ }
    if (this.state !== "retrying" || session > this.session + 1) return;
    this.reachable = ok;
    this.onChange();
  }
}

/** Sayfa https olduğundan tarayıcı ev ağındaki http yayını çalmaz; ona VLC gerekir. */
export const playsHere = (url) => /^https:/i.test(url) || (location.protocol === "http:" && /^http:/i.test(url));
