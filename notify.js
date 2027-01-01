/* Free phone notifications about one order (Jan 1, 2027). The phone shows its own question after a tap; nothing is asked before that.
   On an iPhone this exists only for a page kept on the Home Screen, so the button stays hidden elsewhere. */
"use strict";
(function () {
  var KEY = "counterdoor-notify", $ = function (id) { return document.getElementById(id); };
  var can = function () { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Notification.permission !== "denied"; };
  var on = function () { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { return []; } };
  var bytes = function (s) { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), function (c) { return c.charCodeAt(0); }); };
  var busy = false, now = null;
  function draw(o) {
    now = o; var b = $("notifyButton"), n = $("notifyNote"); if (!b || !o) return;
    var open = ["scheduled", "new", "preparing", "ready", "delivery"].indexOf(o.status) >= 0 && !(o.status === "ready" && o.fulfilment === "pickup");
    var mine = on().indexOf(o.id) >= 0;
    b.hidden = !open || mine || !can() || !CD.customerPush || !CD.trackingToken(o.id);
    if (open && mine) { n.textContent = "This phone gets a notification when your order changes."; n.hidden = false; }
    else if (!n.dataset.err || !open) n.hidden = true;
  }
  window.drawNotify = draw;
  setInterval(function () { if (now && !busy && $("trackingView") && !$("trackingView").hidden) draw(now); }, 1500);
  document.addEventListener("click", async function (e) {
    if (!e.target.closest || !e.target.closest("#notifyButton") || busy || !now) return;
    var o = now, b = $("notifyButton"), n = $("notifyNote"); busy = true; b.disabled = true; delete n.dataset.err;
    try {
      if (await Notification.requestPermission() !== "granted") throw new Error("");
      var r = await navigator.serviceWorker.ready, key = await CD.pushKey(), sub = await r.pushManager.getSubscription();
      if (sub && sub.options && sub.options.applicationServerKey && btoa(String.fromCharCode.apply(null, new Uint8Array(sub.options.applicationServerKey))) !== btoa(String.fromCharCode.apply(null, bytes(key)))) { await sub.unsubscribe(); sub = null; }
      sub = sub || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      var j = sub.toJSON();
      await CD.customerPush(o.id, { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
      try { localStorage.setItem(KEY, JSON.stringify(on().concat(o.id).slice(-10))); } catch (x) {}
      try { (await caches.open("plateby-notify")).put("page", new Response(location.href)); } catch (x) {}
    } catch (x) { if (x && x.message) { n.textContent = "Notifications could not be turned on. This page still updates by itself."; n.dataset.err = "1"; n.hidden = false; } }
    busy = false; b.disabled = false; draw(now);
  });
})();
