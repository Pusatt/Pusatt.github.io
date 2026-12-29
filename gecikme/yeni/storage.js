const PREFIX = "birlikte_dinle_v1_";

function get(key, fallback = "") {
  try {
    const val = localStorage.getItem(PREFIX + key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function set(key, value) {
  try {
    if (value === null || value === undefined || value === "") {
      localStorage.removeItem(PREFIX + key);
    } else {
      localStorage.setItem(PREFIX + key, String(value));
    }
  } catch {
    // Özel gezinti vb. durumlarda sessizce yoksay
  }
}

let device = ""; // depolama kapalıysa sayfa açık kaldıkça geçerli
const random = (length) => Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => (n % 36).toString(36)).join("");

export const storage = {
  /** Bu cihazın rastgele numarası: sunucu aynı cihazı iki kez saymasın diye ses linkine eklenir. */
  getDevice() {
    device ||= get("device", "");
    if (!/^[a-z0-9]{10}$/.test(device)) {
      device = random(10);
      set("device", device);
    }
    return device;
  },

  getNickname: () => get("nickname", ""),
  setNickname: (v) => set("nickname", (v || "").trim().slice(0, 32)),

  getRoomKey: () => get("room_key", ""),
  setRoomKey: (v) => set("room_key", (v || "").trim()),

  getCustomStreamUrl: () => get("custom_stream_url", ""),
  setCustomStreamUrl: (v) => set("custom_stream_url", (v || "").trim()),

  // "Odadan çık" dendiyse sayfa yenilenince kendiliğinden geri girilmez.
  getAutoJoin: () => get("auto_join", "1") === "1",
  setAutoJoin: (v) => set("auto_join", v ? "1" : "0"),

  getChatSeenAt: () => Number(get("chat_seen_at", "0")) || 0,
  setChatSeenAt: (ts) => set("chat_seen_at", String(ts || 0)),

  getDismissedErrorAt: () => Number(get("dismissed_error_at", "0")) || 0,
  setDismissedErrorAt: (ts) => set("dismissed_error_at", String(ts || 0)),

  getManualFirebaseConfig() {
    const raw = get("firebase_config", "");
    if (!raw) return null;
    try {
      const cfg = JSON.parse(raw);
      return isValidFirebaseConfig(cfg) ? cfg : null;
    } catch {
      return null;
    }
  },

  setManualFirebaseConfig(cfg) {
    if (!cfg || !cfg.databaseURL || !cfg.apiKey) {
      set("firebase_config", "");
      return;
    }
    set("firebase_config", JSON.stringify({
      apiKey: cfg.apiKey.trim(),
      databaseURL: cfg.databaseURL.trim(),
      authDomain: cfg.authDomain || "",
      projectId: cfg.projectId || "",
    }));
  },

  clearAll() {
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(PREFIX)) localStorage.removeItem(k);
      }
    } catch {
      // yoksay
    }
  },
};

export function isValidFirebaseConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return false;
  const db = String(cfg.databaseURL || "").trim();
  const key = String(cfg.apiKey || "").trim();
  if (!db || !key) return false;
  if (/YOUR-PROJECT|YOUR_WEB_API_KEY/i.test(db + key)) return false;
  return /^https?:\/\/.+/.test(db);
}

/**
 * Firebase yapılandırmasını şu öncelikle yükler:
 * 1) Test amaçlı ?emulator=1 URL parametreleri (yalnızca localhost'ta)
 * 2) Tarayıcıya manuel kaydedilen yapılandırma (localStorage)
 * 3) Kök dizindeki ./firebase-config.js dosyası
 */
export async function resolveFirebaseConfig() {
  const params = new URLSearchParams(window.location.search);
  // Yalnızca yerelde: canlı sitede açık kalsaydı hazırlanmış bir link kayıtlı oda
  // şifresini başkasının sunucusuna gönderebilirdi.
  const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (local && params.get("emulator") === "1") {
    const dbUrl = params.get("db") || "http://127.0.0.1:9000/?ns=demo-music-default-rtdb";
    const authHost = params.get("auth") || "127.0.0.1:9099";
    return {
      source: "emulator",
      emulator: { authHost, dbUrl },
      config: {
        apiKey: params.get("apiKey") || "demo-api-key",
        databaseURL: dbUrl,
        projectId: params.get("projectId") || "demo-music",
      },
    };
  }

  let fileConfig = null;
  try {
    const mod = await import("../firebase-config.js");
    if (isValidFirebaseConfig(mod?.firebaseConfig)) {
      fileConfig = mod.firebaseConfig;
    }
  } catch {
    // firebase-config.js henüz oluşturulmamış — normal, kullanıcı arayüzden girebilir
  }

  const manual = storage.getManualFirebaseConfig();
  if (manual) {
    return { source: "local", config: manual, fileConfig };
  }
  if (fileConfig) {
    return { source: "file", config: fileConfig, fileConfig };
  }
  return { source: "none", config: null, fileConfig: null };
}
