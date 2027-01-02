/* Offline shell. Network first, so new versions always win online.
   Caches are shared by every site on this address, so this worker only ever
   removes its own old caches. */
const PREFIX = "counterdoor-order-";
const CACHE = PREFIX + "3.30.1";
const SHELL = ["./", "index.html", "styles.css", "app.js", "errors.js", "theme.js", "start.js", "food.js", "counterdoor-engine.js", "driver-map.js", "driver-chat.js", "order-change.js", "your-orders.js", "notify.js",
  "fonts/libre-franklin-latin.woff2", "images/hero.jpg", "manifest.webmanifest",
  "icon.svg", "icon-192.png", "favicon-32.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" }))))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(new URL("restaurant/", self.registration.scope).pathname)) return;
  /* The page itself is always checked with the server: phones kept an old copy for up to ten minutes after an update (Noor, Dec 28). */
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
/* News about one order, for a customer who turned it on. A tap opens the page they turned it on from. */
self.addEventListener("push", (e) => e.waitUntil((async () => {
  let d = {}; try { d = e.data.json(); } catch (x) {}
  await self.registration.showNotification(String(d.title || "Your order").slice(0, 80), { body: String(d.body || "Open to see it.").slice(0, 160), tag: "my-order", renotify: true, icon: "icon-192.png", badge: "favicon-32.png" });
})()));
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil((async () => {
  const kitchen = new URL("restaurant/", self.registration.scope).href;
  const mine = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((c) => c.url.startsWith(self.registration.scope) && !c.url.startsWith(kitchen));
  if (mine) return mine.focus();
  const saved = await (await caches.open("plateby-notify")).match("page").catch(() => null), to = saved ? await saved.text() : self.registration.scope;
  return self.clients.openWindow(to.startsWith(self.registration.scope) ? to : self.registration.scope); })()); });
