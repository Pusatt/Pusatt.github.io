import { Listener, playsHere } from "./listen.js?v=7";
import { RoomClient, formatFirebaseError } from "./firebase.js?v=7";
import { isValidFirebaseConfig, resolveFirebaseConfig, storage } from "./storage.js?v=7";
import {
  $, PASTE_IN_TERMUX, renderChat, renderData, renderHere, renderNowPlaying, renderProgress, renderQueue,
  renderServer, renderTrackError, setGlow, showToast, shownElapsed,
} from "./ui.js?v=7";
import {
  ROOM_KEY_RE, TERMUX_COMMANDS, canShareToTermux, copyNow, copyText, fetchYouTubeMeta, getServerMode, isAndroid,
  maskSecret, parseMediaInput, readBitrate, shareStartToTermux, sortQueueEntries,
} from "./utils.js?v=7";

const client = new RoomClient();
const listener = new Listener(() => { refresh(); minding(); });

const emptyRoom = () => ({
  player: null,
  control: null,
  server: null,
  lastError: null,
  queue: [],
  chat: [],
  here: [], // odadaki diğer kişilerin adları
  mode: "offline",
  connected: true,
  pending: null, // gönderilmiş, sunucunun henüz uygulamadığı komut
  seek: null, // şarkıda gidilmek istenen yer: { id, to }
  linkLate: false, // yayın açık ama internetten dinleme linki uzun süredir yok
  quality: null, // istenmiş, sunucunun henüz geçmediği ses kalitesi (kbps)
});

let room = emptyRoom();
let nickname = "";
let roomKey = "";
let configInfo = null;
let timers = [];
let pendingTimer = 0;
let linkTimer = 0;
let awayTimer = 0;
let away = false;
let lateTimer = 0;
let people = null; // veri hesabındaki kişi sayısı; dokunulana kadar dinleyenlere göre
const AWAY_AFTER = 120_000;
const LINK_AFTER = 75_000; // link normalde 5-20 saniyede gelir

// ==================== AÇILIŞ ====================

async function init() {
  bindEvents();
  configInfo = await resolveFirebaseConfig();
  renderConnection();

  $("input-nickname").value = storage.getNickname();
  $("input-room-key").value = storage.getRoomKey();
  const invited = takeInvite();

  const name = $("input-nickname").value.trim();
  const key = $("input-room-key").value.trim();
  if (name && ROOM_KEY_RE.test(key) && configInfo.config && !invited && storage.getAutoJoin()) {
    await join(name, key);
  }
}

/** Davet linki (#oda=…). Şifre # sonrasında olduğu için hiçbir sunucuya gitmez; okununca adresten silinir. */
function takeInvite() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const key = hash.get("oda") || query.get("room");
  const name = query.get("name");
  if (name) $("input-nickname").value = name.slice(0, 32);
  if (!key && !name) return false;

  query.delete("room");
  query.delete("name");
  history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : ""));
  if (!key || key === storage.getRoomKey()) return false;
  $("input-room-key").value = key;
  return true;
}

function renderConnection() {
  const fold = $("connection");
  const manual = storage.getManualFirebaseConfig();
  // Repodaki ayar çalışıyorsa bu alanlar kimseyi ilgilendirmez.
  fold.hidden = configInfo.source === "file" || configInfo.source === "emulator";
  fold.open = configInfo.source === "none";
  $("input-db-url").value = manual?.databaseURL || "";
  $("input-api-key").value = manual?.apiKey || "";
}

// ==================== GİRİŞ ====================

function gateError(message) {
  $("gate-error").textContent = message;
  $("gate-error").hidden = !message;
}

