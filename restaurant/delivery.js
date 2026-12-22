/* Delivery companies — the restaurant side.
   Lives next to counterdoor-engine.js and never changes it. Uses the same
   signed-in session the engine keeps (the engine refreshes it every few
   seconds), the same project and the same publishable key.
   The private delivery key never reaches this device: finding, connecting
   and ranking companies go through CounterDoor's delivery-settings server
   function, which checks the owner PIN first. */
(function (global) {
  "use strict";
  const O = global.CounterDoorConfig || {};
  const URL_ = O.supabaseUrl || "https://rdvoqnplljmwikmqquuw.supabase.co";
  const ANON = O.anonKey || "sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi";
  const SESSION_KEY = "counterdoor-restaurant-v2-session-v2";

  function token() {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
      if (s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now())) return s.access_token;
    } catch (e) {}
    return null;
  }
  async function call(path, body) {
    const t = token();
    if (!t) throw new Error("You are signed out on this device. Sign in again.");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(URL_ + path, {
        method: "POST", signal: ctrl.signal,
        headers: { apikey: ANON, Authorization: "Bearer " + t, "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) {}
      if (!res.ok) throw new Error(plain((data && (data.message || data.error)) || ""));
      return data;
    } catch (e) {
      if (e.name === "AbortError") throw new Error("The connection timed out. Check the internet and try again.");
      if (e instanceof TypeError) throw new Error("No connection. Check the internet and try again.");
      throw e;
    } finally { clearTimeout(timer); }
  }
  function plain(m) {
    m = String(m || "");
    if (/PIN unlock required/i.test(m)) return "Enter the owner PIN to change delivery settings.";
    if (/not set up/i.test(m)) return "Delivery is not set up yet. The connection key still needs to be added.";
    if (m && m.length <= 200 && !/sql|postgres|supabase|function|rpc/i.test(m)) return m;
    return "That did not work. Try again in a moment.";
  }
  const rpc = (name, args) => call("/rest/v1/rpc/" + name, args);
  const settings = (slug, action, extra) =>
    call("/functions/v1/delivery-settings", Object.assign({ slug, action }, extra || {}))
      .then((d) => (d && d.ok === false ? Promise.reject(new Error(plain(d.error))) : d && d.data));

  global.CounterDoorDelivery = {
    /* order uuid -> delivery status, or { status: "not_sent", can_send, why_not } */
    status: (orderUuid) => rpc("member_delivery_status", { p_order_id: orderUuid }),
    send: (orderUuid) => rpc("member_send_to_delivery", { p_order_id: orderUuid }),
    /* restaurant uuid + { delivery_connection_on?, auto_send? } — owner PIN */
    saveSwitches: (restaurantUuid, patch) =>
      rpc("member_set_config", { p_restaurant_id: restaurantUuid, p_patch: patch }),
    /* chat with the driver: separate from the chat with the customer */
    driverChats: (restaurantUuid) => rpc("member_driver_chats", { p_restaurant_id: restaurantUuid }),
    driverSay: (orderUuid, text, id) => rpc("member_driver_message", { p_order_id: orderUuid, p_body: text, p_id: id }),
    driverSeen: (orderUuid) => rpc("member_driver_seen", { p_order_id: orderUuid }),
    /* finished deliveries since a time: what the restaurant paid above the customer's fee, or kept */
    covered: (restaurantUuid, fromIso) => rpc("member_delivery_covered", { p_restaurant_id: restaurantUuid, p_from: fromIso }),
    links: (slug) => settings(slug, "links"),
    findNearby: (slug) => settings(slug, "area"),
    connect: (slug, companyId) => settings(slug, "connect", { company_id: companyId }),
    setRanks: (slug, companyIds) => settings(slug, "rank", { company_ids: companyIds }),
    disconnect: (slug, companyId) => settings(slug, "disconnect", { company_id: companyId }),
    /* name, address or phone changed: send them (and the new map point) to every company */
    sync: (slug, usePickedPoint) => settings(slug, "sync", { use_saved_point: !!usePickedPoint }),
  };
})(window);
