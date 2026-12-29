export const ROOM_KEY_RE = /^[A-Za-z0-9_-]{6,64}$/;

const YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Yapıştırılan metnin içinden linki alır. YouTube'un paylaş menüsü bazen linkin
 * yanına şarkı adını da koyar; "youtu.be/…" gibi https'siz yazılanlar da olur.
 */
function extractUrl(raw) {
  const text = String(raw || "").trim();
  const inside = text.match(/https?:\/\/[^\s<>"']+/i);
  if (inside) return inside[0];
  if (/^(?:(?:www|m|music)\.)?youtu(?:be\.com|\.be)\//i.test(text)) return `https://${text.split(/\s/)[0]}`;
  return text;
}

/**
 * Kullanıcı girdisini doğrular ve video / playlist / belirsiz (ikisi birden) olarak ayrıştırır.
 * @param {string} raw
 */
export function parseMediaInput(raw) {
  const trimmed = extractUrl(raw);
  if (!trimmed) {
    return { ok: false, error: "Önce bir YouTube linki yapıştır." };
  }
  if (trimmed.length > 600) {
    return { ok: false, error: "Bu link çok uzun, en fazla 600 karakter olabilir." };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Bu bir link değil. YouTube'da Paylaş'a dokunup linki kopyala." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Yalnızca http ve https linkleri çalışır." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) {
    return {
      ok: true,
      url: parsed.toString(),
      videoUrl: parsed.toString(),
      playlistUrl: null,
      type: "video",
      ambiguous: false,
      videoId: null,
      thumbnail: null,
    };
  }

  let videoId = null;
  if (host === "youtu.be" || host === "www.youtu.be") {
    const seg = parsed.pathname.split("/").filter(Boolean)[0] || "";
    if (VIDEO_ID_RE.test(seg)) videoId = seg;
  } else {
    const vParam = parsed.searchParams.get("v") || "";
    if (VIDEO_ID_RE.test(vParam)) {
      videoId = vParam;
    } else {
      const m = parsed.pathname.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/);
      if (m) videoId = m[1];
    }
  }

  const rawList = parsed.searchParams.get("list") || "";
  // RD... (YouTube Mix / Radio) sonsuz otomatik liste olduğu için playlist olarak açılmaz.
  const isRealPlaylist = Boolean(rawList) && !rawList.startsWith("RD") && rawList !== "WL" && rawList !== "LL";

  const videoUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : null;
  const playlistUrl = isRealPlaylist
    ? `https://www.youtube.com/playlist?list=${encodeURIComponent(rawList)}`
    : null;
  const thumbnail = videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : null;

  if (videoUrl && playlistUrl) {
    return {
      ok: true,
      url: videoUrl,
      videoUrl,
      playlistUrl,
      type: "video",
      ambiguous: true,
      videoId,
      thumbnail,
    };
  }

  if (playlistUrl) {
    return {
      ok: true,
      url: playlistUrl,
      videoUrl: null,
      playlistUrl,
      type: "playlist",
      ambiguous: false,
      videoId: null,
      thumbnail: null,
    };
  }

  if (videoUrl) {
    return {
      ok: true,
      url: videoUrl,
      videoUrl,
      playlistUrl: null,
      type: "video",
      ambiguous: false,
      videoId,
      thumbnail,
    };
  }

  if (rawList) {
    return { ok: false, error: "YouTube'un kendi hazırladığı Mix listeleri eklenemiyor. Şarkıları tek tek ekle." };
  }
  return { ok: false, error: "Bu YouTube linkinde bir şarkı ya da liste yok." };
}

/**
 * YouTube oEmbed üzerinden hızlı şarkı başlığı ve kanal adını çeker.
 * Hata veya zaman aşımı durumunda sessizce null döner.
 */
export async function fetchYouTubeMeta(videoUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(videoUrl)}`;
    const res = await fetch(endpoint, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      title: typeof data.title === "string" ? data.title.slice(0, 300) : null,
      author: typeof data.author_name === "string" ? data.author_name.slice(0, 100) : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function formatDuration(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "—:—";
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatClock(ts) {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return "";
  try {
    return new Date(ts).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function isServerFresh(server, now = Date.now()) {
  if (!server || server.online !== true) return false;
  if (typeof server.heartbeat !== "number") return true;
  return now - server.heartbeat < 150_000;
}

/** Sunucunun durumu: "live" yayında, "standby" uykuda, "offline" kapalı. */
export function getServerMode(server, player, now = Date.now()) {
  if (!isServerFresh(server, now)) return "offline";
  return server.streaming !== false && player?.state !== "standby" ? "live" : "standby";
}

/** yt-dlp'nin İngilizce hatalarından sık görülenleri anlaşılır hale getirir. */
export function explainTrackError(message) {
  const msg = String(message || "");
  if (/not a bot/i.test(msg)) {
    return "YouTube sunucuyu bot sandı. Sunucu telefonunda ./start.sh update çalıştır; sürerse README'deki cookies adımına bak.";
  }
  if (/confirm your age|age.restricted/i.test(msg)) return "Video yaş sınırlı olduğu için açılamıyor.";
  if (/members.only/i.test(msg)) return "Video yalnızca kanal üyelerine açık.";
  if (/private/i.test(msg)) return "Video gizli.";
  if (/copyright/i.test(msg)) return "Video telif yüzünden kaldırılmış.";
  if (/unavailable|not available|removed/i.test(msg)) return "Video kaldırılmış ya da bu ülkede açılmıyor.";
  if (/unable to download|http error|timed? ?out/i.test(msg)) return "Linke ulaşılamadı.";
  return msg;
}

export function maskSecret(value) {
  if (!value) return "••••••••";
  if (value.length <= 6) return "•".repeat(value.length);
  return `${value.slice(0, 2)}${"•".repeat(Math.min(10, value.length - 4))}${value.slice(-2)}`;
}

export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Telefonda VLC'yi açan adres; bilgisayarda yayının kendisi (tarayıcı çalar). */
/** Kendi sunucumuzun linkine cihazın numarasını ekler; elle verilmiş başka linklere dokunmaz. */
export function tagStream(url, tag) {
  return /\/stream\/[\w-]{43,}$/.test(url) ? `${url}?k=${tag}` : url;
}

export function buildVlcHref(streamUrl) {
  if (!streamUrl) return "#";
  if (isIOS()) {
    return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(streamUrl)}`;
  }
  if (isAndroid()) {
    try {
      const u = new URL(streamUrl);
      const scheme = u.protocol.replace(":", "");
      const rest = `${u.host}${u.pathname}${u.search}`;
      return `intent://${rest}#Intent;scheme=${scheme};package=org.videolan.vlc;type=audio/mpeg;end`;
    } catch {
      return streamUrl;
    }
  }
  return streamUrl;
}