async function onGateSubmit(event, create = false) {
  event.preventDefault();
  $("btn-create").hidden = true;
  const name = $("input-nickname").value.trim();
  const key = $("input-room-key").value.trim();
  if (!name) {
    $("input-nickname").focus();
    return gateError("Adını yaz, karşı taraf seni böyle görecek.");
  }
  if (!ROOM_KEY_RE.test(key)) {
    $("input-room-key").focus();
    return gateError("Oda şifresi en az 6 karakterdir; harf, rakam, - ve _ içerebilir (Türkçe harf olmaz).");
  }

  if (!$("connection").hidden) {
    const manual = { databaseURL: $("input-db-url").value.trim(), apiKey: $("input-api-key").value.trim() };
    if (manual.databaseURL || manual.apiKey) {
      if (!isValidFirebaseConfig(manual)) return gateError("Firebase adresi https:// ile başlamalı ve API anahtarı dolu olmalı.");
      storage.setManualFirebaseConfig(manual);
    } else {
      storage.setManualFirebaseConfig(null); // boş bırakılan alan eski ayarı siler
    }
  }
  configInfo ??= await resolveFirebaseConfig();
  if (!$("connection").hidden) configInfo = await resolveFirebaseConfig();
  if (!configInfo.config) {
    renderConnection();
    return gateError("Firebase bağlantı bilgileri eksik. Yukarıdaki iki alanı doldur.");
  }
  await join(name, key, create);
}

async function join(name, key, create = false) {
  gateError("");
  $("gate-form").hidden = true;
  $("gate-joining").hidden = false;

  room = emptyRoom();
  nickname = name;
  roomKey = key;
  if (storage.getRoomKey() !== key) storage.setChatSeenAt(0);

  try {
    await client.connect(configInfo.config, key, {
      onPlayer: (val) => { room.player = val; dropSeek(); refresh(); },
      onControl: (val) => { room.control = val; refresh(); },
      onServer: (val) => { room.server = val; refresh(); },
      onQueue: (val) => { room.queue = sortQueueEntries(val); refresh(); },
      onError: (val) => { room.lastError = val; refresh(); },
      onChat,
      onHere: (names) => { room.here = names; renderHere(names); },
      onConnection,
      onLost: (err) => showToast(formatFirebaseError(err), { error: true }),
    }, { name, create, emulator: configInfo.emulator });

    storage.setNickname(name);
    storage.setRoomKey(key);
    storage.setAutoJoin(true);
    $("gate").hidden = true;
    $("room").hidden = false;
    goTo("player");
    refresh();
    timers = [setInterval(tick, 500), setInterval(refresh, 15_000)];
  } catch (err) {
    if (err?.code === "app/room-not-found") {
      gateError("Bu şifreyle kurulmuş bir oda yok. Şifreyi kontrol et. Sunucuyu ilk kez kuruyorsan yine de girebilirsin.");
      $("btn-create").hidden = false;
    } else {
      gateError(formatFirebaseError(err));
    }
  } finally {
    $("gate-form").hidden = false;
    $("gate-joining").hidden = true;
  }
}

async function leave() {
  listener.stop();
  clearTimeout(lateTimer);
  lateTimer = 0;
  timers.forEach(clearInterval);
  timers = [];
  clearTimeout(seekTimer);
  clearTimeout(qualityTimer);
  settle();
  clearTimeout(linkTimer);
  storage.setAutoJoin(false);
  await client.disconnect();
  room = emptyRoom();
  $("offline-bar").hidden = true;
  setGlow("");
  $("room").hidden = true;
  $("gate").hidden = false;
  document.title = "Birlikte Dinle";
}

// ==================== EKRANI GÜNCEL TUTMA ====================

const streamUrl = () => storage.getCustomStreamUrl() || room.server?.streamUrl || room.server?.lanUrl || "";

function refresh() {
  room.mode = getServerMode(room.server, room.player, client.now());
  if (room.pending === "wake" && room.mode === "live") settle();
  if (room.pending === "stop" && room.mode === "offline") settle();
  if (room.pending === "sleep" && room.mode !== "live") settle();
  if (room.quality && readBitrate(room.server).kbps === room.quality) dropQuality();
  const url = streamUrl();
  expectLink(url);
  if (listener.on) listener.follow(playableUrl());
  renderServer(room, url, listener);
  showOnLockScreen();
  renderData(room, people);
  renderNowPlaying(room);
  renderProgress(room, client.now());
  renderQueue(room.queue, room.connected, { onRemove, onFirst });
  renderTrackError(room.lastError, storage.getDismissedErrorAt(), client.now());
  $("btn-add").disabled = !room.connected || adding;
  $("btn-send").disabled = !room.connected;
}

