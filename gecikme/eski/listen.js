/**
 * Yayını sayfanın içinde çalar. Yayın canlıdır: durdurulup yeniden açılınca kaldığı yerden değil,
 * şu andan devam eder. Bağlantı koparsa ya da link değişirse kullanıcı durdurana kadar yeniden dener.
 *
 * state: "off", "connecting", "playing", "retrying" (ses gelmedi, yeniden deneniyor),
 *        "waiting" (yayın uykuda ya da link yenileniyor), "held" (telefon ya da başka uygulama duraklattı)
 */
const RETRY = [1500, 3000, 6000, 10_000, 10_000, 10_000, 20_000, 30_000]; // uzun kesintide telefon boşuna çalışmasın
const SILENT_FOR = 15_000; // bu kadar süre ilerlemezse bağlantı ölmüştür
const TOO_LATE = 14; // tampon bu kadar saniyeyi aşarsa canlıya atla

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
    const { currentTime, buffered } = this.audio;
    if (currentTime !== this.last) {
      this.last = currentTime;
      this.since = Date.now();
    } else if (Date.now() - this.since > SILENT_FOR) {
      this._failed();
      return;
    }
    const end = buffered.length ? buffered.end(buffered.length - 1) : 0;
    if (this.state === "playing" && end - currentTime > TOO_LATE) this.audio.currentTime = end - 4;
  }

  _connect(state) {
    clearTimeout(this.timer);
    this.since = Date.now();
    this._set(state);
    // Aynı adres yeniden verilirse tarayıcı yarım kalan eski yanıtı kullanabilir.
    this._live = `${this.url}${this.url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    const session = ++this.session;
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