export async function copyText(text) {
  if (!text) return false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // iOS Safari fallback'ine düş
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function sortQueueEntries(raw) {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw)
    .filter(([, v]) => v && typeof v === "object" && typeof v.url === "string")
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => {
      const oa = Number(a.order ?? a.addedAt ?? 0);
      const ob = Number(b.order ?? b.addedAt ?? 0);
      if (oa !== ob) return oa - ob;
      return a.id.localeCompare(b.id);
    });
}

export const TERMUX_COMMANDS = {
  start: "cd ~/music/server && ./start.sh",
  stop: "cd ~/music/server && ./start.sh stop",
  // Önce git pull: eski kurulumdaki start.sh yeni gereken paketi bilmez.
  update: "cd ~/music && git pull --ff-only; ./server/start.sh update",
  sifre: "cd ~/music/server && ./start.sh sifre",
};

export function isAndroid() {
  return /Android/i.test(navigator.userAgent || "");
}

/** 1.1: şarkıda gezinme ve siteden başlatma. 1.2: ses kalitesi. 1.3: internetten dinleme. 1.4: Termux açılınca kendiliğinden başlama. */
export function isRecentServer(server, need = 1) {
  const [major, minor] = String(server?.version || "").split(".").map(Number);
  return major > 1 || (major === 1 && minor >= need);
}

/**
 * Kopyalamayı beklemeden, dokunuşun içinde bitirir: sayfadan çıkmadan önce komut panoda olmalı. Odağı değiştirmez, o yüzden açık bir pencerenin içinde de çalışır.
 */
export function copyNow(text) {
  let done = false;
  const put = (event) => {
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    event.stopImmediatePropagation();
    done = true;
  };
  document.addEventListener("copy", put, true);
  try {
    done = document.execCommand("copy") && done;
  } catch {
    done = false;
  }
  document.removeEventListener("copy", put, true);
  return done;
}

/**
 * Termux'un Play Store sayfasını açar, orada Aç'a dokunmak yeter. Tarayıcı yalnızca buna izin veren
 * (BROWSABLE) uygulamaları doğrudan açabilir ve Termux izin vermiyor; bu linki Play Store'a o çevirir.
 */
export function openTermuxPage() {
  window.location.href =
    "intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.termux;end";
}

// ==================== VERİ HESABI ====================

export const DEFAULT_KBPS = 96;

/** Sunucu bilgileri tek alanda yollar: "96k 123 sinir" = 96 kbps, 123 MB gönderdi, internet linki neden yok. */
export function readBitrate(server) {
  const [rate, sent, trouble = ""] = String(server?.bitrate || "").split(" ");
  const kbps = parseInt(rate, 10);
  return { kbps: kbps > 0 ? kbps : null, sentMB: sent === undefined ? null : Number(sent) || 0, trouble };
}

/**
 * Sabit hızlı MP3: saniyede kbps/8 KB, yani saatte kbps x 0,45 MB. Üst sınır ağ paketlerinin payıdır.
 * Sunucu telefonu şarkıyı YouTube'dan kaliteden bağımsız, 110-160 kbps olarak indirir.
 * Oda trafiği (komut, sıra, sohbet) kişi başı saatte 0,2 MB'ı geçmiyor; sesi hiç taşımaz.
 */
export function dataFacts(kbps, people) {
  const low = kbps * 0.45;
  const high = low * 1.12;
  const source = [50, 80];
  const mbps = (value) => Math.max(0.1, Math.ceil(value / 100) / 10);
  return {
    listener: [low, high],
    hoursPerGB: 1000 / high,
    sends: [low * people, high * people],
    downloads: source,
    serverHoursPerGB: 1000 / (high * people + source[1]),
    listenerMbps: mbps(kbps * 2),
    uploadMbps: mbps(kbps * 2 * people),
    downloadMbps: 1,
    roomShare: (0.2 * (people + 1) * 720) / 10_000, // ücretsiz ayda 10 GB'ın oranı
  };
}

/** Link yalnızca sunucu telefonunun bağlı olduğu ağda mı açılır? */
export function isLocalLink(url) {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  const [a, b] = host.split(".").map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Adres "bu cihazın kendisi" mi? Sunucu telefonundan başka yerde hiçbir zaman açılmaz. */
export function isOwnDevice(url) {
  return /^https?:\/\/127\./i.test(String(url || ""));
}

/** YouTube kapağının daha net hali (kenarlarında siyah bant olur, sayfa keser). Başka site: null. */
export function sharperThumb(url) {
  const id = String(url || "").match(/^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\//)?.[1];
  return id && !navigator.connection?.saveData ? `https://i.ytimg.com/vi/${id}/sddefault.jpg` : null;
}
