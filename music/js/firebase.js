/**
 * Firebase Realtime Database oda istemcisi (Anonymous Auth + oda şifresi).
 *
 * SDK yalnızca odaya girerken indirilir: ağ yavaşsa ya da SDK'ya ulaşılamıyorsa
 * giriş ekranı yine çalışır ve ne olduğunu söyler.
 */
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const APP_NAME = "birlikte-dinle";
const WRITE_TIMEOUT = 8_000;
const CONNECT_TIMEOUT = 12_000;

let sdk = null;

async function loadSdk() {
  if (!sdk) {
    const [app, auth, database] = await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-database.js`),
    ]);
    sdk = { ...app, ...auth, ...database };
  }
  return sdk;
}

function withTimeout(promise, ms, code) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(code), { code })), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Odadakilerin listesi sohbetin içinde, bu önekle durur; mesaj kimlikleri "-" ile başladığı için
 * karışmaz. Ayrı bir alan açmak yayındaki Firebase kurallarını yeniden yayınlamayı gerektirirdi.
 */
const HERE_PREFIX = "oda-";
const HERE_BEAT = 45_000; // odadayım işareti bu aralıkla yenilenir
const HERE_TTL = 150_000; // bu kadar yenilenmeyen işaret, sahibi gitmiş sayılır

const clip = (value, max) => String(value || "Dinleyici").slice(0, max);

export class RoomClient {
  constructor() {
    this.app = null;
    this.db = null;
    this.uid = null;
    this.roomKey = null;
    this.connected = false;
    this.offset = 0;
    this.unsubs = [];
    this.name = "";
    this.hereId = null;
    this.hereOk = false; // işaretim yazılabildi mi
    this.here = {}; // odadakiler: { oda-…: { sender } }
    this.guard = null; // Firebase'e bırakılan "ben kopunca" emri: "all" sohbeti, "me" yalnızca beni siler
  }

  /** Firebase sunucusunun saati. Telefonun saati yanlış olsa da sıra ve süre doğru kalır. */
  now() {
    return Date.now() + this.offset;
  }

  /**
   * @param {{create?: boolean, emulator?: object|null}} options
   *   create: odada daha önce hiç sunucu çalışmamış olsa da gir (ilk kurulum)
   */
  async connect(firebaseConfig, roomKey, handlers, { name = "", create = false, emulator = null } = {}) {
    await this.disconnect();
    this.name = name;
    let joinedAt;
    try {
      joinedAt = await withTimeout(this._open(firebaseConfig, roomKey, create, emulator), CONNECT_TIMEOUT, "app/timeout");
    } catch (err) {
      await this.disconnect();
      throw err;
    }

    const { onValue, query, limitToLast, orderByChild, startAt } = sdk;
    const listen = (target, cb) => {
      this.unsubs.push(onValue(target, (snap) => cb(snap.val()), (err) => handlers.onLost?.(err)));
    };
    listen(this._info("serverTimeOffset"), (val) => { this.offset = Number(val) || 0; });
    listen(this._info("connected"), (val) => {
      this.connected = val === true;
      this.guard = null; // kopunca emirler uygulanmış, silinmiştir
      if (this.connected) this._announce().then(() => this._guardChat());
      handlers.onConnection?.(this.connected);
    });
    this.onHere = handlers.onHere;
    listen(this._hereQuery(), (val) => {
      const lost = this.here[this.hereId] && !val?.[this.hereId];
      this.here = val || {};
      if (lost && this.hereOk && this.connected) this._announce(); // geç kopan birinin silme emri beni de sildi
      this._guardChat();
      this.onHere?.(this._others(this.here).map((v) => v.sender));
    });
    const beat = setInterval(() => this._beat(), HERE_BEAT);
    this.unsubs.push(() => clearInterval(beat));
    listen(this._ref("player"), (val) => handlers.onPlayer?.(val));
    listen(this._ref("queue"), (val) => handlers.onQueue?.(val));
    listen(this._ref("control"), (val) => handlers.onControl?.(val));
    listen(this._ref("server"), (val) => handlers.onServer?.(val));
    listen(this._ref("lastError"), (val) => handlers.onError?.(val));
    // Yalnızca ben girdikten sonra yazılanlar istenir; öncekiler bu cihaza hiç inmez.
    listen(query(this._ref("chat"), orderByChild("at"), startAt(joinedAt), limitToLast(100)), (val) => {
      handlers.onChat?.(val || {});
    });
  }

  async _open(firebaseConfig, roomKey, create, emulator) {
    const {
      initializeApp, getAuth, connectAuthEmulator, signInAnonymously,
      getDatabase, connectDatabaseEmulator, get,
    } = await loadSdk();

    this.roomKey = roomKey;
    // Ad sabit: aynı tarayıcı her açılışta aynı anonim hesapla girer. Böylece eski
    // mesajların kendi tarafında kalır ve Firebase'de her açılışta yeni hesap birikmez.
    this.app = initializeApp(firebaseConfig, APP_NAME);
    const auth = getAuth(this.app);
    this.db = getDatabase(this.app, firebaseConfig.databaseURL);

    if (emulator) {
      connectAuthEmulator(auth, `http://${emulator.authHost}`, { disableWarnings: true });
      const parsed = new URL(emulator.dbUrl);
      connectDatabaseEmulator(this.db, parsed.hostname, Number(parsed.port) || 9000);
    }

    const cred = await signInAnonymously(auth);
    this.uid = cred.user?.uid || null;

    // Hem erişimi dener hem de odayı: her şifre ayrı bir oda açtığı için yanlış yazılan
    // şifre hata vermez, boş bir odaya düşürür. Sunucusu hiç olmamış oda bunun işaretidir.
    const server = await get(this._ref("server"));
    if (!server.exists() && !create) {
      throw Object.assign(new Error("room-not-found"), { code: "app/room-not-found" });
    }
    return this._enter();
  }

  // ==================== ODADAKİLER VE SOHBETİN SİLİNMESİ ====================
  //
  // Sohbet saklanmaz. Odadaki son kişi, Firebase'e "bağlantım kopunca sohbeti sil" emrini bırakır
  // (onDisconnect). Emri Firebase'in kendisi uygular: sekme kapansa da, telefon kilitlense de,
  // internet kesilse de. İki kişi aynı anda koparsa emir boşta kalabilir; onu da sıradaki giren
  // (aşağıda) ya da sunucu temizler.
  //
  // Odada olan herkes "oda-…" kaydını 45 saniyede bir yeniler. Kapanışta silinememiş bir kayıt bu
  // yüzden en çok 2,5 dakika "odada biri var" dedirtebilir, sohbeti yaşatmaya devam edemez.
  // Kayıttaki saat eksi işaretlidir: saate göre istenen mesajların arasına hiç karışmaz.

  _hereQuery() {
    const { query, orderByKey, startAt, endAt } = sdk;
    return query(this._ref("chat"), orderByKey(), startAt(HERE_PREFIX), endAt(`${HERE_PREFIX}\uf8ff`));
  }

  /** Şu an gerçekten odada olan diğer kişiler. Aynı tarayıcının eski sekmesi kişi sayılmaz. */
  _others(here) {
    return Object.entries(here || {}).filter(([id, v]) => id !== this.hereId && v?.uid !== this.uid
      && this.now() - Math.abs(Number(v?.at) || 0) < HERE_TTL).map(([, v]) => v);
  }

  /** Odaya girer; girişin sunucu saatini döndürür. Odada kimse yoksa önce kalmış her şeyi siler. */
  async _enter() {
    const { get, remove, onValue } = sdk;
    this.offset = await new Promise((resolve) => {
      onValue(this._info("serverTimeOffset"), (snap) => resolve(Number(snap.val()) || 0), () => resolve(0), { onlyOnce: true });
    });
    this.here = (await get(this._hereQuery())).val() || {};
    if (!this._others(this.here).length) await remove(this._ref("chat"));
    this.hereId = HERE_PREFIX + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    const joinedAt = this.now();
    await this._announce();
    return joinedAt;
  }

  /** Odadayım işaretini koyar ya da yeniler. */
  async _announce() {
    const me = this._ref(`chat/${this.hereId}`);
    const beat = { sender: clip(this.name, 40), text: "odada", at: -this.now(), uid: this.uid };
    this.hereOk = false;
    try {
      if (!this.guard) {
        this.guard = "me";
        await Promise.all([sdk.onDisconnect(me).remove(), sdk.set(me, beat)]);
      } else {
        await sdk.set(me, beat);
      }
      this.hereOk = true;
    } catch { /* bağlantı yok; gelince ya da bir sonraki yenilemede yeniden denenir */ }
  }

  /** Odada tek ben varsam kopuşum bütün sohbeti siler; başkası varsa yalnızca adımı. */
  _guardChat() {
    if (!this.connected || !this.hereId) return;
    const guard = this._others(this.here).length ? "me" : "all";
    if (guard === this.guard) return;
    this.guard = guard;
    const chat = sdk.onDisconnect(this._ref("chat"));
    const done = guard === "all"
      ? chat.remove()
      : Promise.all([chat.cancel(), sdk.onDisconnect(this._ref(`chat/${this.hereId}`)).remove()]);
    done.catch(() => { this.guard = null; });
  }

  _beat() {
    if (!this.connected) return;
    this._announce();
    this._guardChat();
    this.onHere?.(this._others(this.here).map((v) => v.sender));
  }

  setName(name) {
    this.name = name;
    this._beat();
  }

  /**
   * Sayfa uzun süre arkada kalınca (başka uygulama, kilit ekranı) odadan çıkılmış sayılır:
   * bağlantı kapanır, yalnızsa sohbet silinir. Geri dönünce kendiliğinden bağlanır.
   */
  setAway(away) {
    if (!this.db) return;
    if (away) sdk.goOffline(this.db);
    else {
      sdk.goOnline(this.db);
      this._beat();
    }
  }

  _info(name) {
    return sdk.ref(this.db, `.info/${name}`);
  }

  _ref(sub) {
    return sdk.ref(this.db, `rooms/${this.roomKey}/${sub}`);
  }

  /**
   * Bağlantı yokken yazma başlatılmaz. Firebase onu saklayıp sonradan gönderir;
   * "sıradaki" komutunun dakikalar sonra işlemesi istenen bir şey değil.
   */
  _write(start) {
    if (!this.db || !this.connected) {
      return Promise.reject(Object.assign(new Error("offline"), { code: "app/offline" }));
    }
    return withTimeout(start(), WRITE_TIMEOUT, "app/timeout");
  }

  _control(fields) {
    return this._write(() => sdk.update(this._ref("control"), fields));
  }

  async addQueueItem({ url, type = "video", title = null, thumbnail = null, addedBy, after = 0 }) {
    const payload = {
      url: String(url).slice(0, 600),
      type: type === "playlist" ? "playlist" : "video",
      addedBy: clip(addedBy, 40),
      addedAt: sdk.serverTimestamp(),
      // Her zaman sıranın sonuna: iki telefonun saati farklı olsa da öne kaçmaz.
      order: Math.max(this.now(), after + 1),
    };
    if (title) payload.title = String(title).slice(0, 300);
    if (thumbnail) payload.thumbnail = String(thumbnail).slice(0, 500);
    const target = sdk.push(this._ref("queue"));
    await this._write(() => sdk.set(target, payload));
    return target.key;
  }

  removeQueueItem(id) {
    return this._write(() => sdk.remove(this._ref(`queue/${id}`)));
  }

  /** Silinen parçayı eski yerine koyar. */
  restoreQueueItem({ id, ...item }) {
    return this._write(() => sdk.set(this._ref(`queue/${id}`), item));
  }

  moveQueueItem(id, order) {
    return this._write(() => sdk.update(this._ref(`queue/${id}`), { order }));
  }

  clearQueue() {
    return this._write(() => sdk.remove(this._ref("queue")));
  }

  setPaused(paused) {
    return this._control({ paused: Boolean(paused) });
  }

  /** Duraklatılmışken geçilen şarkı da çalar; yoksa sessizlik sürer. */
  skip(by) {
    return this._control({ skip: { at: sdk.serverTimestamp(), by: clip(by, 40) }, paused: false });
  }

  /**
   * Çalan şarkıyı verilen saniyeye alır. "skip" komutunun "by" alanında gider, çünkü yayındaki
   * Firebase kuralları control altında yeni alan kabul etmez. 1.1 öncesi sunucu bunu "sıradaki"
   * sanır; bu yüzden yalnızca canSeek() doğruysa çağrılır.
   */
  seek(seconds, trackId) {
    return this._control({ skip: { at: sdk.serverTimestamp(), by: `seek:${Math.round(seconds)}:${trackId}` } });
  }

  /** Ses kalitesi de aynı yoldan gider; yalnızca 1.2 ve sonrası sunucuya yollanır. */
  setQuality(kbps) {
    return this._control({ skip: { at: sdk.serverTimestamp(), by: `kalite:${kbps}` } });
  }

  wake() {
    return this._control({ active: true, paused: false });
  }

  sleep() {
    return this._control({ active: false });
  }

  shutdownServer(by) {
    return this._control({ shutdown: { at: sdk.serverTimestamp(), by: clip(by, 40) } });
  }

  sendChat({ sender, text }) {
    const payload = { sender: clip(sender, 40), text: String(text).slice(0, 500), at: sdk.serverTimestamp() };
    if (this.uid) payload.uid = this.uid;
    return this._write(() => sdk.set(sdk.push(this._ref("chat")), payload));
  }

  async disconnect() {
    for (const unsub of this.unsubs.splice(0)) unsub();
    const app = this.app;
    this.app = null;
    this.db = null;
    this.uid = null;
    this.roomKey = null;
    this.connected = false;
    this.here = {};
    this.hereId = null;
    this.guard = null;
    if (app) await sdk.deleteApp(app).catch(() => { /* zaten kapanmış */ });
  }
}

export function formatFirebaseError(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  const has = (text) => code.includes(text) || msg.includes(text);

  if (code === "app/offline") return "İnternet bağlantısı yok. Bağlantı gelince tekrar dene.";
  if (code === "app/timeout") return "Yanıt gelmedi. İnternetini kontrol edip tekrar dene.";
  if (has("dynamically imported module") || has("Importing a module") || has("network-request-failed")) {
    return "Bağlanılamadı. İnternetini kontrol edip tekrar dene.";
  }
  if (has("operation-not-allowed") || has("ADMIN_ONLY_OPERATION")) {
    return "Firebase'de anonim giriş kapalı. Authentication > Sign-in method bölümünden Anonymous'u aç.";
  }
  if (has("api-key-not-valid")) return "Firebase API anahtarı geçersiz. Bağlantı ayarlarını kontrol et.";
  if (/permission.denied/i.test(code + msg)) {
    return "Firebase bu işleme izin vermedi. database.rules.json kuralları yayınlanmış mı, kontrol et.";
  }
  return msg || "Bağlanılamadı.";
}
