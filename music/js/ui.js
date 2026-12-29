import {
  DEFAULT_KBPS, buildVlcHref, dataFacts, explainTrackError, formatClock, formatDuration,
  isAndroid, isIOS, isLocalLink, isOwnDevice, isRecentServer, readBitrate, sharperThumb,
} from "./utils.js?v=9";
import { playsHere } from "./listen.js?v=9";

export const $ = (id) => document.getElementById(id);

const PAUSE = "M6 4h4v16H6zM14 4h4v16h-4z";
const PLAY = "M6 3.5v17l14-8.5z";
const CLOSE = "M18 6 6 18M6 6l12 12";
const NOTE = "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z";
const LIST = "M4 6h16M4 12h16M4 18h9";
const TO_TOP = "M12 20V8M6 13l6-6 6 6M5 3h14";

const isHttpUrl = (url) => typeof url === "string" && /^https?:\/\/[^\s"'<>\\]+$/i.test(url);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawing(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

function iconButton(path, label, onClick) {
  const button = el("button", "icon");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(drawing(path));
  button.addEventListener("click", onClick);
  return button;
}

/** Yalnızca değişince yazar; ekran okuyucu her saniye aynı cümleyi okumaz. */
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

// ==================== BİLDİRİMLER ====================

export function showToast(message, { error = false, action = null, label = "Geri al", long = false } = {}) {
  const box = $("toasts");
  // Açık pencere sayfanın önünde durur; bildirim onun içinde olmazsa görünmez.
  const home = document.querySelector("dialog[open]") || document.body;
  if (box.parentNode !== home) home.append(box);
  while (box.children.length >= 2) box.firstElementChild.remove();
  const toast = el("div", error ? "toast error" : "toast");
  toast.append(el("span", "", message));
  let timer = 0;
  const close = () => { clearTimeout(timer); toast.remove(); };
  if (action) {
    const button = el("button", "text", label);
    button.type = "button";
    button.addEventListener("click", () => { close(); action(); });
    toast.append(button);
  }
  box.append(toast);
  timer = setTimeout(close, long ? 9000 : action || error ? 6000 : 2800);
}

// ==================== YAYININ DURUMU ====================

function howToStart() {
  return isAndroid()
    ? "Komut kopyalanır. Play Store'da Aç'a dokun, Termux'ta yapıştır."
    : "Komutu kopyala, sunucu telefonunda Termux'a yapıştır.";
}

export function renderServer(room, streamUrl, listener) {
  const { server, player, mode, connected, pending } = room;
  $("room").dataset.mode = mode;

  const listeners = mode === "live" ? Math.max(0, Number(server?.listeners) || 0) : 0;
  $("room-mark").dataset.listeners = String(Math.min(2, listeners));
  $("room").dataset.listeners = String(Math.min(2, listeners));

  let status = "Sunucu kapalı";
  if (!connected) status = "Bağlantı yok";
  else if (pending === "wake") status = "Yayın başlatılıyor…";
  else if (pending === "sleep") status = "Yayın uykuya alınıyor…";
  else if (pending === "stop") status = "Sunucu kapanıyor…";
  else if (mode === "standby") status = "Yayın uykuda";
  else if (mode === "live") status = listeners ? `${listeners} kişi dinliyor` : "Yayında, dinleyen yok";
  setText($("server-status"), status);

  $("server-desc").textContent = {
    live: "İşin bitince uykuya al, yayını yine buradan başlatırsın. Kapatırsan sohbet silinir ve yeniden açmak için Termux gerekir.",
    standby: "Yayın uykuda. Başlatınca ya da bir şarkı ekleyince birkaç saniyede açılır.",
    offline: `Sunucu kapalı. ${howToStart()}`,
  }[mode];

  // Yalnızca kopyalayabildiği yerde düğme "başlat" demez.
  const startLabel = mode === "offline" && !isAndroid() ? "Başlatma komutunu kopyala" : "Yayını başlat";
  for (const id of ["btn-start", "btn-sheet-start"]) {
    $(id).textContent = startLabel;
    $(id).disabled = !connected || Boolean(pending);
  }
  $("btn-sheet-start").hidden = mode === "live";
  $("btn-sleep").hidden = mode !== "live";
  $("btn-sleep").disabled = !connected || Boolean(pending);
  $("btn-shutdown").hidden = mode === "offline";
  $("btn-shutdown").disabled = !connected || Boolean(pending);

  renderListen(room, streamUrl, listener);
}

const LISTEN = {
  off: "Dinle",
  connecting: "Bağlanıyor…",
  playing: "Sesi kapat",
  retrying: "Sesi kapat",
  waiting: "Vazgeç",
  held: "Dinlemeye dön",
};

const NO_LINK = {
  yok: "Sunucu telefonunda cloudflared kurulu değil. Yayın > Termux komutları bölümünden Güncelle komutunu çalıştır.",
  sinir: "Cloudflare şu an yeni internet linki vermiyor, sunucu birkaç dakikada bir yeniden deniyor.",
  kopuk: "İnternet linki alınamadı, sunucu yeniden deniyor.",
};

/** Bu cihazın internet linki olmadan da deneyebileceği adres. 127.0.0.1 yalnızca sunucu telefonunda işe yarar. */
function nearbyLink(server) {
  const url = isHttpUrl(server?.lanUrl) ? server.lanUrl : "";
  return isOwnDevice(url) && !isAndroid() ? "" : url;
}

function nearbyHint(server) {
  const url = nearbyLink(server);
  if (!url) return "";
  if (isOwnDevice(url)) return " Sunucu bu telefondaysa VLC ile dinleyebilirsin.";
  return isAndroid() || isIOS() ? " Sunucu telefonunda ya da aynı Wi-Fi'da VLC ile açılır."
    : " Bu bilgisayar sunucu telefonuyla aynı Wi-Fi'daysa yandaki düğmeyle açılır.";
}

/** Ses neden yok ve ne yapmalı? Söylenecek bir şey yoksa boş. */
function whySilent({ mode, player, control, server, connected, linkLate }, streamUrl, listener) {
  const { state, reachable } = listener;
  if (mode !== "live") return state === "off" ? "" : "Yayın kapalı. Açılınca ses kendiliğinden gelir.";
  if (!playsHere(streamUrl)) {
    if (isHttpUrl(streamUrl) && !isLocalLink(streamUrl)) return ""; // ayarlardan elle verilmiş link
    if (!isRecentServer(server, 3)) return "Ses şimdilik yalnızca sunucu telefonuyla aynı Wi-Fi'da açılır. Her yerden dinlemek için sunucu telefonunu bir kez güncelle.";
    const reason = NO_LINK[readBitrate(server).trouble] || (linkLate ? NO_LINK.kopuk : "");
    if (reason) return `${reason}${nearbyHint(server)}`;
    if (isIOS() && state === "off") return "İnternet linki hazırlanıyor, birkaç dakika sürebilir. Gelince VLC düğmesi burada çıkar.";
    return `İnternet linki hazırlanıyor, birkaç dakika sürebilir. ${state === "off" ? "Dinle'ye bas, gelince" : "Gelince"} ses kendiliğinden açılır.`;
  }
  if (isIOS() && state === "off" && !listener.blocked) return "VLC ekran kapalıyken de çalar. Ses kesilirse buradan yeniden aç.";
  if (listener.blocked) return "Tarayıcı sesi kendiliğinden açtırmadı. Dinle'ye bir daha bas.";
  if (state === "off" || state === "connecting") return "";
  if (state === "held") return "Ses duraklatıldı. Dinlemeye dönünce şu anki yerden devam eder.";
  if (state === "retrying") {
    if (!connected || !navigator.onLine) return "İnternetin kesildi. Gelince ses kendiliğinden açılır.";
    if (!stuck(listener)) return "Ses gelmedi, yeniden bağlanılıyor…";
    if (reachable) return "Sunucu telefonuna ulaşılıyor ama ses gelmiyor. Düzelmezse Yayın bölümünden uykuya alıp yeniden başlat.";
    // Oda sunucudan haber alıyorsa kopan telefon değil, dinleme linkinin yoludur.
    if (isAndroid() || isIOS()) return `Bu telefon internet linkine ulaşamıyor, yeniden deneniyor.${nearbyHint(server)}`;
    return "Bu bilgisayar internet linkine ulaşamıyor, yeniden deneniyor. Linki sekmede açarsan tarayıcı nedenini gösterir.";
  }
  if (control?.paused || player?.state === "paused") return "Şarkı duraklatıldığı için ses yok.";
  if (!player?.current && player?.state !== "loading") return "Bağlısın. Sıraya şarkı eklenince ses gelir.";
  return "";
}

const stuck = ({ state, failures, reachable }) => state === "retrying" && failures >= 2 && reachable !== null;

function setVlcLink(link, url) {
  if (url) link.href = buildVlcHref(url);
  else link.removeAttribute("href");
  if (isAndroid() || isIOS()) link.removeAttribute("target");
  else link.target = "_blank";
}

function renderListen(room, streamUrl, listener) {
  const here = playsHere(streamUrl);
  const live = room.mode === "live";
  const phone = isAndroid() || isIOS();
  const near = nearbyLink(room.server);
  const own = isHttpUrl(streamUrl) && !here && !isLocalLink(streamUrl) ? streamUrl : ""; // elle verilmiş http linki
  // Yandaki ikinci yol: internet linki yoksa ya da tutmuyorsa. Bilgisayarda linkin kendisi açılır, hatayı tarayıcı söyler.
  let other = "";
  if (live && !here) other = own || near;
  else if (live && isIOS()) other = streamUrl; // iPhone tarayıcı sesini ekran kapanınca kesebiliyor, VLC kesmiyor
  else if (live && stuck(listener)) other = phone ? near : streamUrl;

  $("listen").hidden = !live && !listener.on;
  $("btn-listen").hidden = !listener.on && (Boolean(own) || (isIOS() && !here));
  $("btn-listen").dataset.state = listener.state;
  $("listen").dataset.vlc = isIOS() && here ? "first" : "";
  setText($("listen-label"), isIOS() && here && listener.state === "off" ? "Burada dinle" : LISTEN[listener.state]);
  setText($("open-label"), phone ? "VLC'de aç" : here ? "Sekmede aç" : "Aynı Wi-Fi'da aç");
  $("btn-open-stream").hidden = !other;
  $("btn-copy-stream").hidden = !own;
  $("btn-to-add").hidden = Boolean(other) && !own; // iki dinleme yolu yan yana sığsın; ekleme Sıra'da da var
  setVlcLink($("btn-open-stream"), other);

  const why = whySilent(room, streamUrl, listener);
  setText($("listen-note"), why);
  $("listen-note").hidden = !why;

  const far = here || own ? streamUrl : "";
  $("link-rows").hidden = !far && !near;
  $("far-row").hidden = !far;
  setText($("stream-url"), far);
  setText($("stream-reach"), far && far === room.server?.streamUrl ? "Her yerden çalışır. Linki bilen herkes müziği dinleyebilir ama odaya giremez." : "");
  $("sheet-vlc").hidden = !(live && far && phone);
  setVlcLink($("sheet-vlc"), live ? far : "");
  $("lan-row").hidden = !near;
  setText($("lan-url"), near);
  setText($("lan-reach"), isOwnDevice(near) ? "Yalnızca sunucu telefonunun kendisinde VLC ile açılır."
    : "Sunucu telefonunda ya da onunla aynı Wi-Fi'da VLC ile açılır, internete çıkmaz.");
  $("lan-vlc").hidden = !(live && phone);
  setVlcLink($("lan-vlc"), near);
}

// ==================== SES KALİTESİ VE VERİ ====================

const number = (value, digits = 0) => value.toLocaleString("tr-TR", { maximumFractionDigits: digits });
const range = ([low, high]) => `${number(Math.round(low))} ila ${number(Math.ceil(high))} MB`;

function facts(rows) {
  const nodes = rows.flatMap(([name, value, note]) => {
    const dd = el("dd");
    dd.append(el("b", "", value));
    if (note) dd.append(el("small", "", note));
    return [el("dt", "", name), dd];
  });
  $("facts").replaceChildren(...nodes);
}

/** people: kullanıcının seçtiği kişi sayısı, seçmediyse null. Seçili kişi sayısını döndürür. */
export function renderData(room, people) {
  const { server, mode, connected, quality } = room;
  const listeners = mode === "live" ? Math.max(0, Number(server?.listeners) || 0) : 0;
  const count = people ?? Math.max(2, listeners);
  const info = readBitrate(server);
  const kbps = quality ?? info.kbps ?? DEFAULT_KBPS;
  const able = mode !== "offline" && isRecentServer(server, 2);

  for (const input of $("quality").querySelectorAll("input")) {
    input.checked = Number(input.value) === kbps;
    input.disabled = !able || !connected || quality !== null;
  }
  setText($("quality-note"), able
    ? "Herkes için değişir, müzik kesilmez. Aşağıdaki bilgiler seçtiğin kaliteye göredir."
    : mode === "offline" ? "Kaliteyi sunucu açıkken değiştirebilirsin." : "Kaliteyi değiştirmek için sunucu telefonunu bir kez güncelle.");
  setText($("people"), String(count));
  for (const button of document.querySelectorAll("[data-people]")) {
    button.disabled = Number(button.dataset.people) < 0 ? count <= 1 : count >= 20;
  }

  const f = dataFacts(kbps, count);
  const total = [f.sends[0] + f.downloads[0], f.sends[1] + f.downloads[1]];
  facts([
    ["Dinleyen telefon, saatte", range(f.listener),
      `1 GB mobil veri yaklaşık ${number(f.hoursPerGB)} saat yeter. Wi-Fi'dayken mobil veriden gitmez.`],
    ["Sunucu telefonu, saatte", range(total),
      `${count} kişiye internetten ${range(f.sends)} gönderir, şarkılar için ${range(f.downloads)} indirir. Müziği o telefondan da dinlersen ${range(f.listener)} daha iner. Mobil verideyse 1 GB yaklaşık ${number(f.serverHoursPerGB)} saat yeter, mümkünse Wi-Fi'da tut.`],
    ["Şu an giden", listeners ? `${number(listeners * kbps)} kbps` : "Dinleyen yok",
      [listeners ? `${listeners} kişi, kişi başı ${kbps} kbps.` : "",
        mode !== "offline" && info.sentMB !== null ? `Sunucu açıldığından beri ${number(info.sentMB)} MB gönderdi.` : "",
      ].filter(Boolean).join(" ")],
    ["Takılmadan dinlemek için", `En az ${number(f.listenerMbps, 1)} Mbps indirme`,
      `Sunucu telefonunda en az ${number(f.uploadMbps, 1)} Mbps yükleme ve ${number(f.downloadMbps)} Mbps indirme gerekir.`],
    ["Odanın kullanım hakkı", "Ayda 10 GB, ücretsiz",
      `Yalnızca komutlar, sıra ve sohbet bundan gider, müzik gitmez. ${count} kişi bütün ay hiç durmadan dinlese en fazla yüzde ${number(Math.max(1, Math.round(f.roomShare * 100)))} dolar. Kalan miktar bu sayfadan ölçülemiyor.`],
  ]);
  return count;
}

// ==================== ÇALAN ŞARKI ====================

const STATES = {
  playing: "Çalıyor",
  paused: "Duraklatıldı",
  loading: "Yükleniyor…",
  idle: "Yayın açık",
  standby: "Yayın uykuda",
  offline: "Sunucu kapalı",
};

const broken = new Set(); // açılmayan kapaklar
const sharp = new Map(); // kapak -> yüklenmiş net hali

/** Arkadaki ışık, kapaktan kapağa yumuşakça geçer. */
export function setGlow(src) {
  const glow = $("glow");
  if (glow.dataset.src === src) return;
  glow.dataset.src = src;
  const old = [...glow.children];
  if (src) {
    const layer = el("div");
    layer.style.backgroundImage = `url("${src}")`;
    glow.append(layer);
  }
  if (old.length) setTimeout(() => old.forEach((layer) => layer.remove()), src ? 1400 : 0);
}

function showCover(wanted) {
  const src = wanted && !broken.has(wanted) ? wanted : "";
  for (const img of [$("np-thumb"), $("mini-thumb")]) {
    if (src && img.dataset.src !== src) {
      img.dataset.src = src;
      img.src = src;
      img.classList.remove("wide");
      img.onerror = () => { broken.add(src); showCover(""); };
    }
    img.toggleAttribute("hidden", !src);
  }
  $("np-mark").toggleAttribute("hidden", Boolean(src));
  setGlow(src);

  // Önce küçük kapak görünür; net hali inince yerine geçer.
  const better = src && sharperThumb(src);
  if (!better) return;
  const swap = () => {
    const img = $("np-thumb");
    if (sharp.get(src) !== true || img.dataset.src !== src || img.classList.contains("wide")) return;
    img.src = better;
    img.classList.add("wide");
  };
  if (sharp.has(src)) return swap();
  sharp.set(src, false);
  const probe = new Image();
  probe.onload = () => { if (probe.naturalWidth >= 480) { sharp.set(src, true); swap(); } };
  probe.src = better;
}

export function playbackState({ mode, player, control }) {
  if (mode !== "live") return mode;
  const state = player?.state;
  if (!player?.current) return state === "loading" ? "loading" : "idle";
  if (state === "loading") return "loading";
  return control?.paused || state === "paused" ? "paused" : "playing";
}

export function renderNowPlaying(room) {
  const { mode, player, control, connected, queue, pending } = room;
  const state = playbackState(room);
  const current = mode === "live" ? player?.current || null : null;
  const paused = Boolean(control?.paused);

  $("player").dataset.state = state;
  setText($("np-state"), STATES[state]);

  let title;
  let meta;
  let added = "";
  if (current) {
    title = current.title || current.url || "Adı bilinmeyen şarkı";
    meta = current.uploader || "";
    added = current.addedBy ? `${current.addedBy} ekledi` : "";
  } else if (mode === "offline") {
    title = queue.length ? `${queue.length} şarkı bekliyor` : "Yayın şu an kapalı";
    meta = howToStart();
  } else if (mode === "standby") {
    title = queue.length ? `${queue.length} şarkı bekliyor` : "Yayın dinleniyor";
    meta = "Yayını başlat ya da bir şarkı ekle, birkaç saniyede açılır.";
  } else if (queue.length) {
    title = "Sıradaki şarkı hazırlanıyor";
    meta = "";
  } else {
    title = "Sıra sende";
    meta = "Bir YouTube linki ekle, ikinizde birden çalsın.";
  }
  setText($("np-title"), title);
  setText($("np-meta"), meta);
  setText($("np-added"), added);
  setText($("room-song"), title);
  setText($("mini-meta"), current ? [STATES[state], meta].filter(Boolean).join(", ") : STATES[state]);
  $("mini").hidden = !current;
  $("room").dataset.song = current ? "1" : "";
  showCover(isHttpUrl(current?.thumbnail) ? current.thumbnail : "");

  $("transport").hidden = mode !== "live" || (!current && state !== "loading" && !paused);
  $("starter").hidden = mode === "live";
  for (const id of ["pause-icon", "mini-pause-icon"]) $(id).setAttribute("d", paused ? PLAY : PAUSE);
  setText($("pause-label"), paused ? "Devam et" : "Duraklat");
  $("btn-mini-pause").setAttribute("aria-label", paused ? "Devam et" : "Duraklat");
  for (const id of ["btn-pause", "btn-mini-pause"]) $(id).disabled = !connected || pending === "pause";
  for (const id of ["btn-skip", "btn-mini-skip"]) $(id).disabled = !connected || pending === "skip" || !current;

  document.title = current && state !== "loading" ? `${title} | Birlikte Dinle` : "Birlikte Dinle";
}

let shown = { id: null, elapsed: 0 };

/** Ekranda görünen yer (saniye). */
export const shownElapsed = () => shown.elapsed;

/** now: Firebase sunucusunun saati (telefonunki değil). */
export function renderProgress({ mode, player, control, server, connected, seek }, now) {
  const current = mode === "live" ? player?.current : null;
  const ink = $("np-ink");
  const clock = $("np-clock");
  if (!current || player.state === "loading") {
    shown = { id: null, elapsed: 0 };
    ink.style.strokeDashoffset = "1000";
    setText(clock, "");
    $("seek").hidden = true;
    $("player").dataset.seek = "";
    // Yeni şarkı yüklenirken düğmeler yerinde dursun, satır oynamasın.
    for (const button of document.querySelectorAll("[data-jump]")) {
      button.hidden = !current || !isRecentServer(server);
      button.disabled = true;
    }
    return;
  }

  const duration = Number(current.duration) || 0;
  let elapsed = Number(player.elapsed) || 0;
  if (player.state === "playing") {
    if (control?.paused && shown.id === current.id) {
      elapsed = shown.elapsed; // duraklatma sunucuya varana kadar son görülen yerde kal
    } else if (Number(player.updatedAt) > 0) {
      elapsed += Math.max(0, (now - player.updatedAt) / 1000);
    }
  }
  if (seek?.id === current.id) elapsed = seek.to; // parmak kaydırıcıda ya da sunucu henüz geçmedi
  if (duration > 0) elapsed = Math.min(duration, elapsed);
  shown = { id: current.id, elapsed };

  const canSeek = duration > 0 && isRecentServer(server);
  const part = duration > 0 ? elapsed / duration : 1;
  $("seek").hidden = !canSeek;
  $("player").dataset.seek = canSeek ? (connected ? "on" : "off") : "";
  for (const button of document.querySelectorAll("[data-jump]")) {
    button.hidden = !canSeek;
    button.disabled = !connected;
  }
  if (canSeek) {
    const bar = $("seek-bar");
    const at = Math.floor(elapsed);
    if (bar.max !== String(Math.floor(duration))) bar.max = String(Math.floor(duration));
    if (bar.value !== String(at)) bar.value = String(at);
    bar.setAttribute("aria-valuetext", `${formatDuration(elapsed)}, toplam ${formatDuration(duration)}`);
    bar.disabled = !connected;
    // Halka alttan başlar, saat yönünde döner.
    const angle = part * 2 * Math.PI;
    $("np-knob").setAttribute("cx", String(100 - 92 * Math.sin(angle)));
    $("np-knob").setAttribute("cy", String(100 + 92 * Math.cos(angle)));
    setText($("np-scrub"), formatDuration(elapsed));
    setText($("seek-now"), formatDuration(elapsed));
    setText($("seek-end"), formatDuration(duration));
    setText(clock, "");
  } else {
    setText(clock, duration > 0 ? `${formatDuration(elapsed)} / ${formatDuration(duration)}` : formatDuration(elapsed));
  }
  ink.style.strokeDashoffset = String(1000 - part * 1000);
  $("mini").style.setProperty("--at", String(part));
}

// ==================== SIRA ====================

/** Satırlar kimliğine göre korunur: resimler yeniden yüklenmez, odak kaybolmaz. */
export function renderQueue(items, connected, { onRemove, onFirst }) {
  const list = $("queue-list");
  const count = $("queue-count");
  count.textContent = String(items.length);
  count.hidden = items.length === 0;
  $("btn-clear").hidden = items.length === 0;
  $("btn-clear").disabled = !connected;
  $("queue-empty").hidden = items.length > 0;

  const known = items.filter((it) => Number(it.duration) > 0);
  const total = known.reduce((sum, it) => sum + Number(it.duration), 0);
  $("queue-summary").textContent = items.length === 0 ? "" : [
    `${items.length} şarkı`,
    known.length === items.length && total > 0 ? formatDuration(total) : "",
  ].filter(Boolean).join(", ");

  const old = new Map([...list.children].map((li) => [li.dataset.id, li]));
  items.forEach((item, index) => {
    const sign = JSON.stringify([item.title, item.type, item.thumbnail, item.duration, item.addedBy, item.url]);
    let row = old.get(item.id);
    old.delete(item.id);
    if (!row || row.dataset.sign !== sign) {
      const fresh = queueRow(item, onRemove, onFirst);
      fresh.dataset.sign = sign;
      row?.replaceWith(fresh);
      row = fresh;
    }
    row.querySelector(".first").hidden = index === 0;
    for (const button of row.querySelectorAll("button")) button.disabled = !connected;
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
  });
  for (const row of old.values()) row.remove();
}

function queueRow(item, onRemove, onFirst) {
  const playlist = item.type === "playlist";
  const title = item.title || (playlist ? "Liste açılıyor…" : item.url);
  const row = el("li");
  row.dataset.id = item.id;

  const thumb = el("div", "thumb");
  thumb.append(drawing(playlist ? LIST : NOTE)); // resim yoksa ya da açılmazsa bu görünür
  if (isHttpUrl(item.thumbnail)) {
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.onerror = () => img.remove();
    img.src = item.thumbnail;
    thumb.append(img);
  }

  const body = el("div", "body");
  body.append(
    el("p", "name", title),
    el("p", "soft", [
      playlist ? "Şarkıları sunucu ekleyecek" : "",
      Number(item.duration) > 0 ? formatDuration(Number(item.duration)) : "",
      item.addedBy || "",
    ].filter(Boolean).join(", ")),
  );

  const first = iconButton(TO_TOP, `Sıradaki yap: ${title}`, () => onFirst(item.id));
  first.classList.add("first");
  row.append(thumb, body, first, iconButton(CLOSE, `Sıradan çıkar: ${title}`, () => onRemove(item.id, title)));
  return row;
}

// ==================== SOHBET ====================

const DAY = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long" });

function dayLabel(at, now) {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return "Bugün";
  if (day === new Date(now - 86_400_000).toDateString()) return "Dün";
  return DAY.format(at);
}

/** Sohbet saklanmadığı için yazmadan önce karşı tarafın orada olup olmadığı bilinmeli. */
export function renderHere(names) {
  const others = [...new Set(names)];
  setText($("chat-here"), others.length ? `${others.join(", ")} odada` : "Şu an yalnızsın");
  $("chat-here").dataset.alone = String(others.length === 0);
}

export function renderChat(messages, isMine, now, toEnd) {
  const box = $("chat-messages");
  $("chat-empty").hidden = messages.length > 0;
  box.hidden = messages.length === 0;
  const stick = toEnd || box.scrollHeight - box.scrollTop - box.clientHeight < 80;

  const nodes = [];
  let before = null;
  for (const msg of messages) {
    const day = dayLabel(msg.at, now);
    const newDay = !before || dayLabel(before.at, now) !== day;
    if (newDay) nodes.push(el("p", "day", day));
    const mine = isMine(msg);
    // Aynı kişinin art arda yazdıkları tek başlık altında durur.
    const follows = !newDay && before.sender === msg.sender && msg.at - before.at < 300_000;
    const wrap = el("div", `msg${mine ? " mine" : ""}${follows ? " follows" : ""}`);
    if (!follows) {
      const who = el("p", "who");
      who.append(el("b", "", mine ? "Sen" : msg.sender || "Dinleyici"), ` ${formatClock(msg.at)}`);
      wrap.append(who);
    }
    wrap.append(el("p", "bubble", msg.text));
    nodes.push(wrap);
    before = msg;
  }
  box.replaceChildren(...nodes);
  if (stick) box.scrollTop = box.scrollHeight;
}

// ==================== ATLANAN PARÇA ====================

const ERROR_LIFE = 30 * 60_000;

export function renderTrackError(err, dismissedAt, now) {
  const at = Number(err?.at) || 0;
  const show = Boolean(err?.message) && at > dismissedAt && now - at < ERROR_LIFE;
  $("error-banner").hidden = !show;
  if (!show) return;
  setText($("error-title"), err.title ? `"${err.title}" atlandı.` : "Bir şarkı atlandı.");
  setText($("error-msg"), explainTrackError(err.message));
}