const tick = () => renderProgress(room, client.now());

/** Yayın açık olduğu hâlde internet linki gelmiyorsa bir süre sonra nedeni söylenir. */
function expectLink(url) {
  if (room.mode !== "live" || playsHere(url)) {
    clearTimeout(lateTimer);
    lateTimer = 0;
    room.linkLate = false;
  } else if (!lateTimer) {
    lateTimer = setTimeout(() => { room.linkLate = true; refresh(); }, LINK_AFTER);
  }
}

// ==================== DİNLEME ====================

/** Bu sayfanın çalabileceği link; yayın kapalıysa ya da link henüz yoksa boş. */
const playableUrl = () => (room.mode === "live" && playsHere(streamUrl()) ? streamUrl() : "");

function toggleListen() {
  if (listener.on && listener.state !== "held") listener.stop();
  else listener.start(playableUrl());
}

/** Kilit ekranında ve bildirimde şarkının adı ve düğmeleri görünür. */
function showOnLockScreen() {
  const media = navigator.mediaSession;
  if (!media || typeof MediaMetadata !== "function") return;
  if (!listener.on) {
    media.metadata = null;
    media.playbackState = "none";
    return;
  }
  const current = room.mode === "live" ? room.player?.current : null;
  const title = current?.title || "Birlikte Dinle";
  const cover = current?.thumbnail || "";
  if (media.metadata?.title !== title) {
    media.metadata = new MediaMetadata({
      title, artist: current?.uploader || "", album: "Birlikte Dinle",
      artwork: [{ src: /^https:/.test(cover) ? cover : new URL("icons/icon-512.png", location.href).href }],
    });
  }
  media.playbackState = listener.busy ? "playing" : "paused";
}

function bindLockScreen() {
  const media = navigator.mediaSession;
  if (!media?.setActionHandler) return;
  const on = (action, run) => { try { media.setActionHandler(action, run); } catch { /* bu düğme yok */ } };
  // Buradaki durdurma yalnızca bu telefonun sesini keser, karşı taraf dinlemeye devam eder.
  on("play", () => listener.start(playableUrl()));
  on("pause", () => listener.hold());
  on("stop", () => listener.stop());
  on("nexttrack", () => send("skip", () => client.skip(nickname)));
}

function onConnection(connected) {
  clearTimeout(linkTimer);
  if (connected) {
    room.connected = true;
    $("offline-bar").hidden = true;
    refresh();
    return;
  }
  // Açılışta ve kısa kopmalarda uyarı yanıp sönmesin.
  linkTimer = setTimeout(() => {
    room.connected = false;
    $("offline-bar").hidden = false;
    refresh();
  }, 2500);
}

/** Komutu gönderir; ilgili düğmeler sunucu uygulayana ya da süre dolana kadar bekler. */
async function send(kind, start, { until = 0, late = "" } = {}) {
  room.pending = kind;
  refresh();
  try {
    await start();
    if (until && room.pending === kind) {
      clearTimeout(pendingTimer);
      pendingTimer = setTimeout(() => {
        settle();
        refresh();
        showToast(late, { error: true });
      }, until);
      return true;
    }
    settle();
    refresh();
    return true;
  } catch (err) {
    settle();
    refresh();
    showToast(formatFirebaseError(err), { error: true });
    return false;
  }
}

function settle() {
  clearTimeout(pendingTimer);
  room.pending = null;
}

