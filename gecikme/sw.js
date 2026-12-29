let frames=null,t0=0,cfg={};const F=0.024; // 96k 48kHz: 288 bayt, 24 ms
const load=async()=>{if(frames)return;const b=new Uint8Array(await (await fetch("ton.mp3")).arrayBuffer());frames=[];for(let i=0;i+288<=b.length;i+=288)frames.push(b.subarray(i,i+288));t0=performance.now()/1000};
self.addEventListener("install",e=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(clients.claim()));
self.addEventListener("message",e=>{cfg={...cfg,...e.data}});
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);const m=/\/stream\/a{43}(\d)$/.exec(u.pathname)||/\/stream\/(a|b)[ab]{42}$/.exec(u.pathname);if(!m)return;
 e.respondWith((async()=>{await load();const net=u.pathname.includes("/yavas/")?{rtt:.45,step:.4}:{rtt:.12,step:.12};await new Promise(r=>setTimeout(r,net.rtt*1000));
  const now=()=>performance.now()/1000-t0;let pos=Math.floor((now()-4)/F);const start=pos*F;let alive=true;
  (await clients.matchAll({includeUncontrolled:true})).forEach(c=>c.postMessage({t:u.searchParams.get("t"),start,now:now(),wall:Date.now()}));
  return new Response(new ReadableStream({async start(c){while(alive){const to=Math.floor((now()-net.rtt/2)/F);if(!(cfg.stall&&performance.now()<cfg.stallUntil))try{const parts=[];for(;pos<to;pos++)parts.push(frames[((pos%frames.length)+frames.length)%frames.length]);if(parts.length){const o=new Uint8Array(parts.length*288);parts.forEach((p,i)=>o.set(p,i*288));c.enqueue(o)}}catch{return}
   if(cfg.stall===1){cfg.stall=2;cfg.stallUntil=performance.now()+cfg.ms} await new Promise(r=>setTimeout(r,net.step*1000))}},cancel(){alive=false}}),{headers:{"content-type":"audio/mpeg","cache-control":"no-store"}})})())});
