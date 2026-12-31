/* The customer's chat with the driver. Sits next to counterdoor-engine.js and never changes it.
   It is separate from the chat with the restaurant: neither the restaurant nor the delivery
   company's office sees it here. It appears only when a driver is on the order and the delivery
   side has this chat switched on. The order's private tracking link is the only key. */
(function () {
  "use strict";
  const O = window.CounterDoorConfig || {};
  const URL_ = O.supabaseUrl || "https://rdvoqnplljmwikmqquuw.supabase.co";
  const KEY = O.anonKey || "sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const time = (t) => new Date(t).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
  let chat = null, forOrder = null, busy = false, retry = null;

  function order() {
    const CD = window.CounterDoorEngine; /* app.js names the order on screen */
    const id = $("trackingView").hidden ? null : $("trackingView").dataset.order;
    const o = CD && id && CD.getOrder(id);
    if (!o || o.fulfilment !== "delivery") return null;
    let token = null;
    try { token = (JSON.parse(localStorage.getItem("counterdoor-customer-cache-v2") || "{}").tokens || {})[o.id]; } catch (e) {}
    return token ? { o, token } : null;
  }
  async function rpc(name, args) {
    const res = await fetch(URL_ + "/rest/v1/rpc/" + name, { method: "POST", signal: AbortSignal.timeout(12000),
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error((data && data.message) || ""); e.server = true; throw e; }
    return data;
  }
  const note = (text, bad) => { const n = $("driverNote"); n.hidden = !text; n.textContent = text || ""; n.classList.toggle("is-error", !!bad); };

  function draw() {
    const btn = $("messageDriverButton"), on = !!(chat && chat.on && (chat.open || chat.messages.length)), open = $("driverSheet").open;
    const n = chat && !open ? chat.unread : 0;
    btn.hidden = !on || !chat.open && !open;
    btn.innerHTML = `Message driver${n ? `<span class="msg-badge">${n}</span>` : ""}`;
    if (!btn.hidden) $("trackingActions").hidden = false;
    drawAssigned();
    const banner = $("driverNotice");
    banner.hidden = !n;
    if (n) banner.innerHTML = `<b>${esc(chat.driver || "Your driver")}, your driver</b><span>${esc(chat.messages.filter((m) => m.from === "driver").pop().text)}</span>`;
    if (!open || !chat) return;
    $("driverName").textContent = (chat.driver || "Driver") + (forOrder ? ", order " + forOrder : "");
    $("driverForm").hidden = $("driverQuick").hidden = !chat.open;
    if (chat.messages.some((m) => m.from === "me")) $("driverQuick").hidden = true;
    if (!chat.open) note("This delivery is finished, so the chat is closed.");
    $("driverEmpty").hidden = chat.messages.length > 0;
    const html = chat.messages.map((m, i) => {
      const mine = m.from === "me", next = chat.messages[i + 1], last = !next || next.from !== m.from || time(next.at) !== time(m.at) || m.state === "failed" || next.state !== m.state;
      const st = !mine ? "" : { sending: " · Sending", failed: " · Not sent", seen: " · Seen" }[m.state] || "";
      return `<li class="${mine ? "is-mine" : "is-theirs"}${last ? " is-last" : ""}${m.state === "failed" ? " is-failed" : ""}"><span class="visually-hidden">${mine ? "You" : "Driver"}: </span><p>${esc(m.text)}</p>${last ? `<time>${time(m.at)}${st}</time>` : ""}</li>`;
    }).join("");
    const list = $("driverThread"), box = $("driverScroll");
    if (list.dataset.html === html) return;
    const end = list.dataset.html === undefined || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    list.innerHTML = html; list.dataset.html = html;
    if (end) box.scrollTop = box.scrollHeight;
  }
  /* Noor, Dec 22: the customer was never told a driver took the order. The tracking page now says
     who the driver is and where they are, and tells the customer once when a driver is first on it. */
  const STAGE = { assigned: "is on the way to the restaurant", at_restaurant: "is at the restaurant", picked_up: "has your food and is on the way" };
  function drawAssigned() {
    const el = $("driverAssigned"), x = order();
    const live = !!(x && chat && chat.on && chat.driver && chat.open && !["delivered", "cancelled", "rejected"].includes(x.o.status));
    /* Nobody has accepted yet: say that, and never name a driver. */
    const finding = !!(x && chat && chat.on && !chat.driver && ["new", "offering"].includes(chat.status) && ["preparing", "ready"].includes(x.o.status));
    el.hidden = !live && !finding;
    if (finding) { if (el.textContent !== "Finding a driver for your order.") el.textContent = "Finding a driver for your order."; return; }
    if (!live) return;
    const line = (STAGE[chat.status] || "is taking your order");
    el.innerHTML = `<span><b>${esc(chat.driver)}</b>, your driver, ${esc(line)}.</span>`;
    const key = "cd-driver-told-" + x.o.id + "-" + chat.driver;
    let told = false; try { told = !!localStorage.getItem(key); localStorage.setItem(key, "1"); } catch (e) {}
    if (told) return;
    const msg = chat.driver + " is your driver for order " + x.o.id + ".";
    const live2 = $("liveStatus"); if (live2) live2.textContent = msg;
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
    try { if (document.hidden && "Notification" in window && Notification.permission === "granted" && navigator.serviceWorker)
      navigator.serviceWorker.ready.then((r) => r.showNotification("Driver on the way", { body: msg, tag: "driver-" + x.o.id })).catch(() => {}); } catch (e) {}
  }
  const map = (track) => { const m = window.CounterDoorDriverMap; if (m) m.show(track || null, forOrder); };
  async function load() {
    const x = order();
    if (!x) { chat = null; forOrder = null; map(null); if ($("driverSheet").open) $("driverSheet").close(); draw(); return; }
    if (forOrder !== x.o.id) { chat = null; forOrder = x.o.id; map(null); }
    /* No driver can be on it before the kitchen accepts, or after it is done. */
    if (!["ready", "delivery"].includes(x.o.status)) map(null);
    if (!["preparing", "ready", "delivery", "delivered"].includes(x.o.status) || busy || document.hidden) return draw();
    if (x.o.status === "delivered" && chat && !chat.open) return draw();
    busy = true;
    try { const c = await rpc("driver_chat_by_token", { p_token: x.token, p_seen: $("driverSheet").open }); if (forOrder === x.o.id) { chat = c; map(["ready", "delivery"].includes(x.o.status) ? c && c.track : null); } }
    catch (e) { /* the last known chat stays; the next check tries again */ }
    busy = false; draw();
  }
  async function send() {
    const field = $("driverInput"), text = field.value.trim(), x = order();
    if (!text) { field.focus(); return; }
    if (!x || $("driverSend").disabled) return;
    /* Trying the same words again after a lost connection must not send them twice. */
    if (!retry || retry.text !== text || retry.order !== x.o.id) retry = { id: uuid(), text, order: x.o.id };
    $("driverSend").disabled = true; note("");
    try {
      chat = await rpc("driver_message_by_token", { p_token: x.token, p_body: text, p_id: retry.id });
      retry = null; field.value = ""; draw(); $("driverScroll").scrollTop = $("driverScroll").scrollHeight;
    } catch (e) {
      note(/chat is closed/.test(e.message) ? e.message : /too many/.test(e.message) ? "Too many messages. Wait a little, or call the restaurant."
        : e.server ? "Not sent. Try again in a moment." : "Not sent. Check your connection and try again.", true);
    } finally { $("driverSend").disabled = false; }
  }
  function fit() {
    const v = window.visualViewport, s = $("driverSheet"); if (!v || !s.open) return;
    s.style.setProperty("--chat-h", Math.round(v.height) + "px"); s.style.setProperty("--chat-y", Math.round(v.offsetTop) + "px");
    $("driverScroll").scrollTop = $("driverScroll").scrollHeight;
  }
  function open() {
    if (!chat) return;
    note(""); delete $("driverThread").dataset.html;
    $("driverQuick").innerHTML = ["I am coming to the door", "Leave it at the door, please", "The buzzer does not work"]
      .map((q) => `<button type="button" class="chat-chip">${esc(q)}</button>`).join("");
    $("driverSheet").showModal(); document.body.classList.add("no-scroll");
    chat.unread = 0; draw(); fit(); $("driverScroll").focus({ preventScroll: true }); load();
  }
  $("messageDriverButton").addEventListener("click", open);
  $("driverNotice").addEventListener("click", open);
  $("driverClose").addEventListener("click", () => $("driverSheet").close());
  $("driverSheet").addEventListener("click", (e) => { if (e.target === $("driverSheet")) $("driverSheet").close(); });
  $("driverSheet").addEventListener("close", () => { document.body.classList.remove("no-scroll"); draw(); });
  $("driverQuick").addEventListener("click", (e) => { const c = e.target.closest(".chat-chip"); if (c) { $("driverInput").value = c.textContent; $("driverInput").focus(); } });
  $("driverForm").addEventListener("submit", (e) => { e.preventDefault(); send(); });
  if (window.visualViewport) { visualViewport.addEventListener("resize", fit); visualViewport.addEventListener("scroll", fit); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  setInterval(load, 5000); setTimeout(load, 1200);
  window.CounterDoorDriverChat = { load, draw };
})();
