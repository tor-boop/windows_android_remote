// Service worker: sovelluksen offline-kuori + omien tiedostoprojektien tarjoilu
// polusta ./sandbox/<projekti-id>/<tiedosto> (tiedostot ladataan ensin
// kirjautuneena Supabasesta ja tallennetaan Cache Storageen).
const SHELL_CACHE = "tb-shell-v1";
const SANDBOX_CACHE = "tb-sandbox";
const SHELL = ["./", "index.html", "styles.css", "app.js", "config.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png",
  "vendor/supabase.mjs", "vendor/jszip.min.js"];

const HOOK = `<script>(()=>{if(window.__tb)return;window.__tb=1;
const send=(type,args)=>{try{parent.postMessage({__tb:1,type,args:args.map(a=>{
 if(a instanceof Error)return a.stack||String(a);
 if(typeof a==='object'){try{return JSON.stringify(a)}catch(e){return String(a)}}return String(a)})},'*')}catch(e){}};
for(const k of ['log','info','warn','error','debug']){const o=console[k].bind(console);
 console[k]=(...a)=>{send(k,a);o(...a)}}
addEventListener('error',e=>send('error',[e.message+' @ '+(e.filename||'')+':'+(e.lineno||'')]));
addEventListener('unhandledrejection',e=>send('error',['Unhandled rejection: ',e.reason]));
let f=0,t=performance.now();const loop=n=>{f++;if(n-t>=1000){send('fps',[Math.round(f*1000/(n-t))]);f=0;t=n}requestAnimationFrame(loop)};
requestAnimationFrame(loop);})();</script>`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("tb-shell-") && k !== SHELL_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  const scope = new URL(self.registration.scope);
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel.startsWith("sandbox/")) { e.respondWith(serveSandbox(url)); return; }
  // Kuori: verkko ensin (päivitykset tulevat heti), välimuisti jos ei verkkoa.
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(SHELL_CACHE)).put(e.request, res.clone());
      return res;
    } catch {
      return (await caches.match(e.request)) || (await caches.match("index.html")) || Response.error();
    }
  })());
});

async function serveSandbox(url) {
  const cache = await caches.open(SANDBOX_CACHE);
  const key = url.origin + url.pathname;
  let res = await cache.match(key);
  if (!res && url.pathname.endsWith("/")) res = await cache.match(key + "index.html");
  if (!res) return new Response("404 – tiedostoa ei löytynyt projektista: " + decodeURIComponent(url.pathname),
    { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const type = res.headers.get("content-type") || "";
  if (type.includes("text/html")) {
    let html = await res.text();
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + HOOK) : HOOK + html;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  return res;
}
