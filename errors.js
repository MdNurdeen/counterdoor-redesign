/* The apps moved to order.plateby.com. Old links, printed codes and home screen icons go there with everything they carried. */
if (location.hostname === "mdnurdeen.github.io") location.replace("https://order.plateby.com" + location.pathname.replace(/^\/[^/]+/, "") + location.search + location.hash);
/* Tells us when a page breaks: what broke, where in our code, which version and what kind of device.
   Never what was typed, who it is, or the page address. At most 5 a visit, each once. */
(function () {
  "use strict";
  var VERSION = "3.30.1", seen = {}, sent = 0;
  var app = /\/restaurant\//.test(location.pathname) ? "restaurant" : "order";
  function device() {
    var u = navigator.userAgent, os = /iPhone|iPad/.test(u) ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : "Other";
    return os + ", " + (/CriOS|Chrome/.test(u) ? "Chrome" : /FxiOS|Firefox/.test(u) ? "Firefox" : /Safari/.test(u) ? "Safari" : "other");
  }
  function tell(message, place) {
    message = String(message || "").slice(0, 400);
    /* No connection, a stopped request, or somebody's browser add-on: not our page breaking. */
    if (!message || /^Script error|ResizeObserver|Failed to fetch|Load failed|NetworkError|AbortError|aborted|extension:/i.test(message + place)) return;
    var key = message + place;
    if (seen[key] || sent >= 5) return;
    seen[key] = 1; sent++;
    try {
      fetch("https://rdvoqnplljmwikmqquuw.supabase.co/rest/v1/rpc/report_page_error", { method: "POST", keepalive: true,
        headers: { apikey: "sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi", "Content-Type": "application/json" },
        body: JSON.stringify({ p: { app: app, version: VERSION, message: message, place: place, device: device() } }) }).catch(function () {});
    } catch (e) { /* never make it worse */ }
  }
  function spot(text) { var m = String(text || "").match(/([\w-]+\.js)[^:\s]*:(\d+)/); return m ? m[1] + ":" + m[2] : ""; }
  window.addEventListener("error", function (e) { if (e.message) tell(e.message, spot((e.filename || "") + ":" + (e.lineno || 0))); });
  window.addEventListener("unhandledrejection", function (e) { var r = e.reason || {}; tell(r.message || r, spot(r.stack)); });
})();
