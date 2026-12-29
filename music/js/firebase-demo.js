// Yalnızca önizleme: Firebase yerine bellekte duran örnek oda.
const T = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const now = () => Date.now();
const Q = new URLSearchParams(location.search);
const mode = Q.get("m") || "playing";
const S = {
  server: mode === "offline" ? { online: false, version: Q.get("v") || "1.4.0" } : { online: true, streaming: mode !== "standby", heartbeat: now() + 9e8, listeners: Number(Q.get("l") ?? 2), version: Q.get("v") || "1.4.0", bitrate: Q.get("b") || "96k 124", streamUrl: Q.get("radyo") ? Q.get("radyo") : Q.has("mp3") ? new URL("deneme.mp3", location.href).href : /lan|yok/.test(Q.get("link")) ? undefined : "https://ornek-kelime-dizisi-burada.trycloudflare.com/Zk3vQ0m8sYp1LxT7cRw2NfHd9uJbE5aGq4oViK6tMXy", lanUrl: Q.get("link") === "yok" ? undefined : Q.has("loop") ? "http://127.0.0.1:8000/stream" : "http://192.168.1.20:8000/stream" },
  player: { state: mode === "standby" ? "standby" : mode === "idle" ? "idle" : mode === "loading" ? "loading" : mode, elapsed: 83, updatedAt: now(), current: /idle|standby|offline/.test(mode) ? null : { id: "x", title: "Rick Astley - Never Gonna Give You Up (Official Video)", uploader: "Rick Astley", addedBy: "Pusat", duration: 213, thumbnail: T("dQw4w9WgXcQ") } },
  control: { paused: mode === "paused" },
  queue: mode === "idle" ? null : {
    a: { url: "https://youtu.be/9bZkp7q19f0", title: "PSY - GANGNAM STYLE(강남스타일) M/V", thumbnail: T("9bZkp7q19f0"), addedBy: "Misafir", duration: 252, order: 1, type: "video" },
    b: { url: "https://youtu.be/kJQP7kiw5Fk", title: "Luis Fonsi - Despacito ft. Daddy Yankee", thumbnail: T("kJQP7kiw5Fk"), addedBy: "Pusat", duration: 282, order: 2, type: "video" },
    c: { url: "https://youtube.com/playlist?list=PLx", addedBy: "Pusat", order: 3, type: "playlist" },
    d: { url: "https://youtu.be/JGwWNGJdvx8", title: "Ed Sheeran - Shape of You (Official Music Video)", thumbnail: T("JGwWNGJdvx8"), addedBy: "Misafir", duration: 263, order: 4, type: "video" },
    e: { url: "https://youtu.be/fJ9rUzIMcZQ", title: "Queen – Bohemian Rhapsody (Official Video Remastered)", thumbnail: T("fJ9rUzIMcZQ"), addedBy: "Pusat", duration: 360, order: 5, type: "video" },
  },
  lastError: Q.get("e") ? { title: "Eski bir şarkı", message: "ERROR: Private video", at: now() } : null,
  chat: Q.has("alone") ? null : { 1: { sender: "Misafir", text: "açtım, geliyor mu sana da?", at: now() - 9e7, uid: "b" }, 2: { sender: "Pusat", text: "geliyor, aynı yerdeyiz", at: now() - 8.99e7, uid: "a" }, 3: { sender: "Misafir", text: "bu şarkıyı çok seviyorum", at: now() - 300000, uid: "b" }, 4: { sender: "Misafir", text: "sıraya birkaç tane daha attım, sonunda uzun bir liste var ona göre", at: now() - 290000, uid: "b" }, 5: { sender: "Pusat", text: "süper, telefonu kilitledim hâlâ çalıyor", at: now() - 60000, uid: "a" } },
};
let H = {};
const emit = (k) => ({ server: H.onServer, player: H.onPlayer, control: H.onControl, queue: H.onQueue, lastError: H.onError, chat: H.onChat })[k]?.(structuredClone(S[k]));
let n = 10;
if (Q.get("sonra")) setTimeout(() => { S.server.streamUrl = Q.get("sonra"); emit("server"); }, 14000);
if (Q.has("yeni")) setTimeout(() => { S.server.streamUrl += "?iki"; emit("server"); }, 9000);
export class RoomClient {
  uid = "a"; now() { return Date.now(); }
  async connect(c, key, h, o) { await new Promise((r) => setTimeout(r, 500)); if (key === "yanlis" && !o.create) throw { code: "app/room-not-found" }; H = h; h.onConnection(true); h.onHere(Q.has("alone") ? [] : ["Misafir"]); Object.keys(S).forEach(emit); }
  async disconnect() { H = {}; }
  async addQueueItem(i) { S.queue ??= {}; S.queue["n" + ++n] = { ...i, order: 1e3 + n }; emit("queue"); if (!S.player.current && S.server.streaming) setTimeout(() => this.skip(), 900); }
  async removeQueueItem(id) { delete S.queue[id]; emit("queue"); }
  async restoreQueueItem({ id, ...i }) { S.queue ??= {}; S.queue[id] = i; emit("queue"); }
  async moveQueueItem(id, order) { S.queue[id].order = order; emit("queue"); }
  async clearQueue() { S.queue = null; emit("queue"); }
  async setPaused(p) { S.control.paused = p; S.player = { ...S.player, state: p ? "paused" : "playing", updatedAt: now() }; emit("control"); setTimeout(() => emit("player"), 300); }
  async skip() { const [id, i] = Object.entries(S.queue || {}).sort((a, b) => a[1].order - b[1].order)[0] || []; S.control.paused = false; if (!id) S.player = { state: "idle", current: null }; else { delete S.queue[id]; S.player = { state: "loading", elapsed: 0, updatedAt: now(), current: { ...i, id } }; setTimeout(() => { S.player = { ...S.player, state: "playing", updatedAt: now() }; emit("player"); }, 1500); } emit("control"); emit("queue"); emit("player"); }
  setName() {} setAway() {}
  async setQuality(k) { setTimeout(() => { S.server.bitrate = `${k}k 125`; emit("server"); }, 900); }
  async seek(to) { setTimeout(() => { S.player = { ...S.player, elapsed: to, updatedAt: now() }; emit("player"); }, 700); }
  async wake() { setTimeout(() => { S.server.streaming = true; S.player = { state: "idle" }; emit("player"); emit("server"); this.skip(); }, 1200); }
  async sleep() { setTimeout(() => { S.server.streaming = false; S.player = { state: "standby" }; emit("player"); emit("server"); }, 900); }
  async shutdownServer() { setTimeout(() => { S.server.online = false; emit("server"); }, 900); }
  async sendChat({ sender, text }) { S.chat["m" + ++n] = { sender, text, at: now(), uid: "a" }; emit("chat"); }
}
export const formatFirebaseError = (e) => e.message || "Hata";
