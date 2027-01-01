/* Offline shell. Network first, so new versions always win online.
   Caches are shared by every site on this address, so this worker only ever
   removes its own old caches. */
const PREFIX = "counterdoor-kitchen-";
const CACHE = PREFIX + "3.30.0";
const SHELL = ["./", "index.html", "app.css", "app.js", "helper.js", "owner.js", "payouts.js", "plan.js", "qr.js", "share.js", "look.js", "counterdoor-engine.js", "delivery.js", "alerts.js", "change.js", "board.js", "extras.js",
  "maplibre/maplibre-gl.css", "maplibre/maplibre-gl-csp.js", "maplibre/maplibre-gl-csp-worker.js",
  "../errors.js", "../fonts/geist-latin.woff2", "manifest.webmanifest",
  "icon.svg", "icon-192.png", "favicon-32.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" }))))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  /* The page and its code are always checked with the server: phones kept old copies for up to ten minutes after an update
     (Noor, Dec 28), and once one old file beside new ones, so a new page was missing (Dec 31). */
  const ask = e.request.mode === "navigate" || /\.(js|css)$/.test(url.pathname) ? new Request(e.request, { cache: "no-cache" }) : e.request;
  e.respondWith(fetch(ask).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {}); }
    return res;
  }).catch(async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request, { ignoreSearch: true })) ||
      (e.request.mode === "navigate" ? cache.match("./", { ignoreSearch: true }) : Response.error());
  }));
});
/* A new order while the app is closed. The app rings by itself when it is on screen, so the notification is quiet then. */
self.addEventListener("push", (e) => e.waitUntil((async () => {
  let d = {}; try { d = e.data.json(); } catch (x) {}
  const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).some((c) => c.visibilityState === "visible" && c.url.startsWith(self.registration.scope));
  await self.registration.showNotification(String(d.title || "New order").slice(0, 80), { body: String(d.body || "Open the app to see it.").slice(0, 160), tag: String(d.tag || "order").slice(0, 80),
    renotify: true, requireInteraction: true, silent: open, icon: "icon-192.png", badge: "favicon-32.png", ...(open ? {} : { vibrate: [400, 150, 400, 150, 400] }) });
})()));
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil((async () => {
  const mine = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((c) => c.url.startsWith(self.registration.scope));
  if (mine) return mine.focus(); return self.clients.openWindow(self.registration.scope); })()); });
