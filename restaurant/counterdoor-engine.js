"use strict";
/* PlateBy shared platform engine — customer page + restaurant app.
   One data layer, same sync API for every caller. Remote only: Supabase
   RPCs + Edge Functions. Server recomputes all money; customers
   order/track by tracking token; restaurant writes need a signed-in
   member session (Engine.signIn) plus a server-verified role PIN.
   Polling every 5s merges shelf (stock/config) + orders into the same
   cache shape, so screens never change. Mutations are optimistic with
   visible syncError on failure — never silent, never faked. If the
   server cannot be reached the caller gets a plain error and a retry.
   No card data ever stored or sent through this file: card payment is
   Stripe-hosted (Payment Element) against a server-created intent. */
(function (global) {
  const OVERRIDE = global.CounterDoorConfig || {};
  const CONFIG = {
    supabaseUrl: OVERRIDE.supabaseUrl || "https://rdvoqnplljmwikmqquuw.supabase.co",
    // Publishable anon key (filled Dec 17, 2026 night; 04 RPCs applied
    // live + verified). Safe in browser code ONLY because RLS + RPCs
    // guard every table. NEVER put a service_role/secret key here.
    anonKey: OVERRIDE.anonKey || "sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi",
    slug: OVERRIDE.slug || "punjabi-kitchen",
    // Stripe TEST publishable key (sandbox, filled Dec 17, 2026 night).
    // Public by design. Swap for the live key only at real launch.
    stripePublishableKey: Object.prototype.hasOwnProperty.call(OVERRIDE,"stripePublishableKey") ? OVERRIDE.stripePublishableKey : "pk_test_51UnWPCRqBLWIoGqXZYML4IhJFGQCoVPP9hqQVxHwNuyxdhTFkmmdHkWVlGuZ7EoNC457Q7vrk0AYq5a0DEOPNp4n003EV97i3b",
    pollMs: OVERRIDE.pollMs || 5000,
    restaurantApp: OVERRIDE.restaurantApp === true,
  };
  /* S8: restaurant app keys are namespaced so the customer/old apps
     on the same origin never share this session or order cache. */
  const KEY = CONFIG.restaurantApp ? "counterdoor-restaurant-v2-cache-v2" : "counterdoor-platform-v1";
  const SESSION_KEY = CONFIG.restaurantApp ? "counterdoor-restaurant-v2-session-v2" : "counterdoor-session-v1";
  const listeners = new Set();
  let channel = null;
  try { channel = new BroadcastChannel("counterdoor-platform"); } catch (e) {}
  let lastError = "";
  let ordersError = ""; // orders-read failure, isolated from membership/PIN setup
  let ordersCapped = false, ordersFrom = 0; /* only the newest 100 orders are kept here; ordersFrom is the time of the oldest of them */
  let older = []; /* past orders the owner asked for in History: kept in memory only */
  let lastSyncAt = 0;
  let membership = null; // {role, restaurantId, email} after sign-in
  /* Restaurant setup/lock screens do not need orders. The v2 app
     enables order loading only after PIN entry opens the daily app,
     so an orders-read problem can never block or scare setup. */
  let ordersEnabled = !CONFIG.restaurantApp;
  let inflight = Promise.resolve();
  const pending = new Map(); // local order id -> remote promise (awaitable)
  const ROLE_RANK = { staff: 1, manager: 2, owner: 3 };
  /* Server messages -> plain words a customer/staff member understands. */
  function plainError(msg) {
    const m = String(msg || "").trim();
    if (/^Order change: /.test(m) && m.length < 240) return m.slice(14); /* our own sentences */
    if (/refund is recorded, but it could not be sent/i.test(m)) return m;
    /* Our own field-validation sentences pass verbatim. */
    if (/account password|That password is not right|less obvious PIN|PIN needs 6 digits|cannot be set to 0|cannot be below 0|must start with https|GST\/HST number looks|must be between 1 and 180|looks too high|must be a number|Give every option|Option group|Option prices|Nothing was added|already on this item|Pick opening|Pick at least|Opening and closing|Type a valid|Type the item|Type a price|Create the .* PIN|must all be different|valid owner recovery/.test(m)
        && m.length<=220 && !/https?:\/\/[^\s]*\/(rpc|functions)\/|sql|postgres|supabase/i.test(m)) return m;
    if (/sold out|out of stock/i.test(m)) return "Something in the order just sold out. Remove it or pick a substitute, then try again.";
    if (/paused/i.test(m)) return "The restaurant is temporarily not taking orders right now. Schedule for later, or check back soon.";
    if (/minimum/i.test(m)) return "The order is under the delivery minimum. Add a little more, or switch to pickup.";
    if (/closed|outside.*hours|not open/i.test(m)) return "The restaurant is closed for that time. Pick a scheduled time when it is open.";
    if (/^Not saved\. The server said: /.test(m)) return m;
    /* Say the real reason: the old sentence hid what to fix (Noor, Dec 22). */
    if (/zone|delivery area|too far|distance/i.test(m)) return m.length <= 200 && !/https?:|sql|postgres|supabase/i.test(m)
      ? "Not saved. The server said: " + m : "The restaurant system did not accept that address or delivery distance. Check both and try again.";
    if (/too many|rate limit/i.test(m)) return "Too many tries. Wait a bit, then try again.";
    if (/invalid login|invalid.*credentials/i.test(m)) return "Email or password is wrong. Check both and try again.";
    if (/provider is not enabled|unsupported provider/i.test(m)) return "Google sign-in is not set up yet. Use email and password for now.";
    if (/already registered|already exists|user already/i.test(m)) return "An account with this email already exists. Log in instead, or reset the password.";
    if (/password.*(weak|short|at least)|weak password/i.test(m)) return "That password is too short or too weak. Use at least 8 characters.";
    if (/email.*not confirmed|confirm your email/i.test(m)) return "Confirm your email first — open the confirmation link we sent, then log in.";
    if (/email link is invalid|link.*expired|expired.*link|otp_expired|access_denied/i.test(m)) return "That email link has expired or was already used. Request a new one below.";
    if (/invalid.*email|email.*invalid|unable to validate email/i.test(m)) return "That email address does not look right. Check it and try again.";
    if (/invite/i.test(m) && m.length<180 && !/https?:|rpc|sql|table/i.test(m)) return m;
    if (/permission denied|row-level security|rls/i.test(m)) return "Your account is signed in, but the restaurant system would not share your restaurant yet. Try again in a moment — if this stays, the owner link needs checking.";
    if (/jwt|token.*(expired|invalid)|session.*expired/i.test(m)) return "Your sign-in expired. Sign in again to reconnect this device.";
    if (/same pin|pin.*(duplicate|different|already used|must be different)/i.test(m)) return "Staff, Manager and Owner PINs must all be different. Pick a different PIN.";
    if (/pin.*(too easy|trivial|guess)/i.test(m)) return "That PIN is too easy to guess. Use digits that are not repeated or a simple sequence.";
    if (/wrong pin|pin.*incorrect|incorrect.*pin|that pin is not right/i.test(m)) return "That PIN is not right. Check it and try again.";
    if (/cooldown|paused.*login|too many.*pin/i.test(m)) return "That login is paused after wrong tries. Wait for the countdown, then try again.";
    if (/refund/i.test(m) && /could not|not sent|try again|exceeds|more than|remaining/i.test(m))
      return "The refund could not be sent. Nothing was refunded — check the amount and try again.";
    if (/code.*(expired|wrong|incorrect|invalid)|invalid.*code/i.test(m)) return "That code is not right, or it expired. Send a new code and try again.";
    if (/failed to fetch|network|abort|load failed/i.test(m)) return "No connection to the restaurant system. Check the internet and try again — nothing was sent.";
    if (/phone/i.test(m) && m.length<160 && !/https?:|rpc|sql/i.test(m)) return "Check the phone number and try again.";
    /* Short, known plain server sentences may pass; anything else —
       URLs, RPC/SQL/table names, browser errors, stack text — never
       reaches the owner raw. */
    const knownPlain = /^(Log in or create|That invite|Refunds need|Cancelling|those settings need|Your role cannot|Only the owner|Sign in first|Restaurant not loaded|Manager sign-in|Restaurant sign-in|Tracking link|Order not found|WhatsApp verification is not connected|Card payment isn't connected|That photo could not|Photo upload failed|Type |Pick |Turn on|Create the |Use a password|Enter |Check |Add at least|Each line|Staff, Manager|PINs did not|The refund could not|That email|That PIN|That login|That code|That password|An account|Confirm your|Google sign-in|Email or password|No connection|Your account is signed|Your sign-in expired|Something in the order|The restaurant is|The order is under|That address is outside|Too many)/;
    if (m && m.length <= 200 && knownPlain.test(m) &&
        !/https?:|\/rpc\/|\/functions\/|sql|postgres|supabase|table |column |undefined|not a function|InvalidState|fakepath|stack|at Object|PGRST|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/i.test(m))
      return m;
    return "Something went wrong. Nothing was sent — try again.";
  }

  function blank() {
    return {
      version: 2,
      restaurantId: CONFIG.restaurantApp ? null : CONFIG.slug,
      restaurantUuid: null,
      shelf: null,
      config: { pausedUntil: 0, prepMinutes: 25, autoSend: true, pickupTipEnabled: false,
                deliveryEnabled: true, pickupEnabled: true, minimumCents: 0,
                whatsapp: { verificationEnabled: false, updatesEnabled: false,
                            displayPhoneNumber: null, senderScope: "platform" } },
      stock: {},          // client_key -> bool (false = out of stock)
      orders: [],         // full order records, newest last
      seq: 240,
      aliases: {},        // temp local id -> real QFC id (remote place)
      tokens: {},         // QFC id -> tracking token (this device only)
      uuids: {},          // QFC id -> orders.id uuid (member RPCs)
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const d = JSON.parse(raw);
      const b = blank();
      return { ...b, ...d, shelf: d.shelf || null, config: { ...b.config, ...(d.config || {}) },
               stock: d.stock || {}, orders: Array.isArray(d.orders) ? d.orders : [],
               aliases: d.aliases || {}, tokens: d.tokens || {}, uuids: d.uuids || {} };
    } catch (e) { return blank(); }
  }
  /* Stable serialisation (sorted keys) so a poll that returns the
     same shelf/orders compares equal even if key order differs. */
  function stableStringify(v) {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
    return "{" + Object.keys(v).sort().map((k) =>
      JSON.stringify(k) + ":" + stableStringify(v[k])).join(",") + "}";
  }
  function clearRestaurantIdentity(state) {
    const b = blank();
    state.restaurantId = null; state.restaurantUuid = null; state.shelf = null;
    state.config = b.config; state.stock = {}; state.orders = [];
    state.aliases = {}; state.tokens = {}; state.uuids = {};
    return state;
  }
  function notifyListeners() {
    const s = load();
    listeners.forEach((fn) => { try { fn(s); } catch (e) {} });
  }
  /* Save + notify ONLY when something actually changed (Noor,
     Dec 18: the page glitched/reloaded every few seconds). The 5s
     poll used to save + broadcast + notify unconditionally, so both
     apps rebuilt their whole DOM — new image nodes included — on
     every poll even when the server data was identical. An
     unchanged save is now a no-op: no localStorage write, no
     BroadcastChannel message, no listener call, no re-render.
     `force` is for in-memory-only changes (sign-in membership,
     error cleared) that listeners still need to hear about. */
  function save(state, quiet, force) {
    if (!force && stableStringify(state) === stableStringify(load())) return false;
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    if (channel) { try { channel.postMessage({ type: "change" }); } catch (e) {} }
    if (!quiet) notifyListeners();
    return true;
  }
  function mutate(fn) { const s = load(); const out = fn(s); save(s); return out; }
  function nowIso() { return new Date().toISOString(); }
  function resolveId(s, id) { return s.aliases[id] || id; }
  function findOrder(s, id) {
    const rid = resolveId(s, id);
    return s.orders.find((o) => o.id === rid) || null;
  }
  function event(order, status, note, by) {
    order.events = order.events || [];
    order.events.push({ status, note: note || "", at: nowIso(), by: by || "system" });
    order.updatedAt = nowIso();
  }
  function clone(o) { return o ? JSON.parse(JSON.stringify(o)) : null; }

  /* ---------- Supabase transport ---------- */
  function getSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); }
    catch (e) { return null; }
  }
  function setSession(sess) {
    try {
      if (sess) localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
      else { localStorage.removeItem(SESSION_KEY); older = []; }
    } catch (e) {}
  }
  async function authHeader() {
    let sess = getSession();
    if (sess && sess.refresh_token && sess.expires_at * 1000 < Date.now() + 60000) {
      try {
        const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/token?grant_type=refresh_token", {
          method: "POST",
          headers: { apikey: CONFIG.anonKey, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: sess.refresh_token }),
        });
        if (res.ok) { sess = await res.json(); setSession(sess); }
        /* Only a real refusal signs this device out. A busy or broken server is not one: keep the sign-in and try again.
           Another tab may have renewed it first, and then the stored sign-in is already a newer one. */
        else if ([400, 401, 403].includes(res.status)) {
          const now = getSession();
          if (now && now.refresh_token !== sess.refresh_token) sess = now; else { setSession(null); sess = null; }
        } else if (sess.expires_at * 1000 < Date.now()) { const err = new Error("Server error " + res.status); err.status = res.status; throw err; }
      } catch (e) { if (e && e.status) throw e; /* no internet: keep the old token, the request below says so */ }
    }
    if (sess && sess.expires_at && sess.expires_at * 1000 < Date.now() && !sess.refresh_token) {
      setSession(null); sess = null;
    }
    return "Bearer " + ((sess && sess.access_token) || CONFIG.anonKey);
  }
  /* One account can have more than one restaurant. Each device remembers its own, and says so with every call. */
  const PLACE = "counterdoor-place";
  let places = [];
  function forPlace() { return CONFIG.restaurantApp && membership && membership.restaurantId ? { "x-plateby-restaurant": membership.restaurantId } : {}; }
  function mine() { return CONFIG.restaurantApp && membership && membership.restaurantId ? "&restaurant_id=eq." + encodeURIComponent(membership.restaurantId) : ""; }
  async function request(path, options) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), options.wait || 10000) : null;
    try {
      const res = await fetch(CONFIG.supabaseUrl + path, {
        ...options,
        signal: ctrl ? ctrl.signal : undefined,
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(),
                   "Content-Type": "application/json", ...(path.startsWith("/rest/") ? forPlace() : {}), ...(options.headers || {}) },
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) {}
      if (!res.ok) {
        const msg = (data && (data.message || data.hint || data.error)) ||
                    ("Server error " + res.status);
        const err = new Error(msg); err.status = res.status; throw err;
      }
      return data;
    } finally { if (timer) clearTimeout(timer); }
  }
  function rpc(name, args) {
    return request("/rest/v1/rpc/" + name, { method: "POST", body: JSON.stringify(args || {}) });
  }
  /* Track async sync so failures are visible and tests can await settle. */
  function track(promise, orderId) {
    const guarded = Promise.resolve(promise).then(
      (v) => {
        lastSyncAt = Date.now();
        /* Error cleared is a visible change (banner goes away) even
           when the data itself did not change — notify once. */
        if (lastError) { lastError = ""; notifyListeners(); }
        return v;
      },
      (e) => {
        const prevError = lastError;
        lastError = plainError(e && e.message || e);
        if (orderId) mutate((s) => {
          const o = findOrder(s, orderId);
          if (o) { o.syncError = lastError; o.synced = false; }
        });
        /* Same error as last poll: banner already shows it. Do not
           re-notify (that rebuilt the whole page every poll while
           offline). Only a NEW error notifies. */
        else if (lastError !== prevError) notifyListeners();
        throw e;
      });
    if (orderId) pending.set(orderId, guarded);
    inflight = inflight.then(() => guarded).catch(() => {});
    return guarded;
  }

  /* ---------- remote order mapping ---------- */
  /* Refund state for the order screens: pending = recorded, not yet
     sent to the card (Retry refund re-calls execute_pending);
     failed = could not be sent; succeeded/recorded = done. Failed
     records never count toward the refunded total. */
  function refundSummary(r) {
    const list = (r.refunds || []).map((x) => ({
      id: x.id || null, amountCents: x.amount_cents || 0,
      reason: x.reason || "", kind: x.kind || "",
      status: x.status || "recorded", by: x.issued_by_name || x.by || "",
      at: x.created_at || r.updated_at }));
    const amountCents = typeof r.refund_cents === "number" ? r.refund_cents
      : list.filter((x) => x.status !== "failed")
          .reduce((sum, x) => sum + x.amountCents, 0);
    if (!list.length && !(amountCents > 0)) return null;
    const status = list.some((x) => x.status === "pending") ? "pending"
      : list.some((x) => x.status === "failed") ? "failed"
      : list.some((x) => x.status === "succeeded") ? "succeeded" : "recorded";
    const last = list[list.length - 1] || {};
    return { amountCents, status, refunds: list,
             reason: last.reason || "", by: last.by || "",
             at: last.at || r.updated_at };
  }
  function mapRemoteOrder(r) {
    let status = r.status;
    if (status === "picked_up" || status === "delivering") status = "delivery";
    else if (status === "handed_over") status = "delivered";
    else if (status === "no_show") status = "noshow";
    else if (status === "new" && r.scheduled_for &&
             new Date(r.scheduled_for).getTime() > Date.now()) status = "scheduled";
    return {
      id: r.id, uuid: r.uuid, restaurantId: r.restaurant_slug || CONFIG.slug,
      source: r.source, fulfilment: r.fulfilment, status,
      customer: r.customer, phone: r.phone, address: r.address || "",
      notes: r.notes || "", allergy: r.allergy || "", kitchenNote: r.kitchen_note || "",
      items: (r.items || []).map((i) => ({
        lineId: i.id || "", itemId: i.client_key || "", name: i.name, qty: i.qty,
        priceCents: i.price_cents, opt: i.opt || "" })),
      foodCents: r.food_cents, discountCents: r.discount_cents,
      feeCents: r.fee_cents, tipCents: r.tip_cents, taxCents: r.tax_cents,
      totalCents: r.total_cents,
      payment: { mode: "card", status: status === "awaiting_payment" ? "awaiting_payment" : "paid" },
      scheduledFor: r.scheduled_for || null,
      acceptedAt: r.accepted_at || null, acceptBy: r.accept_by || null, arrivesAt: r.arrives_at || null, promisedReadyAt: r.promised_ready_at || null,
      prepMinutes: r.prep_minutes || null, substituteRequest: r.substitute_request || null,
      /* A changed order: totalCents stays what was first paid; now is what the order comes to today. */
      change: (r.order_change || {}).req || null, now: (r.order_change || {}).now || null,
      changeLog: (r.order_change || {}).log || [], extraCents: (r.order_change || {}).extra || 0,
      extraFoodCents: (r.order_change || {}).extra_food || 0, forwarded: false, driver: "",
      messages: (r.messages || []).map((m) => ({ from: m.from, text: m.text, at: m.at })),
      events: r.events || [],
      refund: refundSummary(r),
      rating: r.rating || null, ratingComment: r.rating_comment || "",
      placedAt: r.placed_at, updatedAt: r.updated_at, synced: true,
    };
  }
  function mergeRemoteOrders(s, remoteOrders) {
    for (const ro of remoteOrders) {
      if (ro.uuid) s.uuids[ro.id] = ro.uuid;
      const idx = s.orders.findIndex((o) => o.id === ro.id);
      if (idx >= 0) {
        // keep local-only fields the server does not carry yet
        ro.forwarded = s.orders[idx].forwarded; ro.driver = s.orders[idx].driver;
        s.orders[idx] = ro;
      } else s.orders.push(ro);
    }
    s.orders.sort((a, b) => String(a.placedAt).localeCompare(String(b.placedAt)));
  }

  async function refresh() {
    const before = stableStringify(load());
    const hadMembership = !!membership;
    const prevOrdersError = ordersError;
    /* Membership FIRST (Noor, Dec 18 login bug): on session restore
       the orders query ran before fetchMembership(), so a
       permission-denied orders read threw and membership/PIN setup
       never loaded — role showed "—" for the verified owner. */
    if (getSession() && !membership) {
      try { await fetchMembership(); } catch (e) {
        if (CONFIG.restaurantApp) throw e;
      }
    }
    if (CONFIG.restaurantApp && (!getSession() || !membership || !membership.role)) {
      const cleared = clearRestaurantIdentity(load());
      lastSyncAt = 0; ordersError = "";
      if (stableStringify(cleared) !== before || hadMembership || membership) save(cleared, false, true);
      return load();
    }
    if (CONFIG.restaurantApp && membership) {
      const cached = load();
      if (cached.restaurantUuid && membership.restaurantId &&
          cached.restaurantUuid !== membership.restaurantId) {
        save(clearRestaurantIdentity(cached), false, true);
      }
    }
    const slug = (membership && membership.slug) || CONFIG.slug;
    let shelf;
    if (getSession() && membership && membership.role) {
      if (CONFIG.restaurantApp) shelf = await rpc("member_get_shelf", { p_slug: slug });
      else {
        try { shelf = await rpc("member_get_shelf", { p_slug: slug }); }
        catch (e) { shelf = await rpc("get_public_shelf", { p_slug: slug }); }
      }
    } else {
      shelf = await rpc("get_public_shelf", { p_slug: slug });
    }
    let remoteOrders = [], allOrders = false;
    if (ordersEnabled && getSession() && (!CONFIG.restaurantApp || (membership && membership.role))) {
      /* Orders-read failure is isolated: membership, PIN setup and
         the shelf still load; the owner sees plain words, never the
         raw database error. */
      try {
        const rows = await request(
          "/rest/v1/orders?select=*" + mine() + "&order=placed_at.desc&limit=100", { method: "GET" });
        ordersCapped = !!(rows && rows.length >= 100);
        ordersFrom = ordersCapped ? new Date(rows[rows.length - 1].placed_at).getTime() : 0;
        /* An order that is still open never drops off the board, however many came after it (one for next week, on a busy day). */
        if (ordersCapped) {
          const have = new Set(rows.map((r) => r.id));
          const open = await request("/rest/v1/orders?select=*" + mine() + "&status=in.(new,preparing,ready,picked_up,delivering)&placed_at=lte." +
            encodeURIComponent(rows[rows.length - 1].placed_at) + "&order=placed_at.desc&limit=100", { method: "GET" });
          for (const r of open || []) if (!have.has(r.id)) rows.push(r);
        }
        remoteOrders = await memberOrders(rows);
        allOrders = true;
        ordersError = "";
      } catch (e) {
        ordersError = plainError(e && e.message || e);
      }
    } else {
      const s0 = load();
      const ids = Object.keys(s0.tokens).slice(-5);
      for (const id of ids) {
        try { remoteOrders.push(mapRemoteOrder(
          await rpc("get_order_by_token", { p_token: s0.tokens[id] }))); }
        catch (e) { /* expired/unknown token: keep local copy */ }
      }
    }
    const s = load();
    s.restaurantId = shelf.restaurant.slug || slug;
    s.restaurantUuid = shelf.restaurant.id;
    s.shelf = shelf;
    const c = shelf.config;
    s.config = { ...s.config,
      pausedUntil: c.paused_until ? new Date(c.paused_until).getTime() : 0,
      prepMinutes: c.prep_default_min, autoSend: c.auto_send,
      pickupTipEnabled: c.pickup_tip_enabled,
      deliveryEnabled: c.delivery_enabled, pickupEnabled: c.pickup_enabled,
      minimumCents: c.minimum_order_cents,
      feeBaseCents: c.fee_base_cents, feeBaseKm: Number(c.fee_base_km),
      feePerKmCents: c.fee_per_km_cents, taxRateBp: c.tax_rate_bp,
      hours: c.hours || {}, holidayOverrides: c.holiday_overrides || [],
      deliveryZone: c.delivery_zone || null, shelf: c.shelf || {},
      logoUrl: c.logo_url || null, colourTheme: c.colour_theme || {},
      font: c.font || null, scheduledCutoffHours: c.scheduled_cutoff_hours,
      whatsapp: {
        verificationEnabled: !!(shelf.whatsapp && shelf.whatsapp.verification_enabled),
        updatesEnabled: !!(shelf.whatsapp && shelf.whatsapp.updates_enabled),
        displayPhoneNumber: shelf.whatsapp ? shelf.whatsapp.display_phone_number : null,
        senderScope: shelf.whatsapp && shelf.whatsapp.sender_scope === 'restaurant' ? 'restaurant' : 'platform',
      } };
    for (const item of shelf.items) {
      if (item.client_key) s.stock[item.client_key] = !!item.in_stock;
    }
    mergeRemoteOrders(s, remoteOrders);
    /* The device keeps what the server just sent, not every order it ever saw. */
    if (allOrders && ordersCapped) { const keep = new Set(remoteOrders.map((o) => o.id)); s.orders = s.orders.filter((o) => !o.synced || keep.has(o.id)); }
    lastSyncAt = Date.now();
    /* Identical shelf/orders/config: keep the exact DOM on screen.
       No save, no broadcast, no listener call — images, scroll,
       cart and filter state are untouched (Noor, Dec 18 glitch).
       lastError is left for track() to clear + notify once.
       Membership arriving or the orders error changing still
       notifies once so the lock screen shows role + PIN setup. */
    if (stableStringify(s) === before) {
      if ((!hadMembership && membership) || ordersError !== prevOrdersError)
        notifyListeners();
      return load();
    }
    save(s);
    return load();
  }
  async function memberOrders(rows) {
    if (!rows || !rows.length) return [];
    /* The server answers with at most 1,000 rows at a time: ask for the next page while a page is full, and 100 orders at a time. */
    const allOf = async (table, sort) => {
      const out = [];
      for (let i = 0; i < rows.length; i += 100) {
        const ids = rows.slice(i, i + 100).map((r) => r.id).join(",");
        for (let from = 0; ; from += 1000) {
          const page = await request("/rest/v1/" + table + "?select=*&order_id=in.(" + ids + ")&order=" + sort + (from ? "&offset=" + from : ""), { method: "GET" });
          out.push(...(page || []));
          if (!page || page.length < 1000) break;
        }
      }
      return out;
    };
    const [items, messages, refunds] = await Promise.all([allOf("order_items", "id"), allOf("messages", "created_at,id"), allOf("refunds", "created_at,id")]);
    const menuKeys = {};
    try {
      const shelfItems = await request(
        "/rest/v1/menu_items?select=id,client_key" + mine(), { method: "GET" });
      for (const m of shelfItems) menuKeys[m.id] = m.client_key;
    } catch (e) {}
    return rows.map((r) => mapRemoteOrder({
      id: r.order_number, uuid: r.id, restaurant_slug: (membership && membership.slug) || CONFIG.slug,
      source: r.source, fulfilment: r.fulfilment, status: r.status,
      customer: r.customer_name, phone: r.customer_phone,
      address: (r.delivery_address || {}).text || "",
      notes: (r.delivery_address || {}).notes || "",
      allergy: r.allergy_note || "", kitchen_note: r.kitchen_note || "", scheduled_for: r.scheduled_for,
      prep_minutes: r.prep_minutes, accepted_at: r.accepted_at,
      promised_ready_at: r.promised_ready_at, substitute_request: r.substitute_request, order_change: r.order_change, food_cents: r.food_cents,
      discount_cents: r.discount_cents, fee_cents: r.delivery_fee_cents,
      tip_cents: r.tip_cents, tax_cents: r.tax_cents, total_cents: r.total_cents,
      rating: r.rating, rating_comment: r.rating_comment,
      placed_at: r.placed_at, updated_at: r.updated_at,
      items: items.filter((i) => i.order_id === r.id).map((i) => ({
        id: i.id,
        client_key: menuKeys[i.item_id] || "", name: i.name_snapshot,
        qty: i.qty, price_cents: i.price_cents,
        opt: (i.options || {}).detail || "" })),
      messages: messages.filter((m) => m.order_id === r.id)
        .map((m) => ({ from: m.sender, text: m.body, at: m.created_at })),
      events: [],
      refund_cents: refunds.filter((x) => x.order_id === r.id && x.status !== "failed")
        .reduce((sum, x) => sum + x.amount_cents, 0),
      refunds: refunds.filter((x) => x.order_id === r.id),
    }));
  }

  function remotePlace(localOrder, input) {
    const fee = localOrder.feeCents;
    const distanceKm = input.distanceKm != null ? input.distanceKm
      : localOrder.fulfilment === "delivery"
        ? 3 + Math.max(0, (fee - 500) / 100)  // derive from fee formula seam
        : null;
    return rpc("place_order", { p: {
      slug: (membership && membership.slug) || CONFIG.slug, source: localOrder.source,
      status: "awaiting_payment", // every order waits for confirmed payment
      fulfilment: localOrder.fulfilment, customer: localOrder.customer,
      phone: localOrder.phone, address: localOrder.address,
      notes: localOrder.notes, allergy: localOrder.allergy,
      scheduled_for: localOrder.scheduledFor, distance_km: distanceKm,
      tip_cents: localOrder.tipCents, discount_cents: 0,
      whatsapp_challenge_id: input.whatsappChallengeId || null,
      whatsapp_poll_token: input.whatsappPollToken || null,
      whatsapp_consent: input.whatsappConsent === true,
      idempotency_key: localOrder.idem,
      items: localOrder.items.map((i) => ({ client_key: i.itemId, qty: i.qty, opt: i.opt })),
    }}).then((res) => {
      const ro = mapRemoteOrder(res.order);
      mutate((s) => {
        s.aliases[localOrder.id] = ro.id;
        if (res.tracking_token) s.tokens[ro.id] = res.tracking_token;
        s.orders = s.orders.filter((o) => o.id !== localOrder.id);
        mergeRemoteOrders(s, [ro]);
      });
      return ro;
    });
  }
  /* Edge Functions (WhatsApp verify/updates + create-payment-intent).
     A 503 plain not-connected message is surfaced to the caller exactly
     as written — never swallowed or faked. */
  function edge(name, body) {
    return request("/functions/v1/" + name,
      { method: "POST", body: JSON.stringify(body || {}) });
  }
  function orderRef(id) {
    const s = load(); const rid = resolveId(s, id);
    return { rid, uuid: s.uuids[rid] || null, token: s.tokens[rid] || null };
  }

  /* Execute refunds already recorded pending for an order (reject /
     cancel system refunds) via member-refund execute_pending.
     Idempotent server-side, so this is also the Retry refund path.
     Never creates a refund or sends an amount. */
  const REFUND_NOT_SENT = "The refund is recorded, but it could not be sent to the customer's card yet. Open the order and tap Retry refund in a few minutes, or contact PlateBy support.";
  async function executePendingRefunds(uuid, trackingToken, failMessage) {
    const body = trackingToken
      ? { order_id: uuid, tracking_token: trackingToken, execute_pending: true }
      : { order_id: uuid, execute_pending: true };
    let out;
    try { out = await edge("member-refund", body); }
    catch (e) { throw new Error(failMessage || REFUND_NOT_SENT); }
    if (!out || typeof out.executed !== "number" || typeof out.failed !== "number")
      throw new Error(failMessage || REFUND_NOT_SENT);
    return out;
  }

  async function fetchMembership() {
    const sess = getSession();
    if (!sess) { membership = null; return null; }
    /* A link or Google sign-in whose user lookup was cut off: look it up again, or the app would wait forever. */
    if (!sess.user) { const user = await request("/auth/v1/user", { method: "GET" }); const now = getSession();
      if (!now || now.access_token !== sess.access_token) return membership;
      now.user = user; setSession(now); sess.user = user; }
    const rows = await request(
      "/rest/v1/restaurant_members?select=role,restaurant_id,created_at,restaurants(slug,name)&user_id=eq." +
      encodeURIComponent(sess.user.id), { method: "GET" });
    /* This device's own restaurant, or the first one, in the order the server uses. */
    let pick = ""; try { pick = localStorage.getItem(PLACE) || ""; } catch (e) {}
    const list = (rows || []).slice().sort((a, b) => (ROLE_RANK[b.role] || 0) - (ROLE_RANK[a.role] || 0) || String(a.created_at || "").localeCompare(String(b.created_at || "")));
    places = list.map((r) => ({ id: r.restaurant_id, role: r.role, name: (r.restaurants && r.restaurants.name) || "Restaurant" }));
    const row = list.find((r) => r.restaurant_id === pick) || list[0];
    membership = row ? { role: row.role, restaurantId: row.restaurant_id,
                         slug: (row.restaurants && row.restaurants.slug) || null,
                         restaurantName: (row.restaurants && row.restaurants.name) || null,
                         email: sess.user.email || "" }
                     : { role: null, restaurantId: null, slug: null,
                         restaurantName: null, email: sess.user.email || "" };
    return membership;
  }

  const Engine = {
    KEY,
    config: CONFIG,
    mode: "remote",
    plainError,
    /* Highest PIN tab this device may open: the membership role caps
       it; no session means sign in first. */
    maxRole() {
      if (!getSession()) return null;
      return (membership && membership.role) || null;
    },
    roleAllowed(role) {
      const max = Engine.maxRole();
      return !!max && (ROLE_RANK[role] || 99) <= (ROLE_RANK[max] || 0);
    },
    membership() { return membership; },
    setOrdersEnabled(enabled) {
      const next = !!enabled;
      if (ordersEnabled === next) return;
      ordersEnabled = next;
      if (!ordersEnabled) ordersError = "";
      if (ordersEnabled) track(refresh()).catch(() => {});
    },
    /* Await the remote write for one order (place/transition/message).
       Resolves when the server accepted it; rejects with plain words. */
    whenSynced(orderId) {
      const p = pending.get(orderId);
      if (!p) return Promise.resolve(true);
      return p.then(() => true, (e) => { throw new Error(plainError(e && e.message || e)); });
    },
    whenSettled() { return inflight.then(() => {
      if (lastError) throw new Error(lastError); return true; }); },
    status() {
      const sess = getSession();
      const shownError = lastError || ordersError;
      return { mode: Engine.mode, lastError: shownError, ordersError, ordersCapped, ordersFrom, lastSyncAt,
               signedIn: !!sess,
               email: (membership && membership.email) ||
                      (sess && sess.user && sess.user.email) || "",
               memberRole: membership && membership.role || null,
               memberChecked: !!membership, // true once the server has answered, also when this account has no restaurant yet
               label: shownError ? "Connection problem"
                 : sess ? "Connected — signed in" : CONFIG.restaurantApp ? "Signed out" : "Connected" };
    },
    load,
    subscribe(fn) {
      listeners.add(fn);
      const onStorage = (e) => { if (e.key === KEY) fn(load()); };
      global.addEventListener("storage", onStorage);
      const onMsg = () => fn(load());
      if (channel) channel.addEventListener("message", onMsg);
      return () => { listeners.delete(fn); global.removeEventListener("storage", onStorage);
                     if (channel) channel.removeEventListener("message", onMsg); };
    },
    /* Restaurant member sign-in (Supabase Auth). PIN screen stays the UI
       gate; this session is what authorizes member RPCs server-side. */
    async signIn(email, password) {
      const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(plainError(
        (data && (data.error_description || data.msg || data.message)) || "Sign-in failed"));
      mutate((st) => clearRestaurantIdentity(st)); // purge prior account cache first
      setSession(data); // session token only — password is never stored
      membership = null;
      await fetchMembership();
      /* No membership yet is NOT an error (Noor, Dec 18 self-serve):
         the account stays signed in so the owner can redeem their
         one-time invite. Until the server binds them, they have no
         restaurant access at all — PIN tabs stay locked. */
      await refresh();
      save(load(), false, true); // membership changed in memory: notify
      return { user: data.user, memberRole: membership && membership.role || null };
    },
    async pinLock() {
      /* Server PIN session delete (parallel backend). Degrade plainly
         if the RPC is not deployed yet — local lock still happens. */
      try { await rpc("member_pin_lock", {}); } catch (e) {}
      return true;
    },
    async pinTouch() {
      try { await rpc("member_pin_touch", {}); } catch (e) {}
      return true;
    },
    clearOrderCache() { mutate((s) => { s.orders = []; s.tokens = {}; s.uuids = {}; }); },
    signOut() {
      const hadSession = !!getSession();
      if (hadSession) { try { rpc("member_pin_lock", {}).catch(() => {}); } catch (e) {} }
      setSession(null); membership = null; lastError = ""; ordersError = ""; lastSyncAt = 0; ordersEnabled = !CONFIG.restaurantApp;
      /* S8: explicit sign-out clears every PlateBy key on this
         origin, including legacy shared session/cache keys. */
      try {
        const kill = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k.startsWith("counterdoor-") || k.startsWith("cd-v2-"))) kill.push(k);
        }
        kill.forEach((k) => localStorage.removeItem(k));
      } catch (e) {}
      mutate((s) => clearRestaurantIdentity(s));
    },
    /* ---- self-serve owner account (Noor, Dec 18) ----
       Owners create/log into their OWN account here. Signing up alone
       grants nothing: owner access comes only from redeeming a
       one-time invite server-side (redeemInvite). Passwords are sent
       to Supabase Auth only and never stored on this device. */
    async signUp(email, password, redirectTo) {
      const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/signup" +
        (redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : ""), {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(plainError(
        (data && (data.error_description || data.msg || data.message)) || "Could not create the account"));
      if (data && data.access_token) {
        mutate((st) => clearRestaurantIdentity(st));
        setSession(data); membership = null;
        await fetchMembership(); await refresh();
        save(load(), false, true);
        return { needsConfirm: false, memberRole: membership && membership.role || null };
      }
      /* Email confirmation required: no session until the link is opened. */
      return { needsConfirm: true, memberRole: null };
    },
    /* A fresh sign-in with the password, used only for this one change: the server looks at when the password was typed. */
    async resetOwnerPin(password, pin) {
      const email = this.status().email, head = { apikey: CONFIG.anonKey, "Content-Type": "application/json" };
      const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/token?grant_type=password", { method: "POST", headers: head, body: JSON.stringify({ email, password }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.access_token) throw new Error(res.status === 400 ? "That password is not right." : (data && (data.msg || data.error_description || data.message)) || "Server error " + res.status);
      const out = await fetch(CONFIG.supabaseUrl + "/rest/v1/rpc/member_reset_owner_pin", { method: "POST", headers: { ...head, ...forPlace(), Authorization: "Bearer " + data.access_token }, body: JSON.stringify({ p_pin: pin }) });
      if (!out.ok) { const e = await out.json().catch(() => null); throw new Error((e && e.message) || "Server error " + out.status); }
      setSession(data);
      return true;
    },
    async resetPassword(email, redirectTo) {
      const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/recover" +
        (redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : ""), {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(plainError(
          (data && (data.error_description || data.msg || data.message)) || "Could not send the reset email"));
      }
      return true;
    },
    async resendConfirm(email, redirectTo) {
      const res = await fetch(CONFIG.supabaseUrl + "/auth/v1/resend" +
        (redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : ""), {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ type: "signup", email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(plainError(
          (data && (data.error_description || data.msg || data.message)) || "Could not resend the confirmation email"));
      }
      return true;
    },
    /* After opening a reset/confirmation/Google link, Supabase returns
       tokens in the URL hash. Adopt them as the session, clean the
       URL, and report the link type ("recovery" needs a new password). */
    async handleAuthCallback() {
      try {
        const hash = (global.location && global.location.hash || "").replace(/^#/, "");
        if (!hash || !/access_token=|error/.test(hash)) return null;
        const q = new URLSearchParams(hash);
        const errDesc = q.get("error_description") || q.get("error");
        if (global.history && global.history.replaceState)
          global.history.replaceState(null, "", global.location.pathname + global.location.search);
        if (errDesc) throw new Error(plainError(decodeURIComponent(errDesc.replace(/\+/g, " "))));
        const access = q.get("access_token"), refreshTok = q.get("refresh_token");
        if (!access) return null;
        mutate((st) => clearRestaurantIdentity(st));
        setSession({ access_token: access, refresh_token: refreshTok,
          expires_at: Math.floor(Date.now() / 1000) + (parseInt(q.get("expires_in") || "3600", 10) || 3600),
          user: null });
        const user = await request("/auth/v1/user", { method: "GET" });
        const sess = getSession(); sess.user = user; setSession(sess);
        membership = null;
        await fetchMembership(); await refresh();
        save(load(), false, true);
        return { type: q.get("type") || "signin",
                 memberRole: membership && membership.role || null };
      } catch (e) {
        if (e && /expired|already used|Google sign-in|Confirm your email/i.test(e.message || ""))
          return { type: "error", message: plainError(e.message) };
        return null;
      }
    },
    async updatePassword(newPassword) {
      const out = await request("/auth/v1/user",
        { method: "PUT", body: JSON.stringify({ password: newPassword }) });
      return out;
    },
    /* Continue with Google. Probe first: if the provider is not
       enabled in Supabase, say so in plain words instead of sending
       the owner to a raw error page. */
    async googleSignIn(redirectTo) {
      const url = CONFIG.supabaseUrl + "/auth/v1/authorize?provider=google" +
        (redirectTo ? "&redirect_to=" + encodeURIComponent(redirectTo) : "");
      try {
        const res = await fetch(url, { redirect: "manual" });
        if (res.status === 400) {
          const data = await res.json().catch(() => null);
          throw new Error(plainError((data && (data.msg || data.message)) || "provider is not enabled"));
        }
      } catch (e) {
        if (e && /Google sign-in is not set up/.test(e.message || "")) throw e;
        /* Network/CORS oddity: fall through to the real redirect. */
      }
      global.location.href = url;
      return true;
    },
    /* Redeem the one-time owner invite. The server checks the code
       (hashed at rest, expiry, single use, optional invited email)
       and binds this account as owner. No client-side role setting. */
    /* Create your OWN new empty restaurant (status setup, not live).
       Server-side only; an account that already owns one gets it back
       instead of a duplicate. Never attaches to an existing place. */
    async createOwnRestaurant(name, phone) {
      const out = await rpc("create_own_restaurant",
        { p_name: String(name || "").trim(), p_phone: phone || null });
      membership = null;
      await fetchMembership(); await refresh();
      save(load(), false, true);
      return { result: out, memberRole: membership && membership.role || null };
    },
    places() { return places.slice(); },
    /* The page opens again on the other restaurant: nothing of this one may stay on the screen. */
    choosePlace(id) { try { localStorage.setItem(PLACE, id); } catch (e) {} save(clearRestaurantIdentity(load()), true, true); older = []; },
    async copyMenu(from) { const out = await rpc("member_copy_menu", { p_from: from }); await refresh(); return out; },
    /* Closing takes the page offline at once. Everything is removed after 14 days; keepRestaurant() stops it before then. */
    async closeRestaurant(account, name) { const out = await rpc("member_close", { p_account: !!account, p_name: name }); await refresh(); return out; },
    closing() { return rpc("member_closing", {}); },
    async keepRestaurant() { const out = await rpc("member_keep", {}); await refresh(); return out; },
    addRestaurant(name) { return rpc("member_add_restaurant", { p_name: String(name || "").trim() }); },
    async redeemInvite(code) {
      const out = await rpc("redeem_owner_invite", { p_code: String(code || "").trim() });
      membership = null;
      await fetchMembership(); await refresh();
      save(load(), false, true);
      return { result: out, memberRole: membership && membership.role || null };
    },
    syncNow() { return track(refresh()); },
    _flush() { return inflight; },
    getConfig() { return load().config; },
    getShelf() {
      const sh = load().shelf || null;
      /* Isolation (Noor Dec 18): restaurant app never shows a shelf
         until membership confirms it is THIS account's restaurant. */
      if (CONFIG.restaurantApp) {
        if (!membership || !membership.role || !sh || !sh.restaurant) return null;
        if (membership.restaurantId && sh.restaurant.id !== membership.restaurantId) return null;
      }
      return sh;
    },
    async uploadImage(blob, kind) {
      const rid = load().restaurantUuid || (membership && membership.restaurantId);
      if (!rid) throw new Error("Restaurant not loaded yet — try again in a moment.");
      /* A dish photo also gets a small copy for lists, 320 pixels wide. Its name says so: "duo-". If the small one fails, only the big one is used. */
      let small = null;
      if (kind === "item" && blob.type === "image/jpeg" && typeof createImageBitmap === "function") try {
        const pic = await createImageBitmap(blob), w = Math.min(320, pic.width), cv = document.createElement("canvas"); cv.width = w; cv.height = Math.round(pic.height * w / pic.width);
        cv.getContext("2d").drawImage(pic, 0, 0, cv.width, cv.height); small = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.8));
      } catch (e) { small = null; }
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const put = async (name, data) => { const res = await fetch(CONFIG.supabaseUrl + "/storage/v1/object/counterdoor-images/" + name, {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(),
                   "Content-Type": data.type || "image/jpeg", "x-upsert": "true", "cache-control": "max-age=31536000" },
        body: data });
        if (res.ok) return;
        let msg = "Photo upload failed. Check the connection and try again.";
        try { const d = await res.json(); if (d && d.message) msg = plainError(d.message); } catch (e) {}
        throw new Error(msg); };
      const mark = Date.now() + "-" + Math.random().toString(36).slice(2, 7), at = (k) => rid + "/" + k + "-" + mark;
      if (small) try { await put(at("duo") + "-320.jpg", small); } catch (e) { small = null; }
      const name = at(small ? "duo" : kind || "item") + "." + ext;
      await put(name, blob);
      return CONFIG.supabaseUrl + "/storage/v1/object/public/counterdoor-images/" + name;
    },
    pushSave(p) { return rpc("member_push_save", { p }); },
    authNow() { return (getSession() || {}).access_token || null; },
    /* Signing out clears the session at once, so this call carries the sign-in it had. */
    async pushRemove(endpoint, token) {
      const r = await fetch(CONFIG.supabaseUrl + "/rest/v1/rpc/member_push_remove", { method: "POST", keepalive: true, body: JSON.stringify({ p_endpoint: endpoint }),
        headers: { apikey: CONFIG.anonKey, Authorization: token ? "Bearer " + token : await authHeader(), "Content-Type": "application/json" } });
      if (!r.ok) throw new Error("not removed"); },
    async pushKey() { const r = await request("/functions/v1/order-alert", { method: "POST", body: JSON.stringify({ action: "key" }) }); return r.key; },
    async pushTest(endpoint) { const r = await request("/functions/v1/order-alert", { method: "POST", body: JSON.stringify({ action: "test", endpoint }) }); if (!r || !r.ok) throw new Error("not sent"); },
    async preview() { return (await rpc("member_preview", {})).token; },
    ratings() { return rpc("member_ratings", {}); },
    owed(from) { return rpc("member_delivery_owed", { p_from: from }); },
    disputes() { return rpc("member_disputes", {}); },
    notice() { return rpc("member_notice", {}); },
    sales(from, to) { return rpc("member_sales", { p_from: from, p_to: to }); },
    block(uuid, on) { return rpc("member_block", { p_order: uuid, p_on: on }); },
    async openPage() { const out = await rpc("member_open_page", {}); await refresh(); save(load(), false, true); return out; },
    async setLink(slug) { const out = await rpc("member_set_link", { p_slug: slug }); membership = null; await fetchMembership(); await refresh(); save(load(), false, true); return out; },
    async updateRestaurantContent(patch) {
      const out = await rpc("member_update_restaurant_content", { p_patch: patch || {} });
      await refresh(); return out;
    },
    /* Sign-up helper. Its answers are already plain words, so they are shown as they are. */
    async setupHelper(body) {
      const longOne = ["site", "photo", "match", "webmatch"].includes(body.kind);
      if (longOne) body = { ...body, job: true };
      const res = await fetch(CONFIG.supabaseUrl + "/functions/v1/setup-helper", { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(150000),
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(), "Content-Type": "application/json", ...forPlace() } })
        .catch((e) => { throw new Error(/abort|timeout/i.test(String(e && e.name)) ? "That took too long. Try one page at a time." : "The helper did not answer. Check the internet and try again."); });
      const out = await res.json().catch(() => null);
      if (!res.ok || !out || !out.ok) throw new Error(out && out.error || (res.status === 404 ? "The sign-up helper is not switched on yet. You can type everything in for now." : "The helper could not do that. Try again."));
      if (!out.job) return out.data;
      if (body.kind === "site") try { localStorage.setItem("counterdoor-scan", JSON.stringify({ id: out.job, url: body.url, at: Date.now(), who: (getSession() || {}).user && getSession().user.email })); } catch (e) {}
      return this.helperJob(out.job);
    },
    /* Waits for a scan that runs on the server. A dropped connection, or a phone that slept, only means asking again. */
    async helperJob(id) {
      const until = Date.now() + 20 * 60000; let lost = 0;
      while (Date.now() < until) {
        let r = null;
        try { r = await rpc("member_ai_job", { p_id: id }); lost = 0; } catch (e) { if (e && e.status && e.status < 500) throw new Error("Sign in again to see your scan."); if (++lost > 40) break; }
        if (r && !r.waiting) { try { const s = JSON.parse(localStorage.getItem("counterdoor-scan") || "null"); if (s && s.id === id) localStorage.removeItem("counterdoor-scan"); } catch (e) {}
          if (!r.ok) throw new Error(r.error || "The helper could not do that. Try again."); return r.data; }
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      throw new Error("No connection. Check the internet and try again.");
    },
    /* A photo from the owner's own website, copied so it can be kept with the menu. */
    async findLogos(url) {
      const res = await fetch(CONFIG.supabaseUrl + "/functions/v1/site-logo", { method: "POST", body: JSON.stringify({ url }), signal: AbortSignal.timeout(25000),
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(), "Content-Type": "application/json", ...forPlace() } });
      const d = await res.json().catch(() => null); if (!res.ok || !d || !d.ok) throw new Error("Your website did not answer. Add the logo yourself.");
      return d.logos || [];
    },
    async copyLogo(image, site) {
      const res = await fetch(CONFIG.supabaseUrl + "/functions/v1/site-logo", { method: "POST", body: JSON.stringify({ image, site }), signal: AbortSignal.timeout(20000), headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(), "Content-Type": "application/json" } });
      if (!res.ok) throw new Error("That picture could not be copied. Add your logo yourself.");
      return res.blob();
    },
    async copyPhoto(url, site) {
      const res = await fetch(CONFIG.supabaseUrl + "/functions/v1/setup-helper", { method: "POST", body: JSON.stringify({ kind: "image", url, site }), signal: AbortSignal.timeout(20000),
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(), "Content-Type": "application/json" } });
      if (!res.ok) throw new Error("That photo could not be copied.");
      return res.blob();
    },
    /* later = true: many saves in a row; the caller refreshes once at the end. */
    async upsertMenuGroup(group, later) {
      const out = await rpc("member_upsert_menu_group", { p: group || {} });
      if (!later) await refresh(); return out;
    },
    async upsertMenuItem(item, later) {
      const out = await rpc("member_upsert_menu_item", { p: item || {} });
      if (!later) await refresh(); return out;
    },
    async removeMenuGroup(id) {
      const out = await rpc("member_remove_menu_group", { p_id: id });
      await refresh(); return out;
    },
    /* Takes this person's name, phone, address and messages off all their finished orders here. It cannot be undone. */
    async forgetCustomer(orderId) {
      const o = findOrder(load(), orderId) || older.find((x) => x.id === orderId);
      const id = load().uuids[orderId] || (o && o.uuid);
      const out = await rpc("member_forget_customer", { p_order_id: id });
      older = older.map((x) => o && x.phone === o.phone ? { ...x, customer: "Removed", phone: "", address: "", notes: "", allergy: "", ratingComment: "", messages: [] } : x);
      await refresh(); return out;
    },
    async archiveMenuItem(itemId) {
      const out = await rpc("member_archive_menu_item", { p_item_id: itemId });
      await refresh(); return out;
    },
    setConfig(patch) {
      const prev = { ...load().config };
      const out = mutate((s) => { Object.assign(s.config, patch); return s.config; });
      {
        const s = load();
        if (!s.restaurantUuid) track(refresh());
        const rpcPatch = {};
        if ("pausedUntil" in patch)
          rpcPatch.paused_until = patch.pausedUntil ? new Date(patch.pausedUntil).toISOString() : null;
        if ("autoSend" in patch) rpcPatch.auto_send = !!patch.autoSend;
        if ("prepMinutes" in patch) rpcPatch.prep_default_min = patch.prepMinutes;
        if ("pickupTipEnabled" in patch) rpcPatch.pickup_tip_enabled = !!patch.pickupTipEnabled;
        if ("deliveryEnabled" in patch) rpcPatch.delivery_enabled = !!patch.deliveryEnabled;
        if ("pickupEnabled" in patch) rpcPatch.pickup_enabled = !!patch.pickupEnabled;
        if ("minimumCents" in patch) rpcPatch.minimum_order_cents = patch.minimumCents;
        if ("feeBaseCents" in patch) rpcPatch.fee_base_cents = patch.feeBaseCents;
        if ("feeBaseKm" in patch) rpcPatch.fee_base_km = patch.feeBaseKm;
        if ("feePerKmCents" in patch) rpcPatch.fee_per_km_cents = patch.feePerKmCents;
        if ("taxRateBp" in patch) rpcPatch.tax_rate_bp = patch.taxRateBp;
        track((async () => {
          const st = load();
          if (!st.restaurantUuid) await refresh();
          await rpc("member_set_config", {
            p_restaurant_id: load().restaurantUuid, p_patch: rpcPatch });
        })().catch((e) => {
          /* Roll the optimistic change back — a failed save must not
             leave the screen showing paused/prep the server rejected. */
          mutate((s) => { s.config = { ...s.config, ...prev }; });
          throw e;
        }));
      }
      return out;
    },
    isPaused() { return load().config.pausedUntil > Date.now(); },
    getStock() { return load().stock; },
    setStock(itemId, on) {
      const out = mutate((s) => { s.stock[itemId] = !!on; return s.stock; });
      track((async () => {
        if (!load().restaurantUuid) await refresh();
        await rpc("member_set_stock", {
          p_restaurant_id: load().restaurantUuid,
          p_client_key: itemId, p_in_stock: !!on });
      })());
      return out;
    },
    listOrders() { return load().orders.slice(); },
    getOrder(id) { const s = load(); return clone(findOrder(s, id) || older.find((o) => o.id === id)); },
    /* Finished orders older than the newest 100, 50 at a time; with words, only the ones that match. */
    async olderOrders({ before, find } = {}) {
      const w = String(find || "").replace(/[^\p{L}\p{N} '-]/gu, " ").replace(/\s+/g, " ").trim();
      let path = "/rest/v1/orders?select=*" + mine() + "&status=not.in.(awaiting_payment,new,preparing,ready,picked_up,delivering)&order=placed_at.desc&limit=50";
      if (before) path += "&placed_at=lt." + encodeURIComponent(new Date(before).toISOString());
      if (w) { const q = encodeURIComponent('"*' + w + '*"'); path += "&or=(" + ["order_number", "customer_name", "customer_phone", "delivery_address->>text"].map((k) => encodeURIComponent(k) + ".ilike." + q).join(",") + ")"; }
      const rows = await request(path, { method: "GET" }), out = await memberOrders(rows);
      older = older.filter((o) => !out.some((n) => n.id === o.id)).concat(out);
      return { orders: out, more: !!rows && rows.length === 50 };
    },
    money(fromIso) { return rpc("member_money", { p_restaurant_id: load().restaurantUuid, p_from: fromIso }); },
    /* Place an order awaiting payment. Optimistic cache copy; the
       server recomputes money and the real QFC id replaces the temp id
       via alias, so getOrder(tempId) keeps working. The order only
       becomes a kitchen order when payment confirms server-side.
       No card fields ever pass through here. */
    placeOrder(input) {
      const order = mutate((s) => {
        s.seq += 1;
        const o = {
          id: "QFC" + s.seq,
          /* Stable per checkout attempt: caller reuses the same key
             on retry so a timed-out place cannot duplicate. */
          idem: /^[A-Za-z0-9-]{8,80}$/.test(String(input.idem || ""))
            ? String(input.idem)
            : "cd-" + Date.now().toString(36) + "-" +
              Math.random().toString(36).slice(2, 10),
          restaurantId: s.restaurantId,
          source: input.source || "web",
          fulfilment: input.fulfilment,
          status: "awaiting_payment",
          customer: String(input.customer || "").slice(0, 80),
          phone: String(input.phone || "").slice(0, 24),
          address: String(input.address || "").slice(0, 200),
          notes: String(input.notes || "").slice(0, 300),
          allergy: String(input.allergy || "").slice(0, 200),
          items: (input.items || []).map((l) => ({
            itemId: String(l.itemId || ""), name: String(l.name || "").slice(0, 120),
            qty: Math.max(1, Math.min(20, Number(l.qty) || 1)),
            priceCents: Math.max(0, Math.round(Number(l.priceCents) || 0)),
            opt: String(l.opt || l.detail || "").slice(0, 600),
          })),
          foodCents: Math.max(0, Math.round(input.foodCents || 0)),
          discountCents: Math.max(0, Math.round(input.discountCents || 0)),
          feeCents: Math.max(0, Math.round(input.feeCents || 0)),
          tipCents: Math.max(0, Math.round(input.tipCents || 0)),
          taxCents: Math.max(0, Math.round(input.taxCents || 0)),
          totalCents: Math.max(0, Math.round(input.totalCents || 0)),
          payment: { mode: "card", status: "awaiting_payment" },
          scheduledFor: input.scheduledFor || null,
          prepMinutes: null, forwarded: false, driver: "",
          messages: [], events: [], refund: null, rating: null,
          placedAt: nowIso(), updatedAt: nowIso(),
          synced: false,
        };
        event(o, o.status, o.source === "phone" ? "Phone order placed" : "Order placed", "customer");
        s.orders.push(o);
        return clone(o);
      });
      track(remotePlace(order, input).catch((e) => {
        mutate((s) => { const o = findOrder(s, order.id);
          if (o) o.status = "sync_failed"; });
        throw e;
      }), order.id);
      return order;
    },
    transition(id, status, note, by, patch) {
      const out = mutate((s) => {
        const o = findOrder(s, id); if (!o) return null;
        o.status = status;
        if (patch) Object.assign(o, patch);
        event(o, status, note, by);
        return clone(o);
      });
      if (out) {
        const s = load(); const rid = resolveId(s, id);
        track((async () => {
          let raw = null, viaToken = false;
          if (getSession() && s.uuids[rid]) {
            raw = await rpc("member_transition", {
              p_order_id: s.uuids[rid], p_status: status,
              p_note: note || "",
              p_prep_minutes: (patch && patch.prepMinutes) || null,
              p_patch: patch || {} });
            mutate((st) => mergeRemoteOrders(st, [mapRemoteOrder(raw)]));
          } else if (status === "cancelled" && s.tokens[rid]) {
            viaToken = true;
            raw = await rpc("cancel_order_by_token",
              { p_token: s.tokens[rid] });
            mutate((st) => mergeRemoteOrders(st, [mapRemoteOrder(raw)]));
          } else if (status !== out.status) {
            throw new Error("Restaurant sign-in needed to sync this change");
          }
          /* Reject/cancel recorded a pending system refund: send it to
             the customer's card now (awaited). A failure is shown
             plainly — the refund stays recorded/pending for Retry —
             and success is never claimed for a refund that did not go. */
          if (raw && (status === "rejected" || status === "cancelled") &&
              (raw.refunds || []).some((x) => x.status === "pending")) {
            const failMessage = viaToken ? "Your order is cancelled and the refund is recorded, but it could not be sent to your card yet. The restaurant can retry it — call them if it does not arrive in a few days." : REFUND_NOT_SENT;
            const uuid = raw.uuid || s.uuids[rid] || null;
            if (!uuid) throw new Error(failMessage);
            const exec = await executePendingRefunds(
              uuid, viaToken ? s.tokens[rid] : null, failMessage);
            try { await refresh(); } catch (e) {}
            if (exec.failed > 0) throw new Error(failMessage);
          }
        })(), id);
      }
      return out;
    },
    requestSubstitute(id, item, proposal) {
      const s = load(); const rid = resolveId(s, id);
      const out = mutate((st) => { const o = findOrder(st, id);
        if (o) o.substituteRequest = { item, proposal, state: "pending",
          asked_at: nowIso(), expires_at: new Date(Date.now()+5*60000).toISOString() };
        return o ? clone(o) : null; });
      if (out) track((async () => {
        if (getSession() && s.uuids[rid]) {
          const ro = mapRemoteOrder(await rpc("member_request_substitute",
            { p_order_id: s.uuids[rid], p_item: item, p_proposal: proposal }));
          mutate((st) => mergeRemoteOrders(st, [ro]));
        } else throw new Error("Restaurant sign-in needed to sync this change");
      })(), id);
      return out;
    },
    respondSubstitute(id, approve) {
      const s = load(); const rid = resolveId(s, id);
      const out = mutate((st) => { const o = findOrder(st, id);
        if (o && o.substituteRequest) o.substituteRequest.state = approve ? "approved" : "declined";
        return o ? clone(o) : null; });
      if (out) track((async () => {
        if (s.tokens[rid]) {
          const ro = mapRemoteOrder(await rpc("respond_substitute_by_token",
            { p_token: s.tokens[rid], p_approve: !!approve }));
          mutate((st) => mergeRemoteOrders(st, [ro]));
        } else throw new Error("Tracking link needed to answer");
      })(), id);
      return out;
    },
    /* ---- changing an order (delivery-platform/counterdoor-side/13-order-changes.sql) ----
       Nothing is shown as changed until the server says so: this is money. */
    async changeCall(id, name, args, sendRefund) {
      const s = load(), rid = resolveId(s, id);
      const raw = await rpc(name, args(s, rid));
      const ro = mapRemoteOrder(raw);
      mutate((st) => mergeRemoteOrders(st, [ro]));
      let refundSent = true;
      if (sendRefund && ro.refund && ro.refund.status === "pending") {
        /* If this fails the server sends it by itself within a couple of minutes. */
        try { refundSent = (await executePendingRefunds(raw.uuid, sendRefund === "token" ? s.tokens[rid] : null)).failed === 0; }
        catch (e) { refundSent = false; }
        try { await refresh(); } catch (e) {}
      }
      return { order: ro, refundSent };
    },
    changeOrder(id, ops, mode, totalCents) {
      return this.changeCall(id, "member_change_order", (s, rid) => ({ p_order_id: s.uuids[rid], p_ops: ops, p_mode: mode, p_total: totalCents }), mode !== "ask");
    },
    withdrawChange(id) { return this.changeCall(id, "member_change_withdraw", (s, rid) => ({ p_order_id: s.uuids[rid] })); },
    answerChange(id, changeId, answer) {
      return this.changeCall(id, "change_answer_by_token", (s, rid) => ({ p_token: s.tokens[rid], p_change: changeId, p_answer: answer }), "token");
    },
    async payChange(id) {
      const s = load(), rid = resolveId(s, id);
      return (await edge("order-change", { action: "pay", order_id: s.uuids[rid], tracking_token: s.tokens[rid] }));
    },
    async settleChange(id) {
      const s = load(), rid = resolveId(s, id);
      const out = await edge("order-change", { action: "settle", order_id: s.uuids[rid], tracking_token: s.tokens[rid] });
      try { await refresh(); } catch (e) {}
      return out.state;
    },
    addMessage(id, from, text) {
      const out = mutate((s) => {
        const o = findOrder(s, id); if (!o) return null;
        o.messages.push({ from, text: String(text || "").slice(0, 500), at: nowIso() });
        o.updatedAt = nowIso();
        return clone(o);
      });
      if (out) {
        const s = load(); const rid = resolveId(s, id);
        track((async () => {
          let ro;
          if (from === "restaurant" && getSession() && s.uuids[rid])
            ro = mapRemoteOrder(await rpc("member_message",
              { p_order_id: s.uuids[rid], p_body: text }));
          else if (from === "customer" && s.tokens[rid])
            ro = mapRemoteOrder(await rpc("message_order_by_token",
              { p_token: s.tokens[rid], p_body: text }));
          else throw new Error("Sign-in needed to sync this message");
          mutate((st) => mergeRemoteOrders(st, [ro]));
        })(), id);
      }
      return out;
    },
    /* Refund goes through the member-refund Edge Function, which
       sends the card refund. A DB-only record is never reported as
       success: if the endpoint is absent or fails, the caller gets
       a plain "could not be sent" and nothing changes locally. */
    async refund(id, amountCents, reason, byName) {
      const s = load(); const rid = resolveId(s, id);
      const o = findOrder(s, id);
      if (!o) throw new Error("The refund could not be sent. Nothing was refunded — try again.");
      const amt = Math.round(amountCents || 0);
      const already = o.refund ? o.refund.amountCents : 0;
      if (!(amt > 0) || amt > Math.max(0, (o.totalCents || 0) - already))
        throw new Error("The refund could not be sent. Nothing was refunded — check the amount and try again.");
      if (!getSession() || !s.uuids[rid])
        throw new Error("The refund could not be sent. Nothing was refunded — try again.");
      let out;
      try {
        out = await edge("member-refund", {
          order_id: s.uuids[rid], amount_cents: amt, reason: String(reason || "") });
      } catch (e) {
        throw new Error("The refund could not be sent. Nothing was refunded — try again.");
      }
      if (!out || out.ok !== true)
        throw new Error("The refund could not be sent. Nothing was refunded — try again.");
      const total = typeof out.refund_cents === "number" ? out.refund_cents
        : typeof out.refunded_cents === "number" ? out.refunded_cents : already + amt;
      const updated = mutate((st) => {
        const oo = findOrder(st, id); if (!oo) return null;
        oo.refund = { amountCents: total, reason: String(reason || "").slice(0, 200),
                      by: String(byName || ""), at: nowIso(),
                      status: out.status || "succeeded",
                      refunds: (oo.refund && oo.refund.refunds) || [] };
        event(oo, oo.status, "Refund issued", byName || "manager");
        return clone(oo);
      });
      track(refresh()).catch(() => {});
      return updated;
    },
    /* Retry sending a recorded pending refund (manager/owner in the
       restaurant apps; tracking token for a customer-cancelled order).
       Safe to tap again: execution is idempotent server-side. */
    async retryRefund(id) {
      const s = load(); const rid = resolveId(s, id);
      const uuid = s.uuids[rid] || null;
      if (!uuid) throw new Error(REFUND_NOT_SENT);
      const out = getSession()
        ? await executePendingRefunds(uuid, null)
        : await executePendingRefunds(uuid, s.tokens[rid] || null);
      try { await refresh(); } catch (e) {}
      if (out.failed > 0) throw new Error(REFUND_NOT_SENT);
      return out;
    },
    rate(id, stars, comment) {
      const out = mutate((s) => {
        const o = findOrder(s, id); if (!o) return null;
        o.rating = Math.min(5, Math.max(1, Number(stars) || 0));
        o.ratingComment = String(comment || "").slice(0, 300);
        return clone(o);
      });
      if (out) {
        const s = load(); const rid = resolveId(s, id);
        track((async () => {
          if (!s.tokens[rid]) throw new Error("Tracking token missing on this device");
          const ro = mapRemoteOrder(await rpc("rate_order_by_token", {
            p_token: s.tokens[rid], p_stars: Math.round(stars),
            p_comment: comment || "" }));
          mutate((st) => mergeRemoteOrders(st, [ro]));
        })(), id);
      }
      return out;
    },
    /* Device cache only. Server data is NEVER deleted here. */
    clearCache() { try { localStorage.removeItem(KEY); } catch (e) {}
              if (channel) { try { channel.postMessage({ type: "change" }); } catch (e) {} } },

    /* ---- role PINs (server-checked; no PIN is stored on the device) ---- */
    pinStatus() { return rpc("member_pin_status", {}); },
    setPin(role, pin) {
      return rpc("member_set_pin", { p_role: role, p_pin: pin });
    },
    verifyPin(role, pin) {
      /* While locked the server only sends open orders, so the rest is fetched as soon as the PIN is right. */
      return rpc("member_verify_pin", { p_role: role, p_pin: pin }).then((out) => { if (out && out.ok === true && ordersEnabled) track(refresh()).catch(() => {}); return out; });
    },
    /* Owner forgot the owner PIN: text code to the owner phone on
       file (server-side), then reset. Requires owner sign-in. */
    /* Bank setup: { state, live, url? }. Several steps with Stripe, so it may take longer than the rest. */
    payouts(slug, action) {
      return request("/functions/v1/payouts", { method: "POST", wait: 30000, body: JSON.stringify({ slug, action }) });
    },
    /* The restaurant's own plan with PlateBy. Every answer is checked with Stripe first. */
    plan(slug, action) {
      return request("/functions/v1/plan", { method: "POST", wait: 30000, body: JSON.stringify({ slug, action }) });
    },
    ownerRecoveryStart() {
      return edge("owner-recovery", { action: "start" });
    },
    ownerRecoveryReset(code, newPin) {
      return edge("owner-recovery",
        { action: "reset", code, new_pin: newPin });
    },
    setOwnerPhone(phone) {
      return rpc("member_set_owner_phone", { p_phone: phone });
    },

    /* ---- WhatsApp reverse verification ----
       Start returns a wa.me link with a one-time code prefilled. The
       customer taps Send in WhatsApp; checkout polls with the private
       poll token. placeOrder passes challenge + poll token to the
       server, which consumes the proof inside place_order. */
    startWhatsAppVerification(phone, consent) {
      return edge("whatsapp-verify", {
        action: "start", slug: (membership && membership.slug) || CONFIG.slug, phone, consent: consent === true,
      });
    },
    pollWhatsAppVerification(challengeId, pollToken) {
      return edge("whatsapp-verify", {
        action: "status", challenge_id: challengeId, poll_token: pollToken,
      });
    },
    whatsappStatus() { return rpc("member_whatsapp_status", {}); },
    setWhatsAppConfig(patch) {
      return rpc("member_set_whatsapp_config", { p_patch: patch || {} });
    },
    processWhatsAppUpdates() {
      return edge("whatsapp-updates", { action: "process" });
    },

    /* ---- card payment (Stripe intent created server-side) ---- */
    async createPaymentIntent(orderId) {
      const ref = orderRef(orderId);
      const data = await edge("create-payment-intent",
        { order_id: ref.uuid || ref.rid, tracking_token: ref.token });
      if (!data || !data.client_secret)
        throw new Error("Card payment isn't connected yet — the restaurant can't take online orders yet.");
      return data.client_secret;
    },
    /* Customer opened a payment link: adopt its tracking token so the
       order loads and payment can be confirmed on this device. */
    adoptTrackingToken(orderId, token) {
      mutate((s) => { s.tokens[orderId] = token; });
    },
    paymentLinkUrl(orderId, baseUrl) {
      const ref = orderRef(orderId);
      const base = baseUrl || (global.location ? global.location.href.split("?")[0] : "");
      return base + "?pay=" + encodeURIComponent(ref.rid) +
             "&token=" + encodeURIComponent(ref.token || "");
    },

    /* ---- essential customer WhatsApp updates ----
       Durable server outbox: queued/sent/failed is returned plainly.
       Ready/delivered are also enqueued by a database trigger; this
       call flushes the worker so they go out immediately. */
    sendWhatsAppOrderUpdate(orderId, kind) {
      const ref = orderRef(orderId);
      return edge("whatsapp-updates", {
        action: "enqueue_order_update",
        order_id: ref.uuid || ref.rid,
        kind,
        tracking_token: ref.token || undefined,
      });
    },
    sendWhatsAppPaymentLink(orderId, url, consent) {
      const ref = orderRef(orderId);
      return edge("whatsapp-updates", {
        action: "payment_link",
        order_id: ref.uuid || ref.rid,
        url,
        consent: consent === true,
      });
    },
  };

  track(refresh()).catch(() => {});
  /* Every few seconds the app asks one small question: did anything change? Only then is everything fetched again. This keeps a
     tablet that is on all day from downloading the same orders and menu hundreds of times an hour. */
  let pulse = "", pulseBusy = false;
  async function beat() {
    if (!CONFIG.restaurantApp || !getSession() || !membership || !membership.role || !ordersEnabled || !load().shelf || ordersError) { pulse = ""; return refresh(); }
    const place = membership.restaurantId, now = await rpc("member_pulse", { p_restaurant_id: place });
    if (now && now === pulse) return;
    const out = await refresh(); pulse = ordersError || !membership || membership.restaurantId !== place ? "" : now; return out;
  }
  setInterval(() => { if (pulseBusy) return; pulseBusy = true;
    track(beat()).catch(() => { pulse = ""; }).finally(() => { pulseBusy = false; }); }, CONFIG.pollMs);
  if (global.addEventListener)
    global.addEventListener("online", () => track(refresh()).catch(() => {}));
  global.CounterDoorEngine = Engine;
})(window);
