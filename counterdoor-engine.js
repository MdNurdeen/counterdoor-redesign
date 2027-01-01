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
  /* Ordering link names its restaurant: ?restaurant=<slug> (audit M6).
     A malformed slug is ignored rather than sent to the database. */
  const urlSlug = (() => {
    try {
      const v = new URLSearchParams(global.location.search).get("restaurant") || "";
      return /^[a-z0-9][a-z0-9-]{0,79}$/i.test(v) ? v.toLowerCase() : "";
    } catch (e) { return ""; }
  })();
  /* The owner's own look at a page that is not open yet. The pass lasts two hours and cannot order. */
  const previewPass = (() => { try { const v = new URLSearchParams(global.location.search).get("preview") || ""; return /^[a-f0-9]{64}$/.test(v) ? v : ""; } catch (e) { return ""; } })();
  const publicShelf = (slug) => previewPass ? rpc("get_preview_shelf", { p_slug: slug, p_token: previewPass }) : rpc("get_public_shelf", { p_slug: slug });
  const CONFIG = {
    supabaseUrl: OVERRIDE.supabaseUrl || "https://rdvoqnplljmwikmqquuw.supabase.co",
    // Publishable anon key (filled Dec 17, 2026 night; 04 RPCs applied
    // live + verified). Safe in browser code ONLY because RLS + RPCs
    // guard every table. NEVER put a service_role/secret key here.
    anonKey: OVERRIDE.anonKey || "sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi",
    slug: OVERRIDE.slug || urlSlug || "punjabi-kitchen",
    restaurantApp: !!OVERRIDE.restaurantApp,
    // Stripe TEST publishable key (sandbox, filled Dec 17, 2026 night).
    // Public by design. Swap for the live key only at real launch.
    stripePublishableKey: Object.prototype.hasOwnProperty.call(OVERRIDE,"stripePublishableKey") ? OVERRIDE.stripePublishableKey : "pk_test_51UnWPCRqBLWIoGqXZYML4IhJFGQCoVPP9hqQVxHwNuyxdhTFkmmdHkWVlGuZ7EoNC457Q7vrk0AYq5a0DEOPNp4n003EV97i3b",
    pollMs: OVERRIDE.pollMs || 5000,
  };
  /* Namespaced per app (audit S8): the customer page must never read
     the restaurant app's session or its member-order cache on a
     shared origin. */
  const KEY = CONFIG.restaurantApp ? "counterdoor-restaurant-v2" : "counterdoor-customer-cache-v2";
  const SESSION_KEY = CONFIG.restaurantApp ? "counterdoor-session-v1" : "counterdoor-customer-session-v2";
  const LEGACY_CACHE_KEY = "counterdoor-platform-v1";
  const listeners = new Set();
  let channel = null;
  try { channel = new BroadcastChannel(CONFIG.restaurantApp ? "counterdoor-platform" : "counterdoor-customer"); } catch (e) {}
  let lastError = "";
  let ordersError = ""; // orders-read failure, isolated from membership/PIN setup
  let lastSyncAt = 0;
  let membership = null; // {role, restaurantId, email} after sign-in
  let inflight = Promise.resolve();
  const pending = new Map(); // local order id -> remote promise (awaitable)
  const ROLE_RANK = { staff: 1, manager: 2, owner: 3 };
  /* Server messages -> plain words a customer/staff member understands. */
  function plainError(msg) {
    const m = String(msg || "").trim();
    if (/^Order change: /.test(m) && m.length < 240) return m.slice(14); /* our own sentences */
    if (/refund is recorded, but it could not be sent/i.test(m)) return m;
    if (/sold out|out of stock/i.test(m)) return "Something in the order just sold out. Remove it or pick a substitute, then try again.";
    if (/paused/i.test(m)) return "The restaurant is temporarily not taking orders right now. Schedule for later, or check back soon.";
    if (/minimum/i.test(m)) return "The order is under the delivery minimum. Add a little more, or switch to pickup.";
    if (/closed|outside.*hours|not open/i.test(m)) return "The restaurant is closed for that time. Pick a scheduled time when it is open.";
    if (/zone|delivery area|too far|distance/i.test(m)) return "That address is outside the delivery area. Check the address, or switch to pickup.";
    if (/rate|too many/i.test(m)) return "Too many orders from this phone in the last hour. Wait a bit, or call the restaurant.";
    if (/phone/i.test(m)) return "Check the phone number and try again.";
    if (/invalid login|invalid.*credentials/i.test(m)) return "Email or password is wrong. Check both and try again.";
    if (/provider is not enabled|unsupported provider/i.test(m)) return "Google sign-in is not set up yet. Use email and password for now.";
    if (/already registered|already exists|user already/i.test(m)) return "An account with this email already exists. Log in instead, or reset the password.";
    if (/password.*(weak|short|at least)|weak password/i.test(m)) return "That password is too weak. Use at least 8 characters with a mix of letters and numbers.";
    if (/email.*not confirmed|confirm your email/i.test(m)) return "Confirm your email first — open the confirmation link we sent, then log in.";
    if (/invite/i.test(m)) return /expired|used|already/i.test(m)
      ? "That invite link has expired or was already used. Ask for a new one."
      : "That invite link is not right. Check it and try again.";
    /* Raw database errors never reach the owner (Noor, Dec 18:
       "permission denied for table orders" on the lock screen). */
    if (/permission denied|row-level security|rls/i.test(m)) return "Your account is signed in, but the restaurant system would not share its orders yet. PIN setup below still works — if this stays, the owner link needs checking.";
    if (/jwt|token.*(expired|invalid)|session.*expired/i.test(m)) return "Your sign-in expired. Sign in again to reconnect this device.";
    if (/not set up|not configured|isn't connected|is not connected/i.test(m)) return m;
    if (/wrong pin|pin.*incorrect|incorrect.*pin/i.test(m)) return "That PIN is not right. Check it and try again.";
    if (/whatsapp/i.test(m)) return "WhatsApp could not complete that just now. Try again, or call the restaurant.";
    if (/code.*(expired|wrong|incorrect|invalid)|invalid.*code/i.test(m)) return "That code is not right, or it expired. Send a new code and try again.";
    if (/failed to fetch|network|abort/i.test(m)) return "No connection to the restaurant system. Check the internet and try again — nothing was sent.";
    /* Only our own plain sentences pass through; raw database/server
       text never reaches the customer. */
    if (/^(Can't|Cannot|Card payment|Check|Enter|Add|That|The|This|Your|You are|We |Please|Nothing|Payment|Order|Restaurant|Sign-in|Manager|Tracking|Photo|Google|Confirm|An account|Email|WhatsApp verification is not|Test payment)/.test(m) &&
        !/supabase|postgres|sql|rpc|relation|column|constraint|stack|jwt|permission denied/i.test(m))
      return m;
    return "Something went wrong. Nothing was sent — try again.";
  }

  function blank() {
    return {
      version: 2,
      restaurantId: CONFIG.slug,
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
  /* Ported from the v2 engine (audit S7): purge the prior account's
     restaurant identity, shelf, orders and tokens before a new
     session is adopted, so one account never sees another's cache. */
  function clearRestaurantIdentity(state) {
    const b = blank();
    state.restaurantId = CONFIG.slug; state.restaurantUuid = null; state.shelf = null;
    state.config = b.config; state.stock = {}; state.orders = [];
    state.aliases = {}; state.tokens = {}; state.uuids = {};
    return state;
  }
  /* Sign-out / "Not you?" (audit S8 + M25): every PlateBy key on
     this origin goes, legacy names included — session, caches, cart,
     saved details, tracking tokens, message markers, theme. */
  function clearAllDeviceKeys() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("counterdoor-") || k.startsWith("cd-cust-"))) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
    try {
      const keys = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith("counterdoor-")) keys.push(k);
      }
      keys.forEach((k) => sessionStorage.removeItem(k));
    } catch (e) {}
  }
  /* One-time legacy-cache migration (customer page): keep only this
     device's token-tracked orders, drop everything else (it may hold
     member orders from the shared-origin era), remove the old key. */
  (function migrateLegacyCache() {
    if (CONFIG.restaurantApp) return;
    try {
      const legacy = localStorage.getItem(LEGACY_CACHE_KEY);
      if (!legacy) return;
      localStorage.removeItem(LEGACY_CACHE_KEY);
      if (localStorage.getItem(KEY)) return;
      const d = JSON.parse(legacy);
      const tokens = (d && d.tokens) || {};
      const orders = ((d && d.orders) || []).filter((o) => o && tokens[o.id]);
      if (!orders.length && !Object.keys(tokens).length) return;
      const b = blank();
      b.orders = orders; b.tokens = tokens; b.aliases = (d && d.aliases) || {};
      localStorage.setItem(KEY, JSON.stringify(b));
    } catch (e) {}
  })();

  /* ---------- Supabase transport ---------- */
  function getSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); }
    catch (e) { return null; }
  }
  function setSession(sess) {
    try {
      if (sess) localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
  async function authHeader() {
    /* Namespaced session only: a restaurant-app session on this
       origin is never read here (audit S8). */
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
    /* Expired session with no refresh token (shared-origin owner
       session on the customer page): fall back to anon instead of
       sending a dead token on every poll, which froze the cached
       shelf — stale $0 tax/fee — forever (Noor, Dec 18). */
    if (sess && sess.expires_at && sess.expires_at * 1000 < Date.now() && !sess.refresh_token) {
      setSession(null); sess = null;
    }
    return "Bearer " + ((sess && sess.access_token) || CONFIG.anonKey);
  }
  async function request(path, options) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
    try {
      const res = await fetch(CONFIG.supabaseUrl + path, {
        ...options,
        signal: ctrl ? ctrl.signal : undefined,
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(),
                   "Content-Type": "application/json", ...(options.headers || {}) },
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

  let lastRefresh = 0;
  async function refresh() {
    lastRefresh = Date.now();
    const before = stableStringify(load());
    const hadMembership = !!membership;
    const prevOrdersError = ordersError;
    /* Membership FIRST (Noor, Dec 18 login bug): on session restore
       the orders query ran before fetchMembership(), so a
       permission-denied orders read threw and membership/PIN setup
       never loaded — role showed "—" for the verified owner. */
    if (CONFIG.restaurantApp && getSession() && !membership) {
      try { await fetchMembership(); } catch (e) { /* sign-in card explains */ }
    }
    /* Cached shelf for a different restaurant (link switched slug):
       purge it and its orders/tokens before loading this one. */
    const cachedShelf = load().shelf;
    if (cachedShelf && cachedShelf.restaurant && cachedShelf.restaurant.slug &&
        cachedShelf.restaurant.slug !== CONFIG.slug)
      save(clearRestaurantIdentity(load()), false, true);
    /* Signed-in member: load THEIR restaurant (setup status included)
       via the membership-checked shelf; public shelf is the fallback
       (customer page, or before SQL 10 is applied). A new owner never
       loads another restaurant's shelf. */
    const slug = (CONFIG.restaurantApp && membership && membership.slug) || CONFIG.slug;
    let shelf;
    if (CONFIG.restaurantApp && getSession() && membership && membership.role) {
      try { shelf = await rpc("member_get_shelf", { p_slug: slug }); }
      catch (e) { shelf = await publicShelf(slug); }
    } else {
      shelf = await publicShelf(slug);
    }
    let remoteOrders = [];
    /* Customer page: member orders are NEVER loaded here, even if a
       restaurant session exists on this origin (audit S8). Customers
       see only orders this device holds a tracking token for. */
    if (CONFIG.restaurantApp && getSession()) {
      /* Orders-read failure is isolated: membership, PIN setup and
         the shelf still load; the owner sees plain words, never the
         raw database error. */
      try {
        try { await rpc("expire_stale_unpaid", {}); } catch (e) {}
        const rows = await request(
          "/rest/v1/orders?select=*&order=placed_at.desc&limit=100", { method: "GET" });
        remoteOrders = await memberOrders(rows);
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
      pay: c.pay || {}, font: c.font || null, scheduledCutoffHours: c.scheduled_cutoff_hours,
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
    /* PII expiry (audit M25): finished orders leave the device cache
       after 30 days; their tracking tokens go with them. */
    const cutoff = Date.now() - 30 * 864e5;
    s.orders = s.orders.filter((o) =>
      ["awaiting_payment","new","preparing","ready","delivery","scheduled"].includes(o.status) ||
      !o.placedAt || new Date(o.placedAt).getTime() > cutoff);
    const liveIds = new Set(s.orders.map((o) => o.id));
    Object.keys(s.tokens).forEach((id) => {
      if (!liveIds.has(id) && !remoteOrders.some((o) => o.id === id) &&
          Object.keys(s.tokens).length > 5) delete s.tokens[id];
    });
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
    const ids = rows.map((r) => r.id).join(",");
    const [items, messages, refunds] = await Promise.all([
      request("/rest/v1/order_items?select=*&order_id=in.(" + ids + ")", { method: "GET" }),
      request("/rest/v1/messages?select=*&order_id=in.(" + ids + ")&order=created_at", { method: "GET" }),
      request("/rest/v1/refunds?select=*&order_id=in.(" + ids + ")", { method: "GET" }),
    ]);
    const menuKeys = {};
    try {
      const shelfItems = await request(
        "/rest/v1/menu_items?select=id,client_key", { method: "GET" });
      for (const m of shelfItems) menuKeys[m.id] = m.client_key;
    } catch (e) {}
    return rows.map((r) => mapRemoteOrder({
      id: r.order_number, uuid: r.id, restaurant_slug: CONFIG.slug,
      source: r.source, fulfilment: r.fulfilment, status: r.status,
      customer: r.customer_name, phone: r.customer_phone,
      address: (r.delivery_address || {}).text || "",
      notes: (r.delivery_address || {}).notes || "",
      allergy: r.allergy_note || "", scheduled_for: r.scheduled_for,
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
      slug: CONFIG.slug, source: localOrder.source,
      status: "awaiting_payment", // every order waits for confirmed payment
      fulfilment: localOrder.fulfilment, customer: localOrder.customer,
      phone: localOrder.phone, address: localOrder.address,
      notes: localOrder.notes, allergy: localOrder.allergy, kitchen_note: localOrder.kitchenNote || "",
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
    if (!sess || !sess.user) { membership = null; return null; }
    const rows = await request(
      "/rest/v1/restaurant_members?select=role,restaurant_id,restaurants(slug,name)&user_id=eq." +
      encodeURIComponent(sess.user.id), { method: "GET" });
    const row = (rows || [])[0];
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
      return { mode: Engine.mode, lastError: shownError, ordersError, lastSyncAt,
               signedIn: !!sess,
               email: (membership && membership.email) ||
                      (sess && sess.user && sess.user.email) || "",
               memberRole: membership && membership.role || null,
               label: shownError ? "Connection problem"
                 : sess ? "Connected — signed in" : "Connected" };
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
    signOut() {
      membership = null;
      /* Session, orders, tokens and every other PlateBy key on
         this origin leave the device together (audit S8). */
      clearAllDeviceKeys();
      notifyListeners();
    },
    /* "Not you?" on the customer page: same full device clear. */
    clearDeviceData() {
      membership = null;
      clearAllDeviceKeys();
      notifyListeners();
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
        if (e && /Google sign-in|Confirm your email/.test(e.message || "")) throw e;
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
      } else if (sh && sh.restaurant && sh.restaurant.slug &&
                 sh.restaurant.slug !== CONFIG.slug) return null;
      return sh;
    },
    async uploadImage(blob, kind) {
      const rid = load().restaurantUuid || (membership && membership.restaurantId);
      if (!rid) throw new Error("Restaurant not loaded yet — try again in a moment.");
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const name = rid + "/" + (kind || "item") + "-" + Date.now() + "." + ext;
      const res = await fetch(CONFIG.supabaseUrl + "/storage/v1/object/counterdoor-images/" + name, {
        method: "POST",
        headers: { apikey: CONFIG.anonKey, Authorization: await authHeader(),
                   "Content-Type": blob.type || "image/jpeg", "x-upsert": "true" },
        body: blob });
      if (!res.ok) {
        let msg = "Photo upload failed. Check the connection and try again.";
        try { const d = await res.json(); if (d && d.message) msg = plainError(d.message); } catch (e) {}
        throw new Error(msg);
      }
      return CONFIG.supabaseUrl + "/storage/v1/object/public/counterdoor-images/" + name;
    },
    async updateRestaurantContent(patch) {
      const out = await rpc("member_update_restaurant_content", { p_patch: patch || {} });
      await refresh(); return out;
    },
    async upsertMenuGroup(group) {
      const out = await rpc("member_upsert_menu_group", { p: group || {} });
      await refresh(); return out;
    },
    async upsertMenuItem(item) {
      const out = await rpc("member_upsert_menu_item", { p: item || {} });
      await refresh(); return out;
    },
    async archiveMenuItem(itemId) {
      const out = await rpc("member_archive_menu_item", { p_item_id: itemId });
      await refresh(); return out;
    },
    setConfig(patch) {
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
        })());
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
    getOrder(id) { const s = load(); return clone(findOrder(s, id)); },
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
          notes: String(input.notes || "").slice(0, 300), kitchenNote: String(input.kitchenNote || "").slice(0, 200),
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
    /* Incremental refund; local record is cumulative, server ledger appends. */
    refund(id, amountCents, reason, byName) {
      const out = mutate((s) => {
        const o = findOrder(s, id); if (!o) return null;
        const prev = o.refund ? o.refund.amountCents : 0;
        o.refund = { amountCents: prev + Math.max(0, Math.round(amountCents || 0)),
                     reason: String(reason || "").slice(0, 200),
                     by: String(byName || ""), at: nowIso() };
        event(o, o.status, "Refund issued", byName || "manager");
        return clone(o);
      });
      if (out && byName !== "system") {
        const s = load(); const rid = resolveId(s, id);
        track((async () => {
          if (!getSession() || !s.uuids[rid])
            throw new Error("Manager sign-in needed to sync this refund");
          const ro = mapRemoteOrder(await rpc("member_refund", {
            p_order_id: s.uuids[rid],
            p_amount_cents: Math.round(amountCents || 0),
            p_reason: reason || "" }));
          mutate((st) => mergeRemoteOrders(st, [ro]));
        })(), id);
      }
      return out;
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
    clearCache() { clearAllDeviceKeys();
              if (channel) { try { channel.postMessage({ type: "change" }); } catch (e) {} } },

    /* ---- role PINs (server-checked; no PIN is stored on the device) ---- */
    pinStatus() { return rpc("member_pin_status", {}); },
    setPin(role, pin) {
      return rpc("member_set_pin", { p_role: role, p_pin: pin });
    },
    verifyPin(role, pin) {
      return rpc("member_verify_pin", { p_role: role, p_pin: pin });
    },
    /* Owner forgot the owner PIN: text code to the owner phone on
       file (server-side), then reset. Requires owner sign-in. */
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
        action: "start", slug: CONFIG.slug, phone, consent: consent === true,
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
      return data;
    },
    /* Customer opened a payment link: adopt its tracking token so the
       order loads and payment can be confirmed on this device. */
    adoptTrackingToken(orderId, token) {
      mutate((s) => { s.tokens[orderId] = token; });
    },
    /* Your orders (customer page): receipts for the links this device holds. */
    rating(slug) { return rpc("get_public_rating", { p_slug: slug }); },
    async pushKey() { const r = await request("/functions/v1/order-alert", { method: "POST", body: JSON.stringify({ action: "key" }) }); return r.key; },
    customerPush(orderId, p) { return rpc("customer_push_save", { p_token: load().tokens[orderId], p }); },
    trackingToken(orderId) { return load().tokens[orderId] || null; },
    async orderByToken(token) { return mapRemoteOrder(await rpc("get_order_by_token", { p_token: token })); },
    async receipts(tokens) {
      return (await rpc("receipts_by_tokens", { p_tokens: tokens }) || [])
        .map((r) => ({ ...mapRemoteOrder(r), endedAt: r.ended_at || null }));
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
  /* How often to ask again: every few seconds while an order is on its way, twice a minute while only reading the menu, and not at
     all when nobody is looking at the page. Prices, stock and hours are checked again on the server when an order is placed. */
  const DONE = ["delivered", "cancelled", "rejected", "noshow"];
  const waiting = () => { const s = load(); return (s.orders || []).some((o) => s.tokens && s.tokens[o.id] && !DONE.includes(o.status)
    && Date.now() - new Date(o.placedAt || 0).getTime() < 2 * 864e5); };
  let gone = false; /* a closed page or a wrong link: no need to keep asking */
  setInterval(() => {
    const hidden = global.document && document.hidden, busy = waiting();
    const every = gone ? 300000 : busy ? (hidden ? 60000 : 0) : hidden ? Infinity : lastError ? 10000 : 30000;
    if (Date.now() - lastRefresh >= every) track(refresh()).then(() => { gone = false; }, (e) => { gone = /not available|not found/i.test(String(e && e.message)); });
  }, CONFIG.pollMs);
  if (global.document) document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastRefresh > 5000) track(refresh()).catch(() => {}); });
  if (global.addEventListener)
    global.addEventListener("online", () => track(refresh()).catch(() => {}));
  global.CounterDoorEngine = Engine;
})(window);