/** İki aşamalı düğme: ilk dokunuş sorar, ikincisi yapar. */
function confirmFirst(button, question, run) {
  const label = button.textContent;
  let timer = 0;
  const reset = () => {
    clearTimeout(timer);
    delete button.dataset.sure;
    button.textContent = label;
  };
  button.addEventListener("click", () => {
    if (button.dataset.sure) {
      reset();
      run();
      return;
    }
    button.dataset.sure = "1";
    button.textContent = question;
    timer = setTimeout(reset, 4000);
  });
  button.addEventListener("blur", reset);
}

/** Sayfa uzun süre arkada kalınca odadan çıkılır; ama ses oradan geliyorsa kişi hâlâ odadadır. */
function minding() {
  clearTimeout(awayTimer);
  if (document.hidden && !listener.busy) {
    awayTimer = setTimeout(() => { away = true; client.setAway(true); }, AWAY_AFTER);
  } else if (away || !document.hidden) {
    away = false;
    client.setAway(false);
  }
}

// ==================== YAYIN ====================

const SILENT = "Sunucudan yanıt gelmedi. Termux'ta hâlâ çalıştığından emin ol.";

async function startStream() {
  if (room.mode === "offline") return startServer();
  if (await send("wake", () => client.wake(), { until: 20_000, late: SILENT })) $("server-sheet").close();
}

async function copyCommand(kind) {
  const command = TERMUX_COMMANDS[kind];
  if (!(await copyText(command))) showToast(`Kopyalanamadı. Komut: ${command}`, { error: true });
  else showToast(isAndroid() ? `Komut kopyalandı. ${PASTE_IN_TERMUX}` : "Komut kopyalandı. Sunucu telefonunda, Termux'ta yapıştır.", { long: true });
}

async function startServer() {
  if (!canShareToTermux(room.server)) return copyCommand("start");
  // Komut her durumda panoda olsun: menüde Termux yoksa ya da vazgeçilirse yapıştırmak yeter.
  const copied = copyNow(TERMUX_COMMANDS.start);
  if (await shareStartToTermux()) {
    showToast(`Termux'u seçtiysen yayın birazdan başlar.${copied ? " Başlamazsa komut panonda, Termux'ta yapıştır." : ""}`, { long: true });
  } else if (copied) {
    showToast(`Komut kopyalandı. ${PASTE_IN_TERMUX}`, { long: true });
  } else await copyCommand("start");
}

// ==================== ŞARKIDA GEZİNME ====================

let seekTimer = 0;

/** Kaydırıcı, ok tuşları ve 10 saniye düğmeleri buradan geçer. Art arda dokunuşlar tek komut olur. */
function moveTo(seconds, { now = false } = {}) {
  const current = room.player?.current;
  if (!current) return;
  const to = Math.max(0, Math.min(Number(current.duration) || 0, seconds));
  room.seek = { id: current.id, to };
  tick();
  clearTimeout(seekTimer);
  if (!now) seekTimer = setTimeout(sendSeek, 450);
}

async function sendSeek() {
  const seek = room.seek;
  if (!seek) return;
  seek.sent = true;
  // Yanıt gelmezse kaydırıcı gerçek yerine döner.
  seekTimer = setTimeout(() => {
    if (room.seek !== seek) return;
    room.seek = null;
    tick();
    showToast(SILENT, { error: true });
  }, 12_000);
  if (!(await attempt(() => client.seek(seek.to, seek.id))) && room.seek === seek) {
    clearTimeout(seekTimer);
    room.seek = null;
    tick();
  }
}

/** Sunucu istenen yere geçtiyse (ya da şarkı değiştiyse) beklemeyi bırakır. */
function dropSeek() {
  const { seek, player } = room;
  if (!seek) return;
  const arrived = seek.sent && Math.abs(Number(player?.elapsed) - seek.to) < 4;
  if (!arrived && player?.current?.id === seek.id) return;
  clearTimeout(seekTimer);
  room.seek = null;
}

