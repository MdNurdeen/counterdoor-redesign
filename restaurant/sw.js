/* Offline shell. Network first, so new versions always win online.
   Caches are shared by every site on this address, so this worker only ever
   removes its own old caches. */
const PREFIX = "counterdoor-kitchen-";
const CACHE = PREFIX + "3.6.1";
const SHELL = ["./", "index.html", "app.css", "app.js", "helper.js", "owner.js", "look.js", "counterdoor-engine.js", "delivery.js", "change.js", "board.js",
  "maplibre/maplibre-gl.css", "maplibre/maplibre-gl-csp.js", "maplibre/maplibre-gl-csp-worker.js",
  "../fonts/geist-latin.woff2", "manifest.webmanifest",
  "icon.svg", "icon-192.png", "favicon-32.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" }))))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  /* The page itself is always checked with the server: phones kept an old copy for up to ten minutes after an update (Noor, Dec 28). */
  const ask = e.request.mode === "navigate" ? new Request(e.request, { cache: "no-cache" }) : e.request;
  e.respondWith(fetch(ask).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {}); }
    return res;
  }).catch(async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request, { ignoreSearch: true })) ||
      (e.request.mode === "navigate" ? cache.match("./", { ignoreSearch: true }) : Response.error());
  }));
});
