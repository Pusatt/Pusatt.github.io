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
 * Kullanıcı girdisini doğrular ve video / playlist / belirsiz (ikisi birden) olarak ayrıştırır.
 * @param {string} raw
 */
export function parseMediaInput(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Lütfen bir YouTube linki yapıştırın." };
  }
  if (trimmed.length > 600) {
    return { ok: false, error: "Link çok uzun (en fazla 600 karakter)." };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Geçerli bir web adresi (https://...) girin." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Yalnızca http:// veya https:// linkleri desteklenir." };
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

  return { ok: false, error: "Bu YouTube adresinde video veya playlist bulunamadı." };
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

export function maskSecret(value) {
  if (!value) return "••••••••";
  if (value.length <= 6) return "•".repeat(value.length);
  return `${value.slice(0, 2)}${"•".repeat(Math.min(10, value.length - 4))}${value.slice(-2)}`;
}

export function buildVlcHref(streamUrl) {
  if (!streamUrl) return "#";
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIOS) {
    return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(streamUrl)}`;
  }
  if (/Android/i.test(ua)) {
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
  start: "cd ~/music/server && ./start.sh\n",
  stop: "cd ~/music/server && ./start.sh stop\n",
};

export function isAndroid() {
  return /Android/i.test(navigator.userAgent || "");
}

/**
 * Termux komutunu (sonunda Enter/satır sonu ile) panoya kopyalar ve Android'de
 * doğrudan Termux uygulamasını açmaya çalışır.
 */
export async function launchTermuxCommand(command) {
  const copied = await copyText(command);
  const android = isAndroid();
  if (android) {
    // Pano kopyalamasının tamamlanması için kısa gecikme sonrası Termux'a geç
    setTimeout(() => {
      window.location.href =
        "intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.termux;end";
    }, 150);
  }
  return { copied, android };
}