/** Halkadaki dokunuşun yeri: alttan başlayıp saat yönünde 0'dan 1'e. */
function ringPart(event) {
  const box = $("np-pen").getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * 200 - 100;
  const y = ((event.clientY - box.top) / box.height) * 236 - 100;
  return ((Math.atan2(-x, y) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
}

function bindRing() {
  const grip = $("np-grip");
  let last = null; // parmak halkadayken son yeri
  const drag = (event) => {
    let part = ringPart(event);
    // Şarkının sonundan başına (ya da tersine) atlamasın: alttaki sınırda durur.
    if (last > 0.75 && part < 0.25) part = 1;
    else if (last !== null && last < 0.25 && part > 0.75) part = 0;
    last = part;
    moveTo(part * (Number(room.player?.current?.duration) || 0), { now: true });
  };
  const end = (event) => {
    if (last === null) return;
    last = null;
    $("player").classList.remove("scrubbing");
    if (event.type === "pointerup" && room.seek) moveTo(room.seek.to);
    else {
      room.seek = null;
      tick();
    }
  };
  grip.addEventListener("pointerdown", (event) => {
    if ($("player").dataset.seek !== "on" || event.button) return;
    event.preventDefault();
    grip.setPointerCapture?.(event.pointerId);
    clearTimeout(seekTimer);
    $("player").classList.add("scrubbing");
    drag(event);
  });
  grip.addEventListener("pointermove", (event) => { if (last !== null) drag(event); });
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}

// ==================== SES KALİTESİ ====================

let qualityTimer = 0;

function dropQuality() {
  clearTimeout(qualityTimer);
  room.quality = null;
}

async function onQuality(event) {
  room.quality = Number(event.target.value);
  refresh();
  if (!(await attempt(() => client.setQuality(room.quality)))) {
    dropQuality();
    refresh();
    return;
  }
  if (!room.quality) return; // sunucu yanıtı daha önce geldi
  qualityTimer = setTimeout(() => {
    dropQuality();
    refresh();
    showToast(SILENT, { error: true });
  }, 12_000);
}

const COPIES = {
  stream: () => [streamUrl(), "Yayın linki kopyalandı."],
  lan: () => [room.server?.lanUrl, "Yakın link kopyalandı."],
  room: () => [roomKey, "Oda şifresi kopyalandı."],
  invite: () => [`${location.origin}${location.pathname}#oda=${roomKey}`, "Davet linki kopyalandı."],
};

async function copy(kind) {
  if (TERMUX_COMMANDS[kind]) return copyCommand(kind);
  const [text, done] = COPIES[kind]();
  const ok = await copyText(text);
  showToast(ok ? done : "Kopyalanamadı.", { error: !ok });
}

// ==================== ŞARKI EKLEME ====================

let link = null; // yazı alanındaki geçerli link
let linkTitle = null;
let adding = false;
let metaTimer = 0;

function onLinkInput() {
  clearTimeout(metaTimer);
  linkTitle = null;
  renderAddButton();
  const parsed = parseMediaInput($("input-url").value);
  const same = parsed.ok && link?.url === parsed.url && link?.playlistUrl === parsed.playlistUrl;
  link = parsed.ok ? parsed : null;
  if (!same) $("preview").querySelector("[value=video]").checked = true;
  renderPreview();
  if (!link?.videoId) return;

  const asked = link;
  metaTimer = setTimeout(async () => {
    const meta = await fetchYouTubeMeta(asked.videoUrl);
    if (link !== asked || !meta?.title) return;
    linkTitle = meta.title;
    renderPreview();
  }, 250);
}

function renderPreview() {
  const box = $("preview");
  box.hidden = !link || (!link.thumbnail && !link.ambiguous && link.type !== "playlist");
  if (box.hidden) return;
  const thumb = $("preview-thumb");
  thumb.hidden = !link.thumbnail;
  if (link.thumbnail) thumb.src = link.thumbnail;
  $("preview-title").textContent = linkTitle || (link.type === "playlist" ? "YouTube listesi" : "YouTube şarkısı");
  $("preview-choice").hidden = !link.ambiguous;
  box.scrollIntoView?.({ block: "nearest" }); // telefonda ekranın altında kalmasın
}

const canPaste = () => window.isSecureContext && typeof navigator.clipboard?.readText === "function";

/** Alan boşken düğme yapıştırır: linki kopyalayıp gelen kişi için tek dokunuş. */
function renderAddButton() {
  const paste = !$("input-url").value.trim() && canPaste();
  $("btn-add").textContent = adding ? "Ekleniyor…" : paste ? "Yapıştır" : "Ekle";
}

async function pasteLink() {
  const input = $("input-url");
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch {
    input.focus();
    return showToast("Tarayıcı panoyu okumama izin vermedi. Alana uzun basıp yapıştır.");
  }
  const parsed = parseMediaInput(text);
  if (!parsed.ok) {
    input.focus();
    return showToast(text.trim() ? parsed.error : "Kopyalanmış bir link yok. YouTube'da Paylaş'a dokunup linki kopyala.", { error: true });
  }
  input.value = text.trim();
  onLinkInput();
}

async function onAdd(event) {
  event.preventDefault();
  const input = $("input-url");
  if (!input.value.trim() && canPaste()) return pasteLink();
  const parsed = parseMediaInput(input.value);
  if (!parsed.ok) {
    showToast(parsed.error, { error: true });
    input.focus();
    return;
  }
  if (adding) return;

  const wantsList = parsed.ambiguous && $("preview").querySelector("[value=playlist]").checked;
  const playlist = parsed.type === "playlist" || wantsList;
  const url = playlist ? parsed.playlistUrl : parsed.videoUrl;
  const idle = !room.player?.current && room.queue.length === 0;

  adding = true;
  renderAddButton();
  refresh();
  try {
    const title = playlist ? null : linkTitle || (parsed.videoId && (await fetchYouTubeMeta(url))?.title) || null;
    await client.addQueueItem({
      url,
      type: playlist ? "playlist" : "video",
      title,
      thumbnail: playlist ? null : parsed.thumbnail,
      addedBy: nickname,
      after: Number(room.queue.at(-1)?.order) || 0,
    });
    input.value = "";
    onLinkInput();

    if (room.mode === "offline") {
      showToast("Sıraya eklendi. Sunucu açılınca çalacak.");
    } else {
      showToast(playlist ? "Playlist eklendi, şarkıları birazdan sırada görünür." : `Eklendi: ${title || "şarkı"}`);
      if (room.mode === "standby") {
        await send("wake", () => client.wake(), { until: 20_000, late: SILENT });
      } else if (idle && room.control?.paused) {
        await client.setPaused(false); // boş yayın duraklatılmış kalmışsa yeni şarkı sessiz kalmasın
      }
    }
  } catch (err) {
    showToast(formatFirebaseError(err), { error: true });
  } finally {
    adding = false;
    renderAddButton();
    refresh();
  }
}

// ==================== SIRA ====================

async function attempt(run) {
  try {
    await run();
    return true;
  } catch (err) {
    showToast(formatFirebaseError(err), { error: true });
    return false;
  }
}

async function onRemove(id, title) {
  const item = room.queue.find((it) => it.id === id);
  if (!item || !(await attempt(() => client.removeQueueItem(id)))) return;
  showToast(`Çıkarıldı: ${title}`, { action: () => attempt(() => client.restoreQueueItem(item)) });
}

async function onFirst(id) {
  const first = room.queue[0];
  if (!first || first.id === id) return;
  try {
    await client.moveQueueItem(id, Number(first.order ?? first.addedAt ?? client.now()) - 1);
  } catch (err) {
    // Tam o anda çalmaya başladıysa kural, silinmiş satırın geri gelmesine izin vermez.
    if (room.queue.some((it) => it.id === id)) showToast(formatFirebaseError(err), { error: true });
  }
}

async function onClear() {
  const items = room.queue;
  if (!(await attempt(() => client.clearQueue()))) return;
  showToast("Sıra temizlendi.", {
    action: () => attempt(() => Promise.all(items.map((it) => client.restoreQueueItem(it)))),
  });
}

// ==================== BÖLÜMLER VE SOHBET ====================

const twoColumns = matchMedia("(min-width: 900px)");
const threeColumns = matchMedia("(min-width: 1240px)");

function goTo(view) {
  $("room").dataset.view = view;
  const active = twoColumns.matches && view === "player" ? "queue" : view;
  for (const tab of document.querySelectorAll("[data-go]")) {
    if (tab.dataset.go === active) tab.setAttribute("aria-current", "true");
    else tab.removeAttribute("aria-current");
  }
  if (view === "chat") $("chat-messages").scrollTop = $("chat-messages").scrollHeight;
  markSeen();
}

const chatOpen = () => !document.hidden && !$("room").hidden &&
  (threeColumns.matches || $("room").dataset.view === "chat");

// Hesap değişmiş olabilir (eski sürüm her açılışta yeni hesap açıyordu); ad ikinci işarettir.
const isMine = (msg) => (msg.uid && msg.uid === client.uid) || msg.sender === nickname;

function onChat(raw) {
  const newest = room.chat.at(-1)?.id;
  room.chat = Object.entries(raw && typeof raw === "object" ? raw : {})
    .filter(([, v]) => v && typeof v.text === "string")
    .map(([id, v]) => ({ ...v, id, at: Number(v.at) || 0 }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const last = room.chat.at(-1);
  renderChat(room.chat, isMine, client.now(), Boolean(last && last.id !== newest && isMine(last)));
  markSeen();
}

/** Okunmamışlar sayıyla değil zamanla bulunur: liste 100 mesajda durunca sayı artmaz. */
function markSeen() {
  const last = room.chat.at(-1)?.at || 0;
  if (chatOpen() && last > storage.getChatSeenAt()) storage.setChatSeenAt(last);
  const seen = storage.getChatSeenAt();
  const unread = room.chat.filter((msg) => msg.at > seen && !isMine(msg)).length;
  $("chat-unread").textContent = String(unread);
  $("chat-unread").hidden = unread === 0;
}

async function onChatSend(event) {
  event.preventDefault();
  const input = $("input-chat");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  input.focus();
  if (!(await attempt(() => client.sendChat({ sender: nickname, text }))) && !input.value) input.value = text;
}

// ==================== AYARLAR ====================

function openSettings() {
  $("settings-nickname").value = nickname;
  $("settings-stream").value = storage.getCustomStreamUrl();
  $("room-masked").textContent = maskSecret(roomKey);
  $("room-weak").hidden = roomKey.length >= 12;
  $("settings-error").hidden = true;
  $("settings-sheet").showModal();
}

function onSettingsSave(event) {
  event.preventDefault();
  const name = $("settings-nickname").value.trim();
  const stream = $("settings-stream").value.trim();
  const problem = !name ? "Adın boş olamaz."
    : stream && !/^https?:\/\/[^\s"'<>\\]+$/i.test(stream) ? "Yayın linki http:// ile başlamalı ve boşluk içermemeli." : "";
  $("settings-error").textContent = problem;
  $("settings-error").hidden = !problem;
  if (problem) return;

  if (name !== nickname) client.setName(name);
  nickname = name;
  storage.setNickname(name);
  storage.setCustomStreamUrl(stream);
  $("settings-sheet").close();
  renderChat(room.chat, isMine, client.now(), false);
  refresh();
  showToast("Kaydedildi.");
}

async function forget() {
  $("settings-sheet").close();
  await leave();
  storage.clearAll();
  $("gate-form").reset();
  configInfo = await resolveFirebaseConfig();
  renderConnection();
  storage.setAutoJoin(true);
}

// ==================== OLAYLAR ====================

function bindEvents() {
  const click = (id, run) => $(id).addEventListener("click", run);

  $("gate-form").addEventListener("submit", onGateSubmit);
  click("btn-create", (event) => onGateSubmit(event, true));
  $("input-room-key").addEventListener("input", () => { $("btn-create").hidden = true; });
  click("btn-toggle-key", () => {
    const show = $("input-room-key").type === "password";
    $("input-room-key").type = show ? "text" : "password";
    $("btn-toggle-key").setAttribute("aria-pressed", String(show));
    $("btn-toggle-key").setAttribute("aria-label", show ? "Şifreyi gizle" : "Şifreyi göster");
  });
  click("gate-mark", () => {
    const mark = $("gate-mark");
    mark.classList.remove("meet");
    mark.getBoundingClientRect(); // animasyon baştan başlasın
    mark.classList.add("meet");
  });

  for (const id of ["btn-pause", "btn-mini-pause"]) click(id, () => send("pause", () => client.setPaused(!room.control?.paused)));
  for (const id of ["btn-skip", "btn-mini-skip"]) click(id, () => send("skip", () => client.skip(nickname)));
  click("btn-mini", () => goTo("player"));
  click("btn-to-add", () => {
    goTo("queue");
    $("input-url").focus();
  });
  click("btn-start", startStream);
  // Kaydırırken yalnızca süre gösterilir, bırakınca gönderilir.
  bindRing();
  $("seek-bar").addEventListener("input", (event) => moveTo(Number(event.target.value), { now: true }));
  $("seek-bar").addEventListener("change", (event) => moveTo(Number(event.target.value)));
  for (const button of document.querySelectorAll("[data-jump]")) {
    button.addEventListener("click", () => moveTo(shownElapsed() + Number(button.dataset.jump)));
  }
  click("btn-copy-stream", () => copy("stream"));
  click("btn-dismiss-error", () => {
    storage.setDismissedErrorAt(room.lastError?.at);
    refresh();
  });

  $("input-url").addEventListener("input", onLinkInput);
  $("add-form").addEventListener("submit", onAdd);
  renderAddButton();
  confirmFirst($("btn-clear"), "Hepsini sil?", onClear);
  $("chat-form").addEventListener("submit", onChatSend);

  for (const tab of document.querySelectorAll("[data-go]")) {
    tab.addEventListener("click", () => goTo(tab.dataset.go));
  }
  for (const media of [twoColumns, threeColumns]) {
    media.addEventListener("change", () => goTo($("room").dataset.view));
  }
  document.addEventListener("visibilitychange", () => {
    markSeen();
    minding();
  });
  click("btn-listen", toggleListen);
  bindLockScreen();

  click("btn-server", () => { refresh(); $("server-sheet").showModal(); });
  click("btn-sheet-start", startStream);
  click("btn-sleep", async () => {
    if (await send("sleep", () => client.sleep(), { until: 20_000, late: SILENT })) $("server-sheet").close();
  });
  confirmFirst($("btn-shutdown"), "Emin misin? Bir daha dokun", async () => {
    if (await send("stop", () => client.shutdownServer(nickname), { until: 25_000, late: SILENT })) $("server-sheet").close();
  });

  $("quality").addEventListener("change", onQuality);
  for (const button of document.querySelectorAll("[data-people]")) {
    button.addEventListener("click", () => {
      people = Math.max(1, Math.min(20, Number($("people").textContent) + Number(button.dataset.people)));
      renderData(room, people);
    });
  }

  click("btn-settings", openSettings);
  $("settings-form").addEventListener("submit", onSettingsSave);
  click("btn-leave", async () => {
    $("settings-sheet").close();
    await leave();
  });
  confirmFirst($("btn-forget"), "Emin misin? Bir daha dokun", forget);

  for (const button of document.querySelectorAll("[data-copy]")) {
    button.addEventListener("click", () => copy(button.dataset.copy));
  }
  for (const sheet of document.querySelectorAll(".sheet")) {
    sheet.addEventListener("click", (event) => {
      if (event.target === sheet || event.target.closest("[data-close]")) sheet.close();
    });
    sheet.addEventListener("close", () => document.body.append($("toasts")));
  }
}

init();
