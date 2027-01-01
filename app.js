"use strict";
/* PlateBy customer ordering — database-fed restaurant shelf.
   Orders, stock and config come from the shared engine
   (counterdoor-engine.js) against the live database. Checkout asks
   name + phone only (phone verification is off, Noor Dec 18). Card payment is
   Stripe-hosted; card details never touch our code or servers.
   If texting or payment is not connected yet, checkout says so
   plainly and blocks — it never fakes a code or a charge. */

/* Restaurant content is NOT baked into this page. It starts empty and
   is filled only from the live database shelf (same record the
   restaurant app edits). Backend failure = plain unavailable state,
   never placeholder menu/restaurant content. */
let contentLoaded = false;
let RESTAURANT = {
  id: "", name: "Restaurant", cuisine: "", city: "", open: false,
  pickupMinutes: 20, deliveryMinutes: [35, 45],
  deliveryBaseFeeCents: 0, deliveryIncludedKm: 0, deliveryPerKmCents: 0,
  deliveryZone: { label: "", maxKm: 0, postalKm: {} },
  timezone: "America/Halifax",
  hoursByDay: {}, holidayOverrides: [],
  lunch: { days: [], untilHour: 0 },
  lat: null, lon: null, minimumDeliveryCents: 0, taxRate: 0,
  scheduleMaxDays: 3, address: "", phoneDisplay: "", phoneHref: "",
  logoUrl: "", heroUrl: "", heroAlt: "", colourTheme: {}, font: "",
  deliveryEnabled: true, pickupEnabled: true, story: null,
  toggles: {}, searchChips: [],
};
let MENU = [];
let POSTAL_KM = {}, POSTAL_MIN = null;

function fmtHourLabel(hm) {
  if (!hm) return "";
  const [h, m] = String(hm).split(":").map(Number);
  const d = new Date(); d.setHours(h || 0, m || 0, 0, 0);
  return d.toLocaleTimeString("en-CA", { hour: "numeric", minute: m ? "2-digit" : undefined })
    .replace(/\s?a\.m\./i, " a.m.").replace(/\s?p\.m\./i, " p.m.");
}
function hoursForDate(date) {
  const keys = ["sun","mon","tue","wed","thu","fri","sat"];
  /* The date as the restaurant sees it (not UTC: after 8 p.m. in Halifax, UTC is already tomorrow). */
  const iso = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  const holiday = (RESTAURANT.holidayOverrides || []).find((h) => h && h.date === iso);
  if (holiday) return holiday.closed ? null : holiday;
  return RESTAURANT.hoursByDay[keys[date.getDay()]] || null;
}
function todayHours() { return hoursForDate(restaurantNow()); }
function openCloseHours(date) {
  const h = hoursForDate(date || restaurantNow());
  if (h && h.always) return { always: true, open: 0, close: 24, openLabel: "12 a.m.", closeLabel: "24 hours" };
  if (!h || !h.open || !h.close) return null;
  const parse = (v) => { const [a,b] = String(v).split(":").map(Number); return (a||0) + (b||0)/60; };
  return { open: parse(h.open), close: parse(h.close), openLabel: fmtHourLabel(h.open), closeLabel: fmtHourLabel(h.close) };
}
/* Image URLs from owner data: https, a same-site relative path, or a
   raster data image only. No http, no svg data, no script schemes
   (audit M24). Anything else renders as the no-photo placeholder. */
function safeImageUrl(url) {
  const u = String(url || "").trim();
  if (!u) return "";
  if (/^https:\/\/[^\s"'<>]+$/i.test(u)) return u;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(u)) return u;
  if (/^[a-z0-9._~/-]+$/i.test(u) && !u.startsWith("//") && !u.includes("..")) return u;
  return "";
}
function applyShelf(shelf) {
  if (!shelf || !shelf.restaurant || !shelf.config) return false;
  const r = shelf.restaurant, c = shelf.config, sh = c.shelf || {};
  const zone = c.delivery_zone || {};
  const phone = r.phone || "";
  RESTAURANT = {
    id: r.slug || "", uuid: r.id || "", name: r.name || "Restaurant",
    cuisine: sh.cuisine || "", city: sh.city || "", open: r.status === "live",
    pickupMinutes: Number(sh.pickup_minutes) || c.prep_default_min || 20,
    deliveryMinutes: Array.isArray(sh.delivery_minutes) && sh.delivery_minutes.length === 2
      ? sh.delivery_minutes.map(Number) : [35,45],
    deliveryBaseFeeCents: c.fee_base_cents || 0,
    deliveryIncludedKm: Number(c.fee_base_km) || 0,
    deliveryPerKmCents: c.fee_per_km_cents || 0,
    /* Noor, Dec 22: the fee is the delivery company's price (the server sends it); the restaurant's own
       offers lower only what the customer pays. */
    deliveryOffers: c.delivery_offers && typeof c.delivery_offers === "object" ? c.delivery_offers : {},
    deliveryCompany: c.fee_company || "",
    deliveryZone: { label: zone.label || "", maxKm: Number(zone.max_km) || 0,
                    postalKm: zone.postal_km || {}, postalMin: zone.postal_min || null },
    timezone: r.timezone || "America/Halifax",
    hoursByDay: c.hours || {}, holidayOverrides: c.holiday_overrides || [],
    lunch: sh.lunch || { days: [], until_hour: 0 },
    /* shelf.location is what Restaurant details saves; shelf.lat/lon is the older copy that
       went stale when the restaurant moved (16.3 km instead of 2 km, Dec 22). */
    lat: sh.location && sh.location.lat != null ? Number(sh.location.lat) : sh.lat != null ? Number(sh.lat) : null,
    lon: sh.location && sh.location.lng != null ? Number(sh.location.lng) : sh.lon != null ? Number(sh.lon) : null,
    minimumDeliveryCents: c.minimum_order_cents || 0,
    taxRate: (c.tax_rate_bp || 0) / 10000, taxLabel: c.tax_label || "",
    taxKnown: typeof c.tax_rate_bp === "number" && ("tax_label" in c || c.tax_rate_bp > 0),   // a real 0% is a rate too; an old saved copy with 0 is not
    scheduleMaxDays: Number(sh.schedule_max_days) || 3,
    address: r.address || "", phoneDisplay: phone,
    phoneHref: phone ? "tel:" + phone.replace(/[^+0-9]/g,"") : "",
    logoUrl: safeImageUrl(c.logo_url), heroUrl: safeImageUrl(sh.hero_url), heroAlt: sh.hero_alt || "",
    colourTheme: c.colour_theme || {}, font: c.font || "",
    deliveryEnabled: c.delivery_enabled !== false,
    pickupEnabled: c.pickup_enabled !== false,
    story: sh.story || null, toggles: sh.toggles || {}, page: sh.page || {},
    searchChips: Array.isArray(sh.search_chips) ? sh.search_chips : [],
    groupNotes: sh.group_notes || {}, taxNumber: typeof sh.gst_hst === "string" ? sh.gst_hst.slice(0, 40) : "",
  };
  if (RESTAURANT.lunch.until_hour != null && RESTAURANT.lunch.untilHour == null)
    RESTAURANT.lunch.untilHour = RESTAURANT.lunch.until_hour;
  POSTAL_KM = RESTAURANT.deliveryZone.postalKm || {}; POSTAL_MIN = RESTAURANT.deliveryZone.postalMin;
  const optionsByItem = {};
  (shelf.options || []).forEach((o) => {
    (optionsByItem[o.item_id] = optionsByItem[o.item_id] || []).push({
      id: o.id, label: o.name, type: (o.max_picks || 1) > 1 ? "multi" : "single",
      required: !!o.required, max: o.max_picks || 1,
      defaultChoiceId: (() => { const ch=(o.choices||[]); /* Only spice has a safe middle. "Medium" is also a pizza size: it was added without asking (Noor, Dec 31). */
        const d=ch.findIndex(x=>x.default||(/spic|heat/i.test(o.name||"")&&/medium/i.test(x.name||x.label||""))); return d>=0 ? (ch[d].id||String(d)) : null; })(),
      choices: (o.choices || []).map((ch, idx) => ({
        id: ch.id || String(idx), label: ch.name || ch.label || "",
        priceCents: ch.price_cents || 0, bySize: ch.by_size || null, half: ch.half || "" })),
    });
  });
  const itemsByGroup = {};
  /* The server finds dishes by their menu code. One without a code cannot
     be ordered, so it is not offered (the restaurant app flags it). */
  (shelf.items || []).filter((i) => i.client_key).forEach((i) => {
    const offer = i.offer || {};
    (itemsByGroup[i.group_id] = itemsByGroup[i.group_id] || []).push({
      id: i.client_key, uuid: i.id, name: i.name,
      desc: i.description || "", priceCents: i.price_cents,
      image: safeImageUrl(i.photo_url), tags: i.tags || [],
      allergenTags: i.allergen_tags || [], soldOut: !i.in_stock,
      isOffer: !!i.is_offer, dealLabel: offer.label || "",
      badge: offer.badge || "", meta: offer.meta || "",
      upsell: !!offer.upsell, lunchWindow: !!offer.lunch_window,
      options: optionsByItem[i.id] || [],
    });
  });
  const groupOrder = (sh.page && Array.isArray(sh.page.groupOrder)) ? sh.page.groupOrder : [];
  const orderedGroups = [...(shelf.groups || [])].sort((a,b) => {
    const ia = groupOrder.indexOf(a.id), ib = groupOrder.indexOf(b.id);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
  MENU = orderedGroups.map((g) => ({
    id: g.id, title: g.name, layout: g.layout || "signature",
    note: (RESTAURANT.groupNotes || {})[g.name] || "",
    items: itemsByGroup[g.id] || [],
  })).filter((g) => g.items.length);
  contentLoaded = true;
  return true;
}
function applyEngineShelf() {
  if (!CD || !CD.getShelf) return false;
  return applyShelf(CD.getShelf());
}

/* ---------- state ---------- */
let scheduleTouched = false;
let savedWhen = null; /* checkout schedule kept across a reload */
const state = {
  fulfilment: "delivery",
  cart: [], // {key, itemId, name, unitCents, qty, detail}
  tipPercent: 15, tipChosen: false, /* preselected 15% in the summary; one tap to change/no tip (Noor Dec 17) */
  view: "menu",
  phoneVerified: false,
  verifiedPhoneDigits: "",
  whatsappChallengeId: null,
  whatsappPollToken: null,
  whatsappExpiresAt: null,
  when: "asap",
  justAddedUpsell: null,
  search: "",
  diet: "all",
  deliveryDistanceKm: null, // set from address suggestion / location
  deliveryDistanceEstimated: false,
  deliveryOutsideArea: false, /* postal prefix we do not serve (audit 1) */
  orderPlaced: false,
};
const $ = (id) => document.getElementById(id);
const money = (cents) => "$" + (cents / 100).toFixed(2);
/* On the menu a whole amount reads faster without its cents. */
const moneyShort = (cents) => cents % 100 ? money(cents) : "$" + cents / 100;
/* Escape ALL text rendered via innerHTML — kitchen notes, names, API labels.
   A note like <img onerror=...> must show as text, never run. */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
/* Display formatting: raw database values never reach the customer
   unformatted (+19025550142 -> (902) 555-0142, halal-option -> Halal option). */
function formatPhoneDisplay(phone) {
  const digits = String(phone || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10
    ? `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`
    : String(phone || "");
}
function formatTag(tag) {
  const text = String(tag || "").replace(/[-_]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}
const allItems = () => MENU.flatMap((s) => s.items.map((i) => ({ ...i, section: s.id, sectionTitle: s.title, sectionLayout: s.layout })));
const findItem = (id) => allItems().find((i) => i.id === id);
/* Shared platform engine (counterdoor-engine.js): orders/stock/pause
   sync with the restaurant app through the database. */
const CD = window.CounterDoorEngine || null;
/* Customer device storage is namespaced and expires (audit S8/M25).
   Legacy keys migrate once, then are removed. */
const LS = {
  cart: "counterdoor-customer-cart-v2", details: "counterdoor-customer-details-v2",
  lastOrder: "counterdoor-customer-last-order-v2",
  currentOrder: "counterdoor-customer-current-order-v2",
  msgSeenPrefix: "counterdoor-customer-msg-seen-",
};
const DAY_MS = 864e5;
function readStored(key, legacyKey, maxAgeMs) {
  try {
    let raw = localStorage.getItem(key);
    if (!raw && legacyKey) {
      raw = localStorage.getItem(legacyKey);
      if (raw) { localStorage.removeItem(legacyKey); }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "savedAt" in parsed && "data" in parsed) {
      if (maxAgeMs && Date.now() - parsed.savedAt > maxAgeMs) {
        localStorage.removeItem(key); return null;
      }
      return parsed.data;
    }
    /* Legacy unwrapped value: adopt it with a fresh expiry clock. */
    writeStored(key, parsed);
    return parsed;
  } catch (e) { return null; }
}
function writeStored(key, data) {
  try { localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data })); }
  catch (e) { /* storage optional */ }
}
function clearAllDeviceData() {
  if (CD && CD.clearDeviceData) CD.clearDeviceData();
  else {
    try {
      Object.keys(localStorage).filter((k) =>
        k.startsWith("counterdoor-") || k.startsWith("cd-cust-"))
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
  }
  try { window.dispatchEvent(new Event("counterdoor-device-cleared")); } catch (e) {}
}
let currentOrderId = (() => {
  const saved = readStored(LS.currentOrder, "counterdoor-current-order", 7 * DAY_MS);
  return typeof saved === "string" ? saved : (saved && saved.id) || null;
})();
const MAX_QTY = 20; // per line; larger orders should call the restaurant
/* Hours 11 a.m.–10 p.m. daily, checked against the real clock
   (audit 13: no static "Open now" at 2 a.m.). Owner hours come from
   the restaurant app in production. */

/* Restaurant wall-clock time, whatever timezone the customer's phone
   is set to (audit3 #1). Returns a Date whose local fields read as
   restaurant time; all hours/slot logic below uses it consistently. */
function restaurantNow(d) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: RESTAURANT.timezone,
    year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit",
    minute:"2-digit", second:"2-digit", hourCycle:"h23" }).formatToParts(d || new Date());
  const v = {}; parts.forEach((x) => { v[x.type] = Number(x.value); });
  return new Date(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second);
}
/* The reverse of restaurantNow: a Date whose local fields are restaurant wall time -> the real moment.
   Without it a phone set to another time zone scheduled the order hours off (self-found, Dec 22). */
function restaurantWallToInstant(w) {
  const guess = Date.UTC(w.getFullYear(), w.getMonth(), w.getDate(), w.getHours(), w.getMinutes(), w.getSeconds());
  const offsetAt = (ms) => { const r = restaurantNow(new Date(ms));
    return Date.UTC(r.getFullYear(), r.getMonth(), r.getDate(), r.getHours(), r.getMinutes(), r.getSeconds()) - ms; };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t); /* second pass settles daylight-saving edges */
  return new Date(t);
}
/* The opening the restaurant is in right now: today's, or last night's when it runs past midnight. A day that closes at 2 a.m. is open
   until 2 a.m. the next morning, and only then (problem list, Dec 31). The server uses the same rule. */
function openSession(d) {
  const now = d || restaurantNow(), h = now.getHours() + now.getMinutes() / 60, oc = openCloseHours(now);
  const closing = (x, add) => { const c = new Date(now); c.setDate(c.getDate() + add); c.setHours(Math.floor(x.close), Math.round((x.close % 1) * 60), 0, 0); return c; };
  if (oc && oc.always) return { oc, close: null };
  if (oc && h >= oc.open && (oc.close <= oc.open || h < oc.close)) return { oc, close: closing(oc, oc.close <= oc.open ? 1 : 0) };
  const before = new Date(now); before.setDate(before.getDate() - 1);
  const last = openCloseHours(before);
  return last && !last.always && last.close <= last.open && h < last.close ? { oc: last, close: closing(last, 0) } : null;
}
function isOpenNow(d) { return !!openSession(d); }
function lunchAvailable(d) {
  const now = d || restaurantNow(), day = now.getDay();
  return RESTAURANT.lunch.days.includes(day) && isOpenNow(now) && now.getHours() < RESTAURANT.lunch.untilHour;
}
/* Last ASAP order (audit3 #2): an ASAP order must still arrive before
   close. Delivery promise is 35-45 min, pickup 20 min, so ASAP stops
   that long before close; scheduling for tomorrow stays open. */
function lunchCountdownLabel() {
  const now = restaurantNow();
  const end = new Date(now); end.setHours(RESTAURANT.lunch.untilHour, 0, 0, 0);
  const mins = Math.max(0, Math.round((end - now) / 60000));
  if (mins > 60) return `Lunch, until ${timeLabel(end)}`; /* the long countdown was cut off on phones */
  return `Lunch, ends in ${mins} min`;
}
function asapProblem(now) {
  now = now || restaurantNow();
  if (CD && CD.isPaused()) return "We are temporarily not taking ASAP orders — schedule for later, or check back soon.";
  if (!isOpenNow(now)) return closedStatusText(now);
  const promise = state.fulfilment === "pickup" ? RESTAURANT.pickupMinutes : RESTAURANT.deliveryMinutes[1];
  const { oc, close } = openSession(now);
  if (!close) return "";
  if (now.getTime() + promise * 60000 > close.getTime())
    return `Too late for as-soon-as-possible tonight \u2014 we close at ${oc.closeLabel} and ${state.fulfilment} takes about ${promise} minutes. Schedule for tomorrow instead.`;
  return "";
}
/* Closed-hours flow (Noor, Dec 17 ~4 a.m.): closed must never dead-end
   the customer. Menu stays browsable and dishes stay addable while
   closed; checkout forces Schedule-for-later with the earliest real
   slot (next opening + prep). Time-window items (Lunch Special) are
   judged against the ORDER time (ASAP = now, scheduled = chosen slot),
   not against the moment of adding — so lunch can be added at night
   for a weekday-lunch schedule, and is only blocked, with a plain
   explanation, if the chosen order time is outside its window. */
function prepMinutes() { return state.fulfilment === "pickup" ? RESTAURANT.pickupMinutes : RESTAURANT.deliveryMinutes[0]; }
function nextOpening(from) {
  const now = from || restaurantNow();
  for (let add = 0; add < 60; add++) { /* past a long holiday; null when the restaurant never opens */
    const day = new Date(now); day.setDate(day.getDate() + add);
    const oc = openCloseHours(day); if (!oc) continue;
    const open = new Date(day); open.setHours(Math.floor(oc.open), Math.round((oc.open % 1) * 60), 0, 0);
    if (open > now) return open;
  }
  return null;
}
function dayLabel(date, now) {
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((start(date) - start(now || restaurantNow())) / 864e5);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return date.toLocaleDateString("en-CA", days > 6 ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "long" });
}
function timeLabel(date) {
  return date.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })
    .replace(/\s?a\.m\./i, " a.m.").replace(/\s?p\.m\./i, " p.m.");
}
function closedStatusText(now) {
  const opens = nextOpening(now);
  if (!opens) return "Closed, no opening time yet";
  return `Closed now \u00b7 Opens ${dayLabel(opens, now)} ${timeLabel(opens)}`;
}
function earliestValidSchedule(now) {
  now = now || restaurantNow();
  const after = (d) => new Date((nextOpening(d) || new Date(d.getTime() + 366 * 864e5)).getTime() + prepMinutes() * 60000);
  if (!isOpenNow(now)) return after(now);
  const soon = new Date(now.getTime() + 30 * 60000);
  return isOpenNow(soon) ? soon : after(soon);
}
function defaultScheduleSlot(now) {
  now = now || restaurantNow();
  if (!isOpenNow(now)) return earliestValidSchedule(now);
  const slot = new Date(now.getTime() + 45 * 60000);
  slot.setMinutes(Math.ceil(slot.getMinutes() / 15) * 15, 0, 0);
  return isOpenNow(slot) ? slot : earliestValidSchedule(now);
}
/* Available slots ONLY (Noor, Dec 17): scheduling is a choice among
   real available times, never a free datetime picker. A slot is offered
   only if it is >= opening + prep/lead time, while open (last slot
   before close), within the schedule horizon, and — when the cart has a
   time-window item — inside that item's window. E.g. opens 11 a.m. +
   35 min delivery prep: first slot 11:45 a.m.; 9 a.m. is never offered. */
function availableScheduleSlots(now) {
  now = now || restaurantNow();
  const bound = earliestValidSchedule(now);
  const slot = new Date(bound);
  slot.setSeconds(0, 0);
  if (slot < bound) slot.setMinutes(slot.getMinutes() + 1); /* at 2:45:30 the first time is 3:30, not 3:15 */
  slot.setMinutes(Math.ceil(slot.getMinutes() / 15) * 15);
  const max = new Date(now.getTime() + RESTAURANT.scheduleMaxDays * 864e5);
  const lunchInCart = state.cart.some((l) => { const it = findItem(l.itemId); return it && it.lunchWindow; });
  const slots = [];
  while (slot <= max) {
    if (isOpenNow(slot) && (!lunchInCart || lunchAvailable(slot)))
      slots.push(new Date(slot));
    slot.setMinutes(slot.getMinutes() + 15);
  }
  return slots;
}
const firstTime = () => availableScheduleSlots()[0];
let scheduleOptionsSig = "";
function buildScheduleOptions() {
  const input = $("scheduleInput"); if (!input) return;
  const now = restaurantNow();
  const slots = availableScheduleSlots(now);
  const sig = [state.fulfilment, state.cart.some((l) => { const it = findItem(l.itemId); return it && it.lunchWindow; }),
    slots.length, slots[0] && fmtLocalInput(slots[0])].join("|");
  if (sig === scheduleOptionsSig && input.options.length) return;
  scheduleOptionsSig = sig;
  const previous = input.value;
  const groups = new Map();
  for (const slot of slots) {
    const label = `${dayLabel(slot, now)} ${slot.toLocaleDateString("en-CA", { month: "short", day: "numeric" })}`;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(slot);
  }
  /* Day and time are two fields (Muse #8): one long list showed only the time once picked. */
  scheduleGroups = [...groups.entries()];
  const dayEl = $("scheduleDay");
  const values = slots.map(fmtLocalInput);
  const keep = scheduleTouched && values.includes(previous) ? previous : (values[0] || "");
  const dayIdx = Math.max(0, scheduleGroups.findIndex(([, ds]) => ds.some((x) => fmtLocalInput(x) === keep)));
  if (dayEl) dayEl.innerHTML = scheduleGroups.map(([label], i) =>
    `<option value="${i}">${esc(label[0].toUpperCase() + label.slice(1))}</option>`).join("");
  if (dayEl) dayEl.value = String(dayIdx);
  fillScheduleTimes(dayIdx, keep);
  /* A slot we picked for the customer is never shown as a mistake. */
  if (!scheduleTouched && input.value) setFieldError(input, $("scheduleError"), "");
}
let scheduleGroups = [];
function fillScheduleTimes(dayIdx, want) {
  const input = $("scheduleInput"), g = scheduleGroups[dayIdx];
  if (!input) return;
  const daySlots = g ? g[1] : [];
  input.innerHTML = daySlots.map((slot) =>
    `<option value="${fmtLocalInput(slot)}">${esc(timeLabel(slot))}</option>`).join("");
  const vals = daySlots.map(fmtLocalInput);
  input.value = vals.includes(want) ? want : (vals[0] || "");
}
$("scheduleDay") && $("scheduleDay").addEventListener("change", (e) => {
  /* Same time on the new day when it is open then, else that day's first time. */
  const cur = $("scheduleInput").value, hhmm = cur ? cur.slice(11, 16) : "";
  const g = scheduleGroups[Number(e.target.value)];
  const same = g && g[1].map(fmtLocalInput).find((v) => v.slice(11, 16) === hhmm);
  fillScheduleTimes(Number(e.target.value), same || "");
  $("scheduleInput").dispatchEvent(new Event("change", { bubbles: true }));
});
function scheduleDate() {
  const v = $("scheduleInput") && $("scheduleInput").value;
  const d = v ? new Date(v) : null;
  return d && !isNaN(d) ? d : null;
}
function effectiveOrderTime() {
  return state.when === "scheduled" ? (scheduleDate() || defaultScheduleSlot()) : restaurantNow();
}
function lunchProblem() {
  if (!state.cart.some((l) => { const it = findItem(l.itemId); return it && it.lunchWindow; })) return "";
  if (lunchAvailable(effectiveOrderTime())) return "";
  const item = state.cart.map((l) => findItem(l.itemId)).find((i) => i && i.lunchWindow);
  const name = item ? item.name : "That item";
  return state.when === "scheduled"
    ? `${name} is only available in its lunch window — pick a weekday lunch time, or remove it from your cart.`
    : `${name} is only available in its lunch window — schedule it for a weekday lunch, or remove it from your cart.`;
}
function updateLunchWarning() {
  const el = $("lunchWarning"); if (!el) return;
  const msg = lunchProblem();
  el.hidden = !msg; el.textContent = msg;
}
function updateWhenUI() {
  const open = isOpenNow();
  const problem = asapProblem();
  const asap = document.querySelector('[data-when="asap"]');
  if (asap) {
    asap.disabled = !!problem;
    asap.setAttribute("aria-disabled", String(!!problem));
    asap.title = problem;
  }
  const note = $("whenNote");
  if (note) note.textContent = problem
    ? (open ? `${problem} Scheduled orders are paid now.`
      : `${closedStatusText().replace(/\.$/, "")}. ${firstTime() ? "Schedule for later — paid now." : "You cannot order right now."}`)
    : (state.when === "scheduled" ? "Scheduled orders are paid now."
      : "");
  buildScheduleOptions();
  const hint = $("scheduleHint");
  const firstSlot = availableScheduleSlots()[0];
  if (hint && firstSlot) hint.textContent =
    `Only available times \u00b7 earliest ${dayLabel(firstSlot)} ${timeLabel(firstSlot)} \u00b7 today and the next ${RESTAURANT.scheduleMaxDays} days`;
  updateLunchWarning();
}
function refreshOpenState() {
  const strip = $("timePromise");
  /* Times live in the Delivery/Pickup toggle; the promise line does
     not repeat them (audit D4). */
  if (strip) strip.textContent = !contentLoaded ? "" : isOpenNow()
    ? (asapProblem() ? "The kitchen is winding down. You can still schedule an order for tomorrow." : "")
    : "";
  const open = isOpenNow();
  const ocNow = (openSession() || {}).oc;
  /* Before the restaurant's real data arrives, say nothing about hours (Muse, Dec 22:
     the empty placeholder read as "Closed"). */
  const status = !contentLoaded ? (CD && CD.status().lastError ? "" : "Loading") : open ? (ocNow && ocNow.always ? "Open 24 hours" : `Open until ${ocNow ? ocNow.closeLabel : ""}`) : closedStatusText();
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  set("statusText", status);
  const dot = $("statusDot"); if (dot) dot.classList.toggle("closed", contentLoaded && !open);
  const badge = $("openBadge"); if (badge) { badge.classList.toggle("is-closed", !open); badge.hidden = contentLoaded && open; } /* open is the normal case, only closed needs saying */
  const cartNote = $("cartClosedNote");
  if (cartNote) {
    cartNote.hidden = open;
    if (!open) cartNote.textContent =
      `${closedStatusText().replace(/\.$/, "")}. ${availableScheduleSlots().length ? "Checkout will schedule this order." : "You cannot order right now."}`;
  }
  /* The time stands on the button that is picked. */
  document.querySelectorAll("[data-fulfilment-time]").forEach((el) => {
    el.textContent = !contentLoaded || !open || el.dataset.fulfilmentTime !== state.fulfilment ? ""
      : `${el.dataset.fulfilmentTime === "pickup" ? RESTAURANT.pickupMinutes : RESTAURANT.deliveryMinutes[0]} min`;
  });
  const min = state.fulfilment === "pickup" ? `${RESTAURANT.pickupMinutes} min` : `${RESTAURANT.deliveryMinutes[0]} to ${RESTAURANT.deliveryMinutes[1]} min`;
  set("whenNow", asapProblem() ? "Not possible right now" : min);
  set("cartFor", contentLoaded ? `${RESTAURANT.name} \u00b7 ${state.fulfilment === "pickup" ? "Pickup" : "Delivery"}, ${open ? min : "for later"}` : "");
  /* Closed forces Schedule for later. If the page chose that by itself (the
     hours were not loaded yet, or it closed and reopened) and ASAP works
     now, go back to it. A customer's own choice is never changed. */
  if (asapProblem() && state.when !== "scheduled") { setWhen("scheduled"); state.autoScheduled = true; }
  else if (!asapProblem() && state.when === "scheduled" && state.autoScheduled) setWhen("asap");
  else updateWhenUI();
}
function itemUnavailable(item) {
  /* Only sold-out blocks adding. Closed / lunch-window are order-time
     rules enforced at checkout (see lunchProblem + setWhen). */
  return item.soldOut ? "soldout" : "";
}

/* ---------- menu rendering ---------- */
/* A section's round picture: a photo of one of its own dishes, or a drawing of its food. */
function sectionPicture(sec, drawn) {
  const shot = drawn ? null : sec.items.find((i) => i.image && !i.soldOut);
  if (shot) return `<img src="${esc(shot.image.startsWith("images/") ? shot.image.replace(/\.jpg$/, "-320.jpg") : shot.image)}" alt="" width="62" height="62" loading="lazy" decoding="async">`;
  let kind = foodKind(sec.title, "", "");
  if (kind === "cover" || kind === "snack") { const n = {}; sec.items.forEach((i) => { const k = foodKind(i.name, sec.title, i.desc); if (k !== "cover") n[k] = (n[k] || 0) + 1; }); kind = Object.keys(n).sort((a, b) => n[b] - n[a])[0] || kind; }
  return foodArt(kind);
}
function renderCategories() {
  $("categoryNav").innerHTML = MENU.map((s, i) =>
    `<a class="category-link${i === 0 ? " is-active" : ""}" href="#section-${esc(s.id)}" data-section="${esc(s.id)}"${i === 0 ? ' aria-current="true"' : ""}><span class="category-pic">${sectionPicture(s)}</span><span class="category-name">${esc(s.title)}</span></a>`).join("");
}
let sectionObserver = null;
/* Everything pinned to the top of the menu right now: the header (when the
   owner shows it) plus the category tabs, which are a side list on wide screens. */
function headerHeight() {
  const h = document.querySelector(".site-header");
  return h && !h.hidden ? h.offsetHeight : 0;
}
function stickyHeight() {
  return headerHeight() + (matchMedia("(min-width:960px)").matches ? 0 : $("categoryNav").offsetHeight);
}
function setActiveSection(id) {
  const nav = $("categoryNav");
  document.querySelectorAll(".category-link").forEach((link) => {
    const active = link.dataset.section === id;
    link.classList.toggle("is-active", active);
    if (active) {
      link.setAttribute("aria-current", "true");
      /* Scroll ONLY the tab bar horizontally. scrollIntoView here could drag
         the whole page vertically and made the bar feel unsteady (Noor). */
      const left = link.offsetLeft, right = left + link.offsetWidth;
      if (left < nav.scrollLeft + 12) nav.scrollTo({ left: Math.max(0, left - 12), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      else if (right > nav.scrollLeft + nav.clientWidth - 12)
        nav.scrollTo({ left: right - nav.clientWidth + 12, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } else link.removeAttribute("aria-current");
  });
}
function observeSections() {
  if (sectionObserver) sectionObserver.disconnect();
  if (!("IntersectionObserver" in window)) return;
  sectionObserver = new IntersectionObserver(() => {
    /* The section being read is the first one that still reaches below the tabs. */
    const line = stickyHeight() + 40, now = [...document.querySelectorAll(".menu-section")].find((s) => s.getBoundingClientRect().bottom > line);
    if (now) setActiveSection(now.id.replace("section-", ""));
  }, { rootMargin: `-${stickyHeight() + 40}px 0px -40% 0px`, threshold: 0 });
  document.querySelectorAll(".menu-section").forEach((s) => sectionObserver.observe(s));
}
function announce(message) { const el = $("liveStatus"); if (el) el.textContent = message; }
/* One quiet visible toast for moments that need eyes on them: a
   default spice was chosen for you, a dish is sold out, a line was
   removed (with Undo). Routine adds still just update the cart bar. */
let toastTimer = null, toastAction = null;
function showToast(message, actionLabel, actionFn) {
  announce(message);
  const toast = $("visibleToast"); if (!toast) return;
  $("visibleToastText").textContent = message;
  const btn = $("visibleToastAction");
  toastAction = actionFn || null;
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || "";
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; toastAction = null; }, 5000);
}
document.addEventListener("click", (e) => {
  if (e.target.id === "visibleToastAction" && toastAction) {
    const fn = toastAction; toastAction = null;
    $("visibleToast").hidden = true; fn();
  }
});
/* Floating labels: placeholder explains the empty field; the mini
   label appears on the border once it has a value. Sync covers
   typing, autofill, restored details, and programmatic fills. */
function syncFloatLabels(root) {
  (root || document).querySelectorAll(".float-field").forEach((field) => {
    const input = field.querySelector("input, select");
    if (input) field.classList.toggle("has-value", !!input.value);
  });
}
/* No photo means NO photo: never borrow another dish's or the hero
   image. A failed photo becomes a clean placeholder tile. */
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!img || img.tagName !== "IMG") return;
  const pic = img.closest(".category-pic"), link = pic && pic.closest("[data-section]"), sec = link && MENU.find((x) => String(x.id) === link.dataset.section);
  if (sec) { pic.innerHTML = sectionPicture(sec, true); return; }
  if (img.closest("#itemModalPhoto") && modalItem) { $("itemModalPhoto").innerHTML = foodArt(foodKind(modalItem.name, sectionTitleOf(modalItem), modalItem.desc)); $("itemModal").classList.add("no-photo"); return; }
  if (!img.closest("#menuSections")) return;
  const wrap = img.closest(".item-photo");
  if (wrap) { const it = findItem((wrap.closest("[data-item]") || { dataset: {} }).dataset.item) || { name: img.alt || "" }; wrap.innerHTML = foodArt(foodKind(it.name, it.sectionTitle, it.desc)); const row = wrap.closest(".menu-item"); if (row) row.classList.add("no-photo"); }
}, true);
document.addEventListener("input", (e) => {
  const field = e.target.closest && e.target.closest(".float-field");
  if (field) field.classList.toggle("has-value", !!e.target.value);
});
document.addEventListener("focusout", () => syncFloatLabels());
/* Checkout step numbers follow the visible panels (pickup hides
   delivery + tip, so numbers never skip). Summary is not a step. */
function renumberSteps() { /* Noor: no numbered decoration — cards complete one by one */ }
function highlight(text) {
  const tokens = searchNorm(state.search).split(/\s+/).filter(Boolean);
  if (!tokens.length) return esc(text);
  const lower = text.toLowerCase();
  let out = "", i = 0;
  while (i < text.length) {
    let hit = null;
    for (const t of tokens) if (lower.startsWith(t, i) && (!hit || t.length > hit.length)) hit = t;
    if (hit) { out += "<mark>" + esc(text.slice(i, i + hit.length)) + "</mark>"; i += hit.length; }
    else { out += esc(text[i]); i += 1; }
  }
  return out;
}
function photoPlaceholder(name) {
  return `<span class="photo-placeholder" aria-hidden="true">${esc((name || "·").trim().slice(0, 1).toUpperCase())}</span>`;
}
const hasChoices = (item) => !!(item.options && item.options.length);
/* The group that sets the price: its choices show the full price of the dish ("Small $14.00"), not "+$3.00". */
const isSizeGroup = (g) => g.type === "single" && g.required && /size/i.test(g.label);
const pricedSize = (item) => (item.options || []).find((g) => isSizeGroup(g) && new Set(g.choices.map((c) => c.priceCents)).size > 1);
const isHalves = (item) => (item.options || []).some((g) => g.choices.some((c) => c.half));
const isWhole = (c) => c % 100 === 0;
function priceShort(item) {
  const g = pricedSize(item), low = item.priceCents + (g ? Math.min(...g.choices.map((c) => c.priceCents)) : 0);
  return (g || isHalves(item) ? "from " : "") + (isWhole(low) ? moneyShort(low) : money(low));
}
function priceFrom(item) {
  const g = pricedSize(item), low = item.priceCents + (g ? Math.min(...g.choices.map((c) => c.priceCents)) : 0);
  return (g || isHalves(item) ? "From " : "") + money(low);
}
function itemQty(itemId) {
  return state.cart.filter((l) => l.itemId === itemId).reduce((n, l) => n + l.qty, 0);
}
function addControl(item) {
  const un = itemUnavailable(item);
  if (un === "soldout") return `<button type="button" class="add-button is-sold-out" data-add="${esc(item.id)}" aria-disabled="true" aria-label="${esc(item.name)} is sold out"><span>Sold out</span></button>`;
  const qty = itemQty(item.id);
  if (qty > 0) return `<span class="row-stepper" role="group" aria-label="${esc(item.name)} quantity in cart">
      <button type="button" data-row-dec="${esc(item.id)}" aria-label="Remove one ${esc(item.name)}">&minus;</button>
      <span aria-live="polite">${qty}</span>
      <button type="button" data-row-inc="${esc(item.id)}" aria-label="Add one more ${esc(item.name)}">+</button>
    </span>`;
  return `<button type="button" class="add-button" data-add="${esc(item.id)}" aria-label="${hasChoices(item) ? `Choose options for ${esc(item.name)}` : `Add ${esc(item.name)} to cart`}">
      <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
    </button>`;
}
function renderAddControls() {
  document.querySelectorAll("[data-add-wrap]").forEach((wrap) => {
    const item = findItem(wrap.dataset.addWrap);
    if (item) wrap.innerHTML = addControl(item);
  });
}
const sectionTitleOf = (item) => (MENU.find((s) => s.items.some((i) => i.id === item.id)) || {}).title || "";
function photoTag(item, sizes, eager) {
  const photo = item.image || "";
  if (!photo) return foodArt(foodKind(item.name, item.sectionTitle || sectionTitleOf(item), item.desc));
  const local = photo.startsWith("images/");
  return `<img src="${esc(photo)}"${local || /\/duo-[^/]+\.jpg$/.test(photo) ? ` srcset="${esc(photo.replace(/\.jpg$/, "-320.jpg"))} 320w, ${esc(photo)} 480w"` : ""} sizes="${sizes}" alt="${esc(item.name)}" loading="${eager ? "eager" : "lazy"}" decoding="async" width="320" height="320">`;
}
const SHAPE_SIZES = { deal: "200px", card: "(min-width: 700px) 240px, 180px", row: "72px" };
function itemCard(item, isDeal, shape) {
  const kind = isDeal ? "deal" : shape || "row";
  const offerLabel = item.dealLabel || (item.isOffer ? (item.badge || "Deal") : "");
  /* One deal label only. The contents of a deal live in its detail view. */
  const label = offerLabel
    ? (item.lunchWindow && lunchAvailable() ? lunchCountdownLabel() : offerLabel)
    : item.badge || "";
  /* The menu shows a picture, the name and the price. Everything else is on the dish itself (Noor, Dec 31). */
  return `<article class="menu-item is-${kind}${item.soldOut ? " sold-out" : ""}${item.image ? "" : " no-photo"}" data-item="${esc(item.id)}" tabindex="0" aria-label="${esc(item.name)}, ${priceFrom(item)}${item.soldOut ? ", sold out" : ". Open for details."}">
    <div class="item-photo">${photoTag(item, SHAPE_SIZES[kind], kind === "deal")}</div>
    <div class="item-body">
      <h3 class="item-name">${highlight(item.name)}</h3>
      <p class="item-facts">${item.soldOut ? "Sold out" : `<span class="item-price">${priceShort(item)}</span>${label ? ` <span class="deal-label">${esc(label)}</span>` : ""}`}</p>
    </div>
    <div class="add-wrap" data-add-wrap="${esc(item.id)}">${addControl(item)}</div>
  </article>`;
}
/* Big photo cards when most dishes of the section have a photo, else a row each. Food we have no drawing for gets no pictures at all. */
function sectionShape(section, searching) {
  if (searching) return "row";
  const has = section.items.filter((i) => i.image).length, n = section.items.length;
  if (n > 1 && has / n >= .6) return "card";
  return !has && section.items.filter((i) => foodKind(i.name, section.title, i.desc) === "cover").length > n / 2 ? "row is-plain" : "row";
}
const searchNorm = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function renderMenu() {
  /* The time-promise + diet/large-text row has ONE permanent home in
     the page, above the category tabs and outside #menuSections.
     It is never moved between sections: relocating it on filter
     made the buttons jump around the screen and could bury the row
     under Recommended/Mains (Noor, Dec 18). Filtering only changes
     the sections below it, so the controls stay exactly in place. */
  if (!contentLoaded && unknownRestaurant) {
    missingNow();
    return;
  }
  if (!contentLoaded && navigator.onLine && !(CD && CD.status().lastError)) { /* still on its way: not a failure yet */
    if (!$("menuSections").querySelector(".menu-skeleton"))
      $("menuSections").innerHTML = '<div class="menu-skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
    $("menuSections").setAttribute("aria-busy", "true");
    $("searchEmpty").hidden = true;
    return;
  }
  if (!contentLoaded) {
    $("menuSections").innerHTML = `<div class="empty-state empty-panel"><p><strong>The menu did not load.</strong></p><p>Check your internet, then press Try again at the top.</p></div>`;
    $("menuSections").removeAttribute("aria-busy");
    $("searchEmpty").hidden = true;
    return;
  }
  const tokens = searchNorm(state.search).split(/\s+/).filter(Boolean);
  const q = tokens.join(" ");
  let visible = 0;
  const seen = new Set(); /* search shows each dish once, not per section */
  $("categoryNav").hidden = !!q; /* tabs are meaningless mid-search */
  $("menuSections").innerHTML = MENU.map((section) => {
    const items = section.items.filter((i) => {
      if (!q) return true;
      if (seen.has(i.id)) return false;
      /* Dish name/desc/tags only: option labels ("Extra chicken") must
         not pull vegetarian dishes into a "chicken" search (audit3 #6). */
      const hay = searchNorm(i.name + " " + i.desc + " " + (i.tags || []).join(" "));
      const ok = tokens.every((t) => hay.includes(t));
      if (ok) seen.add(i.id);
      return ok;
    });
    const stocked = items.filter((i) => !(i.isOffer && i.soldOut));
    const dietItems = stocked.filter((i) => {
      if (state.diet === "vegetarian") return (i.tags || []).some((t) => /vegetarian|vegan/i.test(t));
      if (state.diet === "vegan") return (i.tags || []).some((t) => /vegan/i.test(t));
      if (state.diet === "no-spice") return !(i.tags || []).some((t) => /spicy/i.test(t));
      return true;
    });
    visible += dietItems.length;
    if (!dietItems.length) return "";
    /* Deal cards key off the group layout / item is_offer flag from the
       database — never hard-coded section ids, which DB group UUIDs
       never match. */
    const sectionIsDeals = /deal|offer/i.test(section.layout || "") ||
      (section.items.length > 0 && section.items.every((i) => i.isOffer));
    return `<section class="menu-section" id="section-${esc(section.id)}">
      <h2>${esc(section.title)}</h2>
      <div class="menu-grid ${sectionIsDeals && !q ? "deals-row" : "grid-" + sectionShape(section, q)}">${dietItems.map((i) => itemCard(i, !q && sectionIsDeals, sectionShape(section, q).split(" ")[0])).join("")}</div>
    </section>`;
  }).join("");
  if (!q && state.diet === "all" && RESTAURANT.story && RESTAURANT.toggles.chef !== false) {
    const anchor = MENU[2] ? $("section-" + MENU[2].id) : null;
    if (anchor) anchor.insertAdjacentHTML("afterend",
      `<section class="story-card"><h2>${esc(RESTAURANT.story.title || "")}</h2><p>${esc(RESTAURANT.story.body || "")}</p></section>`);
  }
  /* Category tab must name a section that is actually on screen:
     filtering Deals away must not leave "Deals" highlighted above
     Recommended. */
  const renderedSections = document.querySelectorAll("#menuSections .menu-section");
  const activeLink = document.querySelector(".category-link.is-active");
  if (renderedSections.length && (!activeLink ||
      !document.getElementById("section-" + activeLink.dataset.section)))
    setActiveSection(renderedSections[0].id.replace("section-", ""));
  $("searchEmpty").hidden = visible > 0;
  $("searchClear").hidden = !q;
  if (visible === 0) $("categoryNav").hidden = true; /* no stale active tab over an empty menu */
  const dietLabel = { vegetarian: "vegetarian", vegan: "vegan", "no-spice": "no-spice" }[state.diet] || "";
  if (visible === 0) {
    /* Name the actual cause (audit B6): filter, search, or both. */
    $("searchEmptyTitle").textContent = q && dietLabel
      ? `No ${dietLabel} dishes match "${state.search.trim()}".`
      : dietLabel ? `No ${dietLabel} dishes right now.`
      : q ? "No items match your search." : "The menu is not ready yet.";
    $("searchEmptyText").textContent = dietLabel && !q
      ? "Clear the filter to see the full menu."
      : !q ? "Please call the restaurant, or come back later."
      : "Try a popular dish, or browse the full menu.";
    $("searchSuggestions").hidden = !q;
    $("clearSearchButton").hidden = !q && !dietLabel;
    $("clearSearchButton").textContent = q && dietLabel ? "Clear search and filter"
      : dietLabel ? "Clear filter" : "Show full menu";
  }
  const status = $("searchStatus");
  status.hidden = !q && !dietLabel;
  if (q || dietLabel)
    status.textContent = (visible === 1 ? "1 item found" : `${visible} items found`) +
      (dietLabel ? ` \u00b7 ${dietLabel[0].toUpperCase() + dietLabel.slice(1)} filter on` : "");
  $("menuSections").removeAttribute("aria-busy");
  $("dietToggle").hidden = !allItems().some((i) => (i.tags || []).some((t) => /vegetarian|vegan|spic/i.test(t)));
  observeSections();
}

/* ---------- cart ---------- */
function deliveryFeeForKm(km) {
  if (km == null || !isFinite(km)) return null;
  /* Rounded first: 4.1 - 1.1 is not exactly 3 in floating point, and that would add a kilometre. */
  const extraKm = Math.max(0, Math.ceil(Math.round((km - RESTAURANT.deliveryIncludedKm) * 100) / 100));
  return RESTAURANT.deliveryBaseFeeCents + extraKm * RESTAURANT.deliveryPerKmCents;
}
/* Same as the server's cd_delivery_offer_cents: the biggest offer that applies, never more than the fee. */
function deliveryOfferCents(km, foodCents, feeCents) {
  const o = RESTAURANT.deliveryOffers || {}, n = (v) => (v == null || v === "" || !isFinite(Number(v)) ? null : Number(v));
  const within = n(o.free_within_km), over = n(o.free_over_cents), off = n(o.off_cents);
  const best = Math.max(within > 0 && km != null && km <= within ? feeCents : 0,
    over > 0 && foodCents >= over ? feeCents : 0, off > 0 ? off : 0);
  return Math.min(Math.max(feeCents, 0), best);
}
function deliveryHow(km, full, off) {
  const inc = RESTAURANT.deliveryIncludedKm, extra = Math.max(0, Math.ceil(Math.round((km - inc) * 100) / 100)), per = RESTAURANT.deliveryPerKmCents;
  const parts = [`${money(RESTAURANT.deliveryBaseFeeCents)} for the first ${inc} km`];
  if (extra && per) parts.push(`${money(extra * per)} for ${extra} km more`);
  return parts.join(" + ") + (off ? `, less ${money(off)} paid by the restaurant` : "") + ".";
}
function deliveryOfferText(km, foodCents) {
  const o = RESTAURANT.deliveryOffers || {};
  if (Number(o.free_within_km) > 0 && km != null && km <= Number(o.free_within_km)) return `Free delivery within ${Number(o.free_within_km)} km`;
  if (Number(o.free_over_cents) > 0 && foodCents >= Number(o.free_over_cents)) return `Free delivery over ${money(Number(o.free_over_cents))}`;
  if (Number(o.off_cents) > 0) return `${money(Number(o.off_cents))} off delivery`;
  return "";
}
function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371, rad = (d) => d * Math.PI / 180;
  const a = Math.sin(rad(lat2-lat1)/2)**2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2-lon1)/2)**2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
/* One distance for everyone (Noor, Dec 22: QFC282 paid $17 for delivery, the delivery company charged
   $20). Road estimate = straight line x 1.25, rounded the way the delivery side and the server round it. */
function roadKm(lat1, lon1, lat2, lon2) {
  const straight = Math.round(distanceKm(lat1, lon1, lat2, lon2) * 100); /* hundredths of a km */
  return Math.round(straight * 125 / 100) / 100;
}
/* A map point closer than the nearest edge of its postal area cannot be right, so the middle of the area counts. The server does the same sum. */
function pointKm(lat, lng, fsa) {
  const km = roadKm(RESTAURANT.lat, RESTAURANT.lon, lat, lng), area = Number(POSTAL_KM[fsa]);
  return area > 0 && km < (POSTAL_MIN ? Number(POSTAL_MIN[fsa]) || 0 : 0) ? area : km;
}
function feeText(km) {
  const full = deliveryFeeForKm(km), food = state.cart.reduce((sum, l) => sum + l.unitCents * l.qty, 0);
  const off = deliveryOfferCents(km, food, full);
  return money(full - off) + (off ? ` with the offer (was ${money(full)})` : "");
}
function setDeliveryDistance(km, estimated) {
  state.deliveryDistanceKm = km == null ? null : Math.round(km * 100) / 100;
  state.deliveryDistanceEstimated = !!estimated;
  if (km != null) state.deliveryOutsideArea = false;
  const note = $("areaNote");
  if (note) {
    if (state.deliveryDistanceKm == null)
      note.textContent = `Delivery fee depends on distance: ${money(RESTAURANT.deliveryBaseFeeCents)} covers the first ${RESTAURANT.deliveryIncludedKm} km, then ${money(RESTAURANT.deliveryPerKmCents)} per extra km. Enter your address to see your exact fee before you pay.`;
    else if (state.deliveryDistanceKm > RESTAURANT.deliveryZone.maxKm)
      note.textContent = `That address is about ${state.deliveryDistanceKm.toFixed(1)} km away, outside our delivery area. Choose pickup, or call us and we will see what we can do.`;
    else if (state.deliveryOutsideArea)
      note.textContent = "That postal code is outside our delivery area. Choose pickup, or call us and we will see what we can do.";
    else
      note.textContent = `About ${state.deliveryDistanceKm.toFixed(1)} km away${estimated ? " (estimated from postal code)" : ""} — delivery fee ${feeText(state.deliveryDistanceKm)}, shown in your total before you pay.`;
  }
  renderCart();
}
/* Zone distances come from restaurant config (setup/database in
   production). Exact address distance is geocoded server-side there;
   this estimates from the configured zone only. */
function estimateFromPostal() {
  if (state.deliveryDistanceKm != null && !state.deliveryDistanceEstimated) return;
  const postal = ($("postalInput").value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const addr = ($("addressInput").value || "").trim();
  const km = POSTAL_KM[postal.slice(0,3)];
  /* The server lists every postal area within about 130 km, so a code that is not there is outside the area we serve. */
  state.deliveryOutsideArea = postal.length >= 3 && km == null && Object.keys(POSTAL_KM).length > 0;
  if (addr && km != null) setDeliveryDistance(km, true);
  else if (state.deliveryDistanceEstimated) setDeliveryDistance(null, false);
  else renderCart();
}
function cartTotals() {
  const subtotal = state.cart.reduce((sum, l) => sum + l.unitCents * l.qty, 0);
  const feeKnown = state.fulfilment === "delivery" && state.deliveryDistanceKm != null &&
    state.deliveryDistanceKm <= RESTAURANT.deliveryZone.maxKm;
  const fullFee = state.fulfilment === "delivery" && subtotal > 0 && feeKnown
    ? deliveryFeeForKm(state.deliveryDistanceKm) : 0;
  const deliveryOff = fullFee ? deliveryOfferCents(state.deliveryDistanceKm, subtotal, fullFee) : 0;
  const deliveryFee = fullFee - deliveryOff;
  const tax = Math.round((subtotal + deliveryFee) * RESTAURANT.taxRate);
  const tipOn = state.fulfilment === "delivery" || (CD && CD.getConfig().pickupTipEnabled);
  const tip = tipOn && (state.fulfilment === "delivery" || state.tipChosen) ? Math.round(subtotal * state.tipPercent / 100) : 0;
  return { subtotal, deliveryFee, deliveryFullFee: fullFee, deliveryOff, deliveryFeeKnown: feeKnown, tax, tip, total: subtotal + deliveryFee + tax + tip,
           count: state.cart.reduce((n, l) => n + l.qty, 0) };
}
/* Money config sanity (Noor, Dec 18: checkout showed Delivery $0.00 /
   Tax (15% HST) $0.00 from a zeroed/stale config). A missing tax
   rate, or an all-zero delivery formula, is never shown as a
   real $0.00: totals say "Updating…" and a fresh shelf is fetched.
   Returning customers with a cached old shelf self-heal on the poll /
   this forced refresh — no manual cache clear. */
function moneyConfigReady() {
  if (!contentLoaded) return false;
  if (!RESTAURANT.taxKnown) return false;
  if (state.fulfilment === "delivery" && RESTAURANT.deliveryEnabled &&
      !(RESTAURANT.deliveryBaseFeeCents > 0 || RESTAURANT.deliveryPerKmCents > 0))
    return false;
  return true;
}
let lastConfigRefreshAt = 0;
/* Time-bound the guard (Noor Dec 18 21:56: "Updating..." forever).
   After 10s of bad money config the summary stops pretending and
   says prices aren't loading, with the Pay button as Try again. */
let moneyBadSince = 0;
function moneyConfigStuck() {
  if (moneyConfigReady()) { moneyBadSince = 0; return false; }
  if (!contentLoaded) return false;
  if (!moneyBadSince) {
    moneyBadSince = Date.now();
    setTimeout(() => { if (!moneyConfigReady()) renderCart(); }, 10500);
  }
  return Date.now() - moneyBadSince > 10000;
}
function refreshMoneyConfig() {
  if (!CD || !CD.syncNow) return Promise.resolve();
  const now = Date.now();
  if (now - lastConfigRefreshAt < 8000) return Promise.resolve();
  lastConfigRefreshAt = now;
  return CD.syncNow().catch(() => {});
}
/* What the picked choices add, the same way the server works it out (cd_options_cents): a topping can cost more on a
   bigger size, and two pizza halves are charged once ("max" = the dearer half, "avg" = half of each). */
function choiceCents(c, labels) {
  const size = c.bySize && Object.keys(c.bySize).find((k) => labels.includes(k));
  return size != null ? Number(c.bySize[size]) || 0 : c.priceCents;
}
function optionsCents(item, labels) {
  let sum = 0; const max = [], avg = [];
  (item.options || []).forEach((g) => g.choices.forEach((c) => { if (!labels.includes(c.label)) return;
    const n = choiceCents(c, labels); if (c.half === "max") max.push(n); else if (c.half === "avg") avg.push(n); else sum += n; }));
  return sum + (max.length ? Math.max(...max) : 0) + (avg.length ? Math.ceil(avg.reduce((a, b) => a + b, 0) / avg.length) : 0);
}
/* A dish with its choices at today's prices; null when a choice is gone or a needed one is missing. */
function priceToday(item, detail) {
  const labels = String(detail || "").replace(/(^|, )Note: .*$/, "").split(", ").filter(Boolean);
  const cents = item.priceCents + optionsCents(item, labels);
  for (const group of item.options || []) {
    const hit = group.choices.filter((c) => labels.includes(c.label));
    if (group.required && !hit.length) return null;
    hit.forEach((c) => labels.splice(labels.indexOf(c.label), 1));
  }
  return labels.length ? null : cents;
}
/* ---------- notes: one for a dish, one for the whole order (Noor, Jan 1) ---------- */
const NOTE_RE = /(?:^|, )Note: (.*)$/;
const noteOf = (detail) => (String(detail || "").match(NOTE_RE) || [])[1] || "";
let noteEdit = null; /* { key, place, text } while a dish note is being typed */
function noteHtml(l, place) {
  const has = noteOf(l.detail);
  if (!noteTyping(l, place))
    return `<button type="button" class="text-button line-edit" data-note-line="${esc(l.key)}" data-place="${place}" aria-label="${has ? "Change the note for" : "Add a note for"} ${esc(l.name)}">${has ? "Change note" : "Add note"}</button>`;
  return "";
}
const noteTyping = (l, place) => !!noteEdit && noteEdit.key === l.key && noteEdit.place === place;
function noteBox(l, place) {
  return !noteTyping(l, place) ? "" : `<form class="line-note" data-note-form><input type="text" maxlength="120" enterkeyhint="done" autocomplete="off" aria-label="Note for ${esc(l.name)}" placeholder="No onions, extra sauce" value="${esc(noteEdit.text)}"><button type="submit" class="btn btn-secondary">Save</button></form>`;
}
function saveLineNote(text) {
  const l = noteEdit && state.cart.find((x) => x.key === noteEdit.key), at = noteEdit; noteEdit = null;
  if (!l) return renderCart();
  const base = String(l.detail || "").replace(NOTE_RE, ""), note = String(text || "").trim().slice(0, Math.max(0, Math.min(120, 590 - base.length)));
  const detail = [base, note ? "Note: " + note : ""].filter(Boolean).join(", "), key = l.itemId + "|" + detail, twin = state.cart.find((x) => x !== l && x.key === key);
  if (twin) { twin.qty = Math.min(MAX_QTY, twin.qty + l.qty); state.cart = state.cart.filter((x) => x !== l); } else Object.assign(l, { key, detail });
  renderCart(); announce(note ? "Note saved." : "Note removed.");
  const b = document.querySelector(`[data-note-line="${CSS.escape(key)}"][data-place="${at.place}"]`); if (b) b.focus({ preventScroll: true });
}
document.addEventListener("input", (e) => {
  if (e.target.closest("[data-note-form]") && noteEdit) noteEdit.text = e.target.value;
  if (e.target.matches(".order-note input")) { state.orderNote = e.target.value.slice(0, 200); document.querySelectorAll(".order-note input").forEach((x) => { if (x !== e.target) x.value = state.orderNote; }); drawOrderNote(); saveCart(); }
});
document.addEventListener("submit", (e) => { if (!e.target.matches("[data-note-form]")) return; e.preventDefault(); saveLineNote(e.target.querySelector("input").value); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && noteEdit && e.target.closest("[data-note-form]")) { e.stopPropagation(); noteEdit = null; renderCart(); } });
/* Leaving the box keeps what was typed: nobody should lose a note because they did not see Save. */
document.addEventListener("focusout", (e) => { const f = e.target.closest && e.target.closest("[data-note-form]"); if (!f || !noteEdit) return;
  const was = noteEdit; setTimeout(() => { if (noteEdit === was && !(document.activeElement && document.activeElement.closest("[data-note-form]"))) saveLineNote(was.text); }, 150); });
function drawOrderNote() { const p = $("summaryNote"); if (p) { const t = (state.orderNote || "").trim(); p.hidden = !t; p.textContent = "Note: " + t; } }
function addLine(item, qty, detail, unitCents) {
  const key = item.id + "|" + detail;
  const existing = state.cart.find((l) => l.key === key);
  if (existing) existing.qty = Math.min(MAX_QTY, existing.qty + qty);
  else state.cart.push({ key, itemId: item.id, name: item.name, unitCents, qty: Math.min(MAX_QTY, qty), detail });
  announce(`${item.name} added to cart.`);
  renderCart();
}
function renderCart() {
  const t = cartTotals();
  const countEl = $("cartCount");
  const prevCount = Number(countEl.dataset.count || 0);
  countEl.hidden = t.count === 0;
  countEl.textContent = t.count;
  $("cartButton").setAttribute("aria-label",
    t.count === 0 ? "Open cart, empty" : `Open cart, ${t.count} item${t.count === 1 ? "" : "s"}`);
  countEl.dataset.count = t.count;
  if (t.count > prevCount && prevCount > 0) {
    countEl.classList.remove("is-bumping");
    void countEl.offsetWidth; // restart the quiet bump
    countEl.classList.add("is-bumping");
  }
  $("cartBar").hidden = t.count === 0 || state.view !== "menu";
  document.body.classList.toggle("has-bottom-bar", (t.count > 0 && state.view === "menu") || (state.view === "cart" && t.count > 0) || state.view === "checkout");
  $("cartFoot").hidden = t.count === 0;
  $("cartBarLabel").textContent = "View order";
  $("cartBarTotal").textContent = `${t.count} item${t.count === 1 ? "" : "s"} \u00b7 ${money(t.subtotal)}`;
  $("cartEmpty").hidden = t.count > 0;
  $("cartTotals").hidden = t.count === 0;
  const belowMinEarly = state.fulfilment === "delivery" && t.subtotal > 0 &&
    t.subtotal < RESTAURANT.minimumDeliveryCents;
  /* Below minimum: button stays tappable and explains (one minimum
     message in the totals, not three — audit C1). */
  $("checkoutButton").disabled = t.count === 0;
  $("cartFootTotal").textContent = money(t.subtotal);

  const lineHtml = (l, place) => `<li class="cart-line">
      <div class="cart-line-body">
        <div class="cart-line-name">${esc(l.name)}</div>
        ${l.detail ? `<div class="cart-line-detail">${esc(l.detail)}</div>` : ""}
        ${hasChoices(findItem(l.itemId) || {}) ? `<button type="button" class="text-button line-edit" data-edit-line="${esc(l.key)}" aria-label="Change ${esc(l.name)}">Edit</button>` : ""}${noteHtml(l, place)}
      </div>
      <div class="cart-line-side">
        <span class="cart-line-price">${money(l.unitCents * l.qty)}</span>
        <span class="line-qty">
          <button type="button" data-dec="${esc(l.key)}" aria-label="${l.qty === 1 ? "Remove" : "Remove one"} ${esc(l.name)}">${l.qty === 1 ? `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>` : "&minus;"}</button>
          <span>${l.qty}</span>
          <button type="button" data-inc="${esc(l.key)}" aria-label="Add one ${esc(l.name)}">+</button>
        </span>
      </div>
    ${noteBox(l, place)}</li>`;
  const typing = document.activeElement && document.activeElement.closest("[data-note-form]") ? document.activeElement.selectionStart : null;
  $("cartLines").innerHTML = state.cart.map((l) => lineHtml(l, "cart")).join("");
  /* Quantity steppers live in the checkout summary too, so changing a
     quantity never needs an Edit-cart trip. */
  $("summaryLines").innerHTML = state.cart.map((l) => lineHtml(l, "summary")).join("");
  $("sumFoodLabel").textContent = `Food, ${t.count} item${t.count === 1 ? "" : "s"}`;
  /* On a computer the order stays beside the menu. */
  $("panelLines").innerHTML = state.cart.map((l) => lineHtml(l, "panel")).join("");
  if (typing !== null) { const box = document.querySelector("[data-note-form] input"); if (box) { box.focus({ preventScroll: true }); try { box.setSelectionRange(typing, typing); } catch (e) {} } }
  document.querySelectorAll(".order-note").forEach((x) => { x.hidden = t.count === 0; const b = x.querySelector("input"); if (b !== document.activeElement) b.value = state.orderNote || ""; }); drawOrderNote();
  $("panelEmpty").hidden = t.count > 0; $("panelFull").hidden = t.count === 0;
  $("panelFood").textContent = $("panelTotal").textContent = money(t.subtotal);
  $("panelFeeRow").hidden = state.fulfilment !== "delivery";
  $("panelFee").textContent = t.deliveryFeeKnown ? money(t.deliveryFee) : "from " + money(RESTAURANT.deliveryBaseFeeCents || 0);
  $("panelMinimum").hidden = !belowMinEarly;
  if (belowMinEarly) $("panelMinimum").textContent = `Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more for delivery. Pickup has no minimum.`;

  $("subtotalValue").textContent = money(t.subtotal);
  $("deliveryFeeRow").hidden = state.fulfilment !== "delivery";
  const feeLabel = t.deliveryFeeKnown
    ? `Delivery (${state.deliveryDistanceEstimated ? "about " : ""}${state.deliveryDistanceKm.toFixed(1)} km)`
    : "Delivery fee";
  $("deliveryFeeLabel").textContent = feeLabel;
  /* An offer shows its reason and the full price it replaces, so the customer sees why it is lower. */
  const offerTxt = t.deliveryOff ? deliveryOfferText(state.deliveryDistanceKm, t.subtotal) : "";
  const feeShown = !t.deliveryFeeKnown ? "" : t.deliveryOff && !t.deliveryFee ? "Free" : money(t.deliveryFee);
  if (offerTxt) $("deliveryFeeLabel").textContent = `${feeLabel}: ${offerTxt}, was ${money(t.deliveryFullFee)}`;
  /* How the price is made up, in one line under it (Noor, Dec 31: "with what calculations?"). */
  $("sumDeliveryHow").textContent = state.fulfilment === "delivery" && t.deliveryFeeKnown && t.deliveryFullFee ? deliveryHow(state.deliveryDistanceKm, t.deliveryFullFee, t.deliveryOff) : "";
  $("sumDeliveryHow").hidden = !$("sumDeliveryHow").textContent;
  $("deliveryFeeValue").textContent = t.deliveryFeeKnown ? feeShown : state.deliveryOutsideArea ? "Outside delivery area" : "By distance at checkout";
  const feeNote = $("deliveryFeeNote");
  if (feeNote) feeNote.textContent = t.count === 0 ? ""
    : state.fulfilment === "delivery" && !t.deliveryFeeKnown
    ? "Delivery fee, tax and tip come next."
    : state.fulfilment === "delivery" ? "Tax and tip come next."
    : "Tax comes next.";
  /* No tip row in the cart (audit W1): tip is chosen at checkout, so
     the cart column adds up to Items total exactly. */
  $("tipRow").hidden = true;
  const cartTipLabel = $("cartTipLabel");
  if (cartTipLabel) cartTipLabel.textContent = state.fulfilment === "delivery" ? "Driver tip" : "Restaurant tip";
  $("tipValue").textContent = money(t.tip);
  $("grandTotalValue").textContent = money(t.subtotal);
  const gtl = $("grandTotalLabel"); if (gtl) gtl.textContent = "Food";

  const belowMin = state.fulfilment === "delivery" && t.subtotal > 0 &&
    t.subtotal < RESTAURANT.minimumDeliveryCents;
  $("minimumWarning").hidden = !belowMin; /* the one minimum message */
  if (belowMin) $("minimumWarning").textContent =
    `Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more to reach the ${money(RESTAURANT.minimumDeliveryCents)} delivery minimum. Pickup has no minimum.`;
  const footWarn = $("cartFootWarning");
  if (footWarn) footWarn.hidden = true;
  const prog = $("minimumProgress");
  if (prog) {
    prog.hidden = !belowMin;
    if (belowMin) $("minimumProgressFill").style.width =
      Math.min(100, Math.round(t.subtotal / RESTAURANT.minimumDeliveryCents * 100)) + "%";
  }
  const checkoutWarn = $("checkoutMinimumWarning");
  if (checkoutWarn) {
    checkoutWarn.hidden = !belowMin;
    if (belowMin) checkoutWarn.textContent =
      `Delivery minimum is ${money(RESTAURANT.minimumDeliveryCents)}. Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more, or switch to pickup (no minimum).`;
  }

  // Upsells: drinks/extras not already in cart
  const upsells = allItems().filter((i) => i.upsell &&
    (!state.cart.some((l) => l.itemId === i.id) || i.id === state.justAddedUpsell));
  /* Once a drink/extra is in the cart the meal is covered: hide the whole
     upsell block instead of pushing more (less scroll, fewer decisions).
     It stays briefly after an upsell add so "Added" is seen. */
  const mealCovered = state.cart.some((l) => { const it = findItem(l.itemId); return it && it.upsell; });
  $("upsellBlock").hidden = t.count === 0 || upsells.length === 0 ||
    (mealCovered && !state.justAddedUpsell);
  $("upsellItems").innerHTML = upsells.slice(0, 3).map((i) => {
    const added = i.id === state.justAddedUpsell;
    return `<div class="upsell-item"><span class="upsell-name">${esc(i.name)}</span><span class="upsell-price">${money(i.priceCents)}</span>
     <button type="button" class="add-button" data-upsell="${esc(i.id)}" aria-label="Add ${esc(i.name)}" ${added ? "disabled" : ""}><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${added ? "M5 12.5l4.5 4.5L19 7.5" : "M12 5v14M5 12h14"}"/></svg></button></div>`;
  }).join("");

  // Checkout summary mirrors the cart — full price early, no surprises.
  $("sumSubtotal").textContent = money(t.subtotal);
  $("sumDeliveryRow").hidden = state.fulfilment !== "delivery";
  $("sumDeliveryLabel").textContent = $("deliveryFeeLabel").textContent;
  $("sumDelivery").textContent = t.deliveryFeeKnown ? feeShown : state.deliveryOutsideArea ? "Outside area" : "Enter address";
  /* Tax is calculated at the end, after the address (Noor): until the
     delivery fee is known (or pickup), show no tax/total figure that
     would jump later. */
  const taxReady = state.fulfilment === "pickup" || t.deliveryFeeKnown;
  const moneyReady = moneyConfigReady();
  if (!moneyReady && t.count > 0) refreshMoneyConfig();
  const taxLabel = $("sumTaxLabel");
  if (taxLabel) taxLabel.textContent = RESTAURANT.taxKnown
    ? `Tax (${Math.round(RESTAURANT.taxRate * 10000) / 100}%${RESTAURANT.taxRate > 0 && RESTAURANT.taxLabel ? " " + RESTAURANT.taxLabel : ""})` : "Tax";
  $("sumTax").textContent = !moneyReady ? (moneyConfigStuck() ? "\u2014" : "Updating\u2026") : taxReady ? money(t.tax) : "At payment";
  if (!moneyReady && state.fulfilment === "delivery" && t.deliveryFeeKnown)
    $("sumDelivery").textContent = moneyConfigStuck() ? "\u2014" : "Updating\u2026";
  /* Once the server created the order, its total is the amount charged —
     the summary must show exactly that, never a re-estimated figure. */
  const lockedTotal = (typeof pendingPaymentOrderId !== "undefined" && pendingPaymentOrderId && pendingPaymentTotalCents)
    ? pendingPaymentTotalCents : null;
  /* ONE total string everywhere — summary, sticky bar and Pay button
     can never disagree (audit B2/W6). Before the address is known it
     honestly reads "+ tax" in all three places. */
  window.__totalDisplay = lockedTotal != null ? money(lockedTotal)
    : !moneyReady ? (moneyConfigStuck() ? "\u2014" : "Updating\u2026")
    : taxReady ? money(t.total) : money(t.subtotal + t.tip) + " + tax";
  $("sumTotal").textContent = window.__totalDisplay;
  /* The bar shows before the tip choice does, so it says what is in the number (Dec 31). */
  const foodOnly = lockedTotal == null && moneyReady && !taxReady;
  if ($("stickyTotal")) $("stickyTotal").textContent = foodOnly ? money(t.subtotal) : window.__totalDisplay;
  const stickyLabel = document.querySelector(".checkout-sticky-total span");
  if (stickyLabel) stickyLabel.textContent = foodOnly ? "Food only" : lockedTotal == null && t.tip > 0 ? `With ${state.tipPercent}% tip` : "Total";
  $("tipBlock").hidden = $("sumTipRow").hidden = !(state.fulfilment === "delivery" || (CD && CD.getConfig().pickupTipEnabled));
  const tipLabel = $("tipLabel"); if (tipLabel) tipLabel.textContent = state.fulfilment === "delivery" ? "Tip your driver" : "Tip the team";
  const tipNote = $("tipNote");
  if (tipNote) tipNote.textContent = state.fulfilment === "delivery"
    ? "All of it goes to your driver"
    : "All of it goes to the restaurant team";
  $("sumTip").textContent = money(t.tip);
  updatePlaceOrderButton();
  if (typeof syncCheckoutPaymentAmount === "function") syncCheckoutPaymentAmount(t.total);
  updateLunchWarning();
  renderAddControls();
  saveCart();
}

/* ---------- item modal ---------- */
let modalEdit = null; /* the cart line being changed */
let modalItem = null, modalQty = 1, lastFocus = null, modalReturnToCart = false;
/* One-tap Add: dishes whose required choices all have a sensible default
   (spice = Medium) add straight from the menu row. Tapping the dish itself
   still opens options to change spice/extras. Items with a real required
   choice and no default (pop flavour) still open the dialog. */
function quickAddSelection(item) {
  if (!item.options || !item.options.length) return { detail: "", unitCents: item.priceCents };
  const labels = [];
  for (const group of item.options) {
    if (!group.required) continue;
    const choice = group.choices.find((c) => c.id === group.defaultChoiceId);
    if (!choice) return null;
    labels.push(choice.label);
  }
  return { detail: labels.join(", "), unitCents: item.priceCents + optionsCents(item, labels) };
}
function quickAdd(item) {
  /* A dish with anything to choose always opens, so nobody gets a size or a spice they did not see. */
  if (itemUnavailable(item) || hasChoices(item)) { openItem(item); return false; }
  const sel = quickAddSelection(item);
  if (!sel) { openItem(item); return false; }
  addLine(item, 1, sel.detail, sel.unitCents);
  if (sel.detail) {
    /* A default choice was made for the customer — say so visibly,
       with Undo, instead of silently picking Medium (audit W7). */
    const key = item.id + "|" + sel.detail;
    showToast(`Added ${item.name} \u00b7 ${sel.detail}`, "Undo", () => {
      const line = state.cart.find((l) => l.key === key);
      if (line) { line.qty -= 1; if (line.qty <= 0) state.cart = state.cart.filter((l) => l !== line); renderCart(); }
    });
  }
  return true;
}
function closeItemModal() {
  $("itemBackdrop").hidden = true;
  document.body.classList.remove("no-scroll");
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
/* A small green, red or yellow dot by the name of each kind of topping. Anything else has none. */
function tabColour(name) {
  const n = String(name).toLowerCase();
  if (/chees|paneer|fromage/.test(n)) return "cheese";
  if (/meatless|meat[- ]free/.test(n)) return "veg";
  if (/non[- ]?veg|meat|chicken|beef|pork|lamb|protein|viande/.test(n)) return "meat";
  return /veg|légume/.test(n) ? "veg" : "other";
}
function openItem(item, line) {
  const un = itemUnavailable(item);
  if (un === "soldout") { showToast(`${item.name} is sold out today — the rest of the menu is available.`); announce(`${item.name} is sold out today.`); return; }
  /* Tapping a deal opens its detail (contents, offer, quantity) — it
     never silently quick-adds a bundle. Only the Add button quick-adds. */
  /* A tap on a dish always shows the dish. Only an Add button adds. */
  modalItem = item; modalEdit = line || null; modalQty = line ? line.qty : 1;
  const had = line ? String(line.detail || "").replace(/(^|, )Note: .*$/, "").split(", ") : null, hadNote = line ? (String(line.detail || "").match(/(?:^|, )Note: (.*)$/) || [])[1] || "" : "";
  modalReturnToCart = state.view === "cart";
  $("itemModalTitle").textContent = item.name;
  $("itemModalPrice").textContent = priceFrom(item);
  $("qtyValue").textContent = modalQty;
  const pairs = allItems().filter((x) => x.id !== item.id && x.upsell && !x.soldOut).slice(0, 3);
  const hasSpiceChoice = (item.options || []).some((g) => /spice/i.test(g.label));
  const modalTags = (item.tags || [])
    .filter((t) => !(hasSpiceChoice && /spicy/i.test(t)))
    .map((t) => esc(formatTag(t))).join(", ");
  $("itemModalPhoto").innerHTML = item.image
    ? `<img src="${esc(item.image)}" alt="${esc(item.name)}" width="480" height="480">` : foodArt(foodKind(item.name, sectionTitleOf(item), item.desc));
  $("itemModal").classList.toggle("no-photo", !item.image);
  document.querySelector(".modal-scroll").scrollTop = 0;
  /* Several long lists, like Veg, Meat and Cheese, take turns behind their names. */
  const long = (item.options || []).filter((g) => g.type === "multi" && g.choices.length > 3), tabbed = long.length > 1 ? long : [];
  const front = (had && tabbed.find((g) => g.choices.some((c) => had.includes(c.label)))) || tabbed[0]; /* changing a dish opens where its extras are */
  const short = (g) => { const all = tabbed.map((x) => x.label.split(":")[0]); return tabbed.length && all.every((x) => x === all[0]) && g.label.includes(":") ? g.label.split(":").slice(1).join(":").trim() : g.label; };
  const tabs = tabbed.length ? `<h3 class="tabs-title">${/topping/i.test(tabbed[0].label) ? "Add toppings" : "Add extras"}</h3><div class="option-tabs" role="group" aria-label="Kinds of extras">${tabbed.map((g) => `<button type="button" class="tab-${tabColour(short(g))}" data-option-tab="${esc(g.id)}" aria-pressed="${g === front}">${esc(short(g))} <span class="tab-count"></span><span class="tab-price"></span></button>`).join("")}</div>` : "";
  $("itemModalBody").innerHTML =
    `<p id="itemModalDesc">${esc(item.desc)}</p>${item.dealLabel || item.meta ? `<p class="modal-deal-line">${esc([item.dealLabel, item.meta].filter(Boolean).join(" \u00b7 "))}</p>` : ""}${modalTags ? `<p class="item-tags">${modalTags}</p>` : ""}${(item.allergenTags || []).length ? `<p class="item-contains"><b>Contains</b> ${esc(item.allergenTags.join(", ").toLowerCase())}</p>` : ""}` + (item.options || []).map((group) => `${group === tabbed[0] ? tabs : ""}
    <fieldset class="option-group${isSizeGroup(group) && group.choices.length <= 4 ? ` is-tiles tiles-${group.choices.length}` : " is-chips"}${tabbed.includes(group) ? " is-tabbed" : ""}" data-group="${esc(group.id)}"${tabbed.includes(group) && group !== front ? " hidden" : ""}>
      <legend>${esc(group.label.replace(/^Extra Toppings: /i, "Extra toppings: "))}<span class="option-each"></span><span class="option-rule${group.required ? " is-needed" : ""}">${group.required ? "" : group.type === "multi" && group.max < group.choices.length ? `Up to ${group.max}` : ""}</span></legend>
      <div class="option-list">
      ${group.choices.map((c, idx) => `
        <label class="option-row">
          <span class="option-left">
            <input type="${group.type === "single" ? "radio" : "checkbox"}"
              name="opt-${esc(group.id)}" value="${esc(c.id)}" data-price="${c.priceCents}" data-label="${esc(c.label)}"
              ${(had ? had.includes(c.label) : group.type === "single" && group.choices.length === 1 && group.required || c.id === group.defaultChoiceId) ? "checked" : ""}>
            ${esc(c.label.startsWith(group.label + ": ") ? c.label.slice(group.label.length + 2) : c.label)}
          </span>
          <span class="option-price">${c.priceCents ? "+" + money(c.priceCents) : ""}</span>
        </label>`).join("")}</div>
    </fieldset>`).join("") +
    `<label class="field float-field"><input type="text" id="itemNote" maxlength="120" placeholder="Note for the kitchen (optional)" aria-label="Note for the kitchen, optional"><span class="float-label" aria-hidden="true">Kitchen note</span></label>`;
  if (hadNote) $("itemNote").value = hadNote;
  if (pairs.length && !line) $("itemModalBody").insertAdjacentHTML("beforeend",
    `<div class="pairs-well"><h3>Goes well with this</h3><div class="pairs-row">` +
    pairs.map((x) => `<button type="button" class="pair-chip" data-pair="${esc(x.id)}">${esc(x.name)} \u00b7 ${money(x.priceCents)}</button>`).join("") +
    `</div></div>`);
  updateModalButton();
  lastFocus = document.activeElement;
  $("itemBackdrop").hidden = false;
  document.body.classList.add("no-scroll");
  $("itemModal").focus({ preventScroll: true });
}
function modalSelection() {
  const chosen = [...document.querySelectorAll("#itemModalBody input:checked")];
  const labels = chosen.map((el) => el.dataset.label), extra = optionsCents(modalItem, labels);
  const note = (($("itemNote") && $("itemNote").value.trim()) || "").slice(0, 120);
  if (note) labels.push("Note: " + note);
  return { unitCents: modalItem.priceCents + extra, detail: labels.join(", ") };
}
function missingGroup() {
  return (modalItem.options || []).find((g) => g.required && !document.querySelector(`#itemModalBody [data-group="${CSS.escape(g.id)}"] input:checked`));
}
/* Prices that change with the size follow the size that is picked. A pizza half shows its full price. */
function syncChoicePrices() {
  const labels = [...document.querySelectorAll("#itemModalBody input:checked")].map((el) => el.dataset.label);
  const size = pricedSize(modalItem), halves = isHalves(modalItem), anySize = (modalItem.options || []).find(isSizeGroup), sized = !anySize || anySize.choices.some((c) => labels.includes(c.label));
  (modalItem.options || []).forEach((g) => { const set = document.querySelector(`#itemModalBody [data-group="${CSS.escape(g.id)}"]`), n = g.choices.filter((c) => labels.includes(c.label)).length;
    if (set && n) set.classList.remove("is-missing"); });
  (modalItem.options || []).forEach((g) => g.choices.forEach((c) => { if (!c.bySize && !c.half && g !== size) return;
    const el = document.querySelector(`#itemModalBody [data-group="${CSS.escape(g.id)}"] input[value="${CSS.escape(c.id)}"]`); if (!el) return;
    const n = choiceCents(c, labels), low = c.bySize && !sized ? Math.min(...Object.values(c.bySize).map(Number)) : n;
    el.closest(".option-row").querySelector(".option-price").textContent = g === size && !halves ? money(modalItem.priceCents + n)
      : c.half ? (sized ? "" : "from ") + money(modalItem.priceCents + low) : !sized && c.bySize ? `from +${money(low)}` : n ? "+" + money(n) : ""; }));
  /* A list where everything costs the same says its price once, by its name. */
  document.querySelectorAll("#itemModalBody .option-group:not(.is-tiles)").forEach((set) => {
    const all = [...set.querySelectorAll(".option-price")].map((x) => x.textContent), one = all.length > 1 && all[0] && all.every((x) => x === all[0]);
    set.classList.toggle("one-price", !!one); set.querySelector(".option-each").textContent = one ? all[0].replace("from +", "from ") : "";
    const tab = document.querySelector(`[data-option-tab="${CSS.escape(set.dataset.group)}"]`), n = set.querySelectorAll("input:checked").length;
    if (tab) { tab.querySelector(".tab-price").textContent = one ? all[0].replace("from ", "") : ""; tab.querySelector(".tab-count").textContent = n || ""; }
  });
}
function updateModalButton() {
  syncChoicePrices();
  const sel = modalSelection(), missing = missingGroup();
  /* The button says what is still needed. Tapping it goes there. */
  const say = missing ? `Choose ${/size/i.test(missing.label) ? "a size" : missing.label.toLowerCase()}` : `${modalEdit ? "Update order" : "Add to order"} ${money(sel.unitCents * modalQty)}`;
  if (missing) $("addToCartButton").textContent = say;
  else $("addToCartButton").innerHTML = `<span>${modalEdit ? "Update order" : "Add to order"}</span> <span>${money(sel.unitCents * modalQty)}</span>`; $("addToCartButton").setAttribute("aria-label", say); $("addToCartButton").classList.toggle("is-waiting", !!missing);
  $("itemModalPrice").textContent = missing ? priceFrom(modalItem) : money(sel.unitCents);
}
function flashAdded(itemId) {
  const btn = document.querySelector(`[data-add="${CSS.escape(itemId)}"]`);
  if (!btn) return;
  const original = btn.innerHTML;
  btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5 5L20 6.5"/></svg>`;
  setTimeout(() => { btn.innerHTML = original; }, 1100);
}

/* ---------- cart page / views ---------- */
/* Cart is a full-screen page (Noor, Dec 17), never a sidebar. It is a
   normal view like checkout/tracking, so the dish sheet (fixed, z 100+)
   always opens ON TOP of it — pop flavour from cart included. */
let cartReturnView = "menu";
let menuScrollY = 0; /* customer's place in the menu (audit 4) */
function openCart() {
  if (state.view !== "cart") cartReturnView = state.view;
  showView("cart");
}
function closeCart() { goBack(); }
let histIdx = 0, curHistIdx = 0;
function showView(name, opts) {
  opts = opts || {};
  /* Re-opening the view already showing (pop added from cart) must not
     push a duplicate history entry — Back then lands on the same view
     and the menu place is lost (audit Dec 17). */
  if (name === state.view && !opts.fromHistory && !opts.top) { renderCart(); return; }
  if (state.view === "menu" && name !== "menu") menuScrollY = window.scrollY;
  if (state.view !== name) { $("visibleToast").hidden = true; toastAction = null; }
  state.view = name;
  /* Remember the customer's place across reload (audit B7). */
  try { sessionStorage.setItem("counterdoor-customer-view", name); } catch (e) {}
  document.querySelector("main").hidden = name !== "menu";
  $("cartView").hidden = name !== "cart";
  $("checkoutView").hidden = name !== "checkout";
  $("trackingView").hidden = name !== "tracking";
  $("ordersView").hidden = name !== "orders";
  $("receiptView").hidden = name !== "receipt";
  document.body.classList.toggle("has-bottom-bar",
    (name === "menu" && cartTotals().count > 0) ||
    (name === "cart" && cartTotals().count > 0) || name === "checkout");
  refreshOpenState();
  renderCart();
  if (name === "checkout" && !opts.fromHistory) setCheckoutStep("details", { stay: true });
  if (name === "checkout" && typeof ensureCheckoutPaymentElement === "function") {
    if (paymentConfigured()) loadStripe().catch(() => {});
    ensureCheckoutPaymentElement().catch(() => {});
  }
  /* Instant, not smooth: restoring a place must not animate past it. */
  if (name === "menu" && !opts.top) window.scrollTo({ top: menuScrollY, behavior: "instant" });
  else window.scrollTo({ top: 0, behavior: "instant" });
  if (name === "menu") { renderOrderAgain(); if (window.__resetPlacing) window.__resetPlacing(); }
  /* One history entry per view: browser Back/Forward walk the same
     path the customer took (menu -> cart -> checkout -> tracking),
     never skipping the cart or leaving dead entries (audit 5). */
  if (!opts.fromHistory && !opts.replace) {
    histIdx += 1; curHistIdx = histIdx;
    history.pushState({ view: name, idx: histIdx }, "");
  } else if (opts.replace)
    history.replaceState({ view: name, idx: curHistIdx }, "");
}
function goBack() {
  if (history.state && history.state.view === state.view && state.view !== "menu")
    history.back();
  else showView("menu");
}
function setFulfilment(value) {
  if (value === "delivery" && !RESTAURANT.deliveryEnabled && RESTAURANT.pickupEnabled) value = "pickup";
  if (value === "pickup" && !RESTAURANT.pickupEnabled && RESTAURANT.deliveryEnabled) value = "delivery";
  document.querySelectorAll("[data-fulfilment]").forEach((b) => {
    b.hidden = b.dataset.fulfilment === "delivery" ? !RESTAURANT.deliveryEnabled : !RESTAURANT.pickupEnabled;
  });
  state.fulfilment = value;
  document.querySelectorAll("[data-fulfilment]").forEach((b) => {
    const active = b.dataset.fulfilment === value;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll('input[name="fulfilment"]').forEach((r) => { r.checked = r.value === value; });
  $("deliveryPanel").hidden = value !== "delivery";
  if (value === "delivery") setTimeout(findTypedAddress, 0); /* an address saved earlier may have no map point yet */
  $("tipBlock").hidden = value !== "delivery";
  if (window.__refreshCheckoutLabels) window.__refreshCheckoutLabels();
  renumberSteps();
  if (window.__refreshContinueLabels) window.__refreshContinueLabels();
  if (state.when === "scheduled") setWhen("scheduled");
  refreshOpenState(); /* the time and the fee follow delivery or pickup */
  renderCart();
}

/* ---------- WhatsApp reverse verification ---------- */
const phoneDigits = () => $("phoneInput").value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
let whatsappStarting = false;
let whatsappPollTimer = null;

/* WhatsApp state comes from the shelf/config the restaurant controls.
   Not enabled = plain upfront not-connected state: no enabled-looking
   Verify button, no consent promise, no dead end after tapping. */
function whatsappConnected() {
  const w = CD && CD.getConfig && CD.getConfig().whatsapp;
  return !!(w && w.verificationEnabled);
}
function whatsappNotConnectedMessage() {
  const phone = formatPhoneDisplay(RESTAURANT.phoneDisplay);
  return `WhatsApp verification is not connected yet, so online ordering is paused. Please call the restaurant to order${phone ? " at " + phone : ""}.`;
}
function updateWhatsAppAvailability() { /* verification removed Dec 18, 2026 at Noor's request; dormant for later */ }
function updateWhatsAppSenderNote(scope) { /* dormant */ }
function setWhatsAppStatus(message, kind) {
  const el = $("whatsappStatus");
  el.textContent = message || "";
  el.classList.toggle("is-error", kind === "error");
  el.classList.toggle("is-success", kind === "success");
}
function stopWhatsAppPolling() {
  if (whatsappPollTimer) clearInterval(whatsappPollTimer);
  whatsappPollTimer = null;
}
function setVerifiedUI() {
  setWhatsAppStatus("Phone verified on WhatsApp.", "success");
  setFieldError($("phoneInput"), $("phoneError"), "");
  $("whatsappVerifyButton").hidden = true;
  $("whatsappOpenLink").hidden = true;
  delete $("placeOrderNote").dataset.error;
  $("placeOrderNote").classList.remove("status-error", "status-warning");
}
function clearVerifiedUI(message) {
  stopWhatsAppPolling();
  state.phoneVerified = false;
  state.verifiedPhoneDigits = "";
  state.whatsappChallengeId = null;
  state.whatsappPollToken = null;
  state.whatsappExpiresAt = null;
  const btn = $("whatsappVerifyButton");
  btn.textContent = "Verify on WhatsApp";
  btn.disabled = false;
  btn.hidden = false;
  updateWhatsAppAvailability();
  const link = $("whatsappOpenLink");
  link.hidden = true;
  link.removeAttribute("href");
  setWhatsAppStatus(message || "", message ? "error" : "");
  syncFloatLabels();
  updatePlaceOrderButton();
}
async function pollWhatsAppVerification() {
  if (!CD || !state.whatsappChallengeId || !state.whatsappPollToken ||
      state.phoneVerified) return;
  if (state.whatsappExpiresAt &&
      Date.now() >= new Date(state.whatsappExpiresAt).getTime()) {
    clearVerifiedUI("That WhatsApp verification expired. Tap Verify on WhatsApp for a new link.");
    return;
  }
  try {
    const res = await CD.pollWhatsAppVerification(
      state.whatsappChallengeId, state.whatsappPollToken);
    if (res && (res.verified || res.status === "verified" ||
                res.status === "consumed")) {
      stopWhatsAppPolling();
      state.phoneVerified = true;
      state.verifiedPhoneDigits = phoneDigits();
      writeStored(LS.details, detailsSnapshot());
      setVerifiedUI();
      updatePlaceOrderButton();
      announce("Phone verified on WhatsApp.");
      focusAfterVerify();
      return;
    }
    if (res && ["expired", "cancelled"].includes(res.status)) {
      clearVerifiedUI("That WhatsApp verification expired. Tap Verify on WhatsApp for a new link.");
      return;
    }
    setWhatsAppStatus("Waiting for your WhatsApp message. Open WhatsApp, tap Send, then come back here — this page checks by itself.");
  } catch (e) {
    /* A dropped poll is not a failed verification. Keep checking until
       the challenge itself expires; the server is the source of truth. */
    setWhatsAppStatus("Still waiting for WhatsApp. Check your connection, send the message, then come back here.");
  }
}
async function startWhatsAppVerification() {
  if (state.phoneVerified || whatsappStarting) return;
  if (contentLoaded && !whatsappConnected()) {
    updateWhatsAppAvailability();
    setPlaceNote(whatsappNotConnectedMessage(), "warning");
    return;
  }
  if (phoneDigits().length !== 10 || /[a-z]/i.test($("phoneInput").value)) {
    setFieldError($("phoneInput"), $("phoneError"), "Enter a valid 10-digit mobile number first.");
    $("phoneInput").focus();
    return;
  }
  if (!$("whatsappConsent").checked) {
    setWhatsAppStatus("Please tick the WhatsApp updates box first.", "error");
    $("whatsappConsent").focus();
    return;
  }
  if (!CD) {
    setWhatsAppStatus("Can't reach the restaurant system. Check the internet and try again.", "error");
    return;
  }
  setFieldError($("phoneInput"), $("phoneError"), "");
  whatsappStarting = true;
  stopWhatsAppPolling();
  const btn = $("whatsappVerifyButton");
  btn.disabled = true;
  btn.textContent = "Preparing WhatsApp…";
  setWhatsAppStatus("Preparing your WhatsApp verification…");
  try {
    const res = await CD.startWhatsAppVerification(phoneDigits(), true);
    if (!res || !res.challenge_id || !res.poll_token || !res.whatsapp_url)
      throw new Error("WhatsApp verification is not connected yet. Please call the restaurant to order.");
    updateWhatsAppSenderNote(res.sender_scope);
    state.whatsappChallengeId = res.challenge_id;
    state.whatsappPollToken = res.poll_token;
    state.whatsappExpiresAt = res.expires_at || null;
    const link = $("whatsappOpenLink");
    link.href = res.whatsapp_url;
    link.hidden = false;
    btn.textContent = "Get a new WhatsApp link";
    setWhatsAppStatus("Open WhatsApp and tap Send on the ready-made message. Use the same mobile number, then come back here.");
    whatsappPollTimer = setInterval(pollWhatsAppVerification, 2500);
    setTimeout(pollWhatsAppVerification, 1200);
    link.focus({ preventScroll: true });
  } catch (e) {
    setWhatsAppStatus(CD.plainError(e && e.message || e), "error");
    btn.textContent = "Verify on WhatsApp";
  } finally {
    whatsappStarting = false;
    btn.disabled = false;
    updateWhatsAppAvailability();
  }
}
function focusAfterVerify() {
  /* Move straight to the next thing needed, no extra tap or scroll hunt. */
  const missing = !$("nameInput").value.trim() ? $("nameInput")
    : state.fulfilment === "delivery" && !$("addressInput").value.trim() ? $("addressInput")
    : state.fulfilment === "delivery" && !$("postalInput").value.trim() ? $("postalInput")
    : $("placeOrderButton");
  missing.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  setTimeout(() => missing.focus({ preventScroll: true }), 300);
}
function setPlaceNote(message, kind) {
  const note = $("placeOrderNote");
  note.textContent = message;
  note.classList.toggle("status-error", kind === "error");
  note.classList.toggle("status-warning", kind === "warning");
  if (kind === "error") note.dataset.error = "1"; else delete note.dataset.error;
}
function updatePlaceOrderButton() {
  const btn = $("placeOrderButton");
  if (!btn) return;
  const t = cartTotals();
  const belowMin = state.fulfilment === "delivery" && t.subtotal > 0 &&
    t.subtotal < RESTAURANT.minimumDeliveryCents;
  btn.disabled = false; /* never a dead button: click explains what is missing */
  const moneyReady = moneyConfigReady();
  /* Looks unavailable until the details are in (Muse, Dec 22); a tap still says what is missing. */
  const detailsMissing = !pendingPaymentOrderId && (!$("nameInput").value.trim() || !$("phoneInput").value.trim() ||
    (state.fulfilment === "delivery" && (!$("addressInput").value.trim() || !$("postalInput").value.trim())));
  btn.classList.toggle("is-blocked", t.count === 0 || belowMin || detailsMissing || (!moneyReady && !pendingPaymentOrderId));
  const wants = !detailsMissing ? "" : state.fulfilment === "delivery" && !$("addressInput").value.trim() ? "address" : state.fulfilment === "delivery" && !$("postalInput").value.trim() ? "postal code" : !$("nameInput").value.trim() ? "name" : "phone number";
  btn.textContent = pendingPaymentOrderId ? `Pay ${money(pendingPaymentTotalCents || t.total)}`
    : !moneyReady && t.count > 0 ? (moneyConfigStuck() ? "Prices not loading \u2014 try again" : "Updating prices\u2026")
    : belowMin ? `Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more for delivery`
    : wants ? `Enter your ${wants}`
    : `Pay ${window.__totalDisplay || money(t.total)}`;
  syncStickyButton();
  if (!wants && /^Check the highlighted/.test($("placeOrderNote").textContent)) delete $("placeOrderNote").dataset.error;
  if (!$("placeOrderNote").dataset.error)
    setPlaceNote(pendingPaymentOrderId
      ? "Your order is created and waiting for payment. Pay above to send it to the kitchen."
      : !moneyReady && t.count > 0
        ? (moneyConfigStuck()
          ? "Tax and delivery prices aren't loading. Check your internet, then tap Try again \u2014 or call the restaurant to order. Nothing was sent or charged."
          : "Updating tax and delivery prices from the restaurant \u2014 one moment.")
        : !paymentConfigured()
        ? "Card payment isn't connected yet — the restaurant can't take online orders yet."
        : "");
}

/* ---------- tracking ---------- */
const TRACKING_STEPS = ["Placed", "Cooking", "Ready", "On the way", "Delivered"];
const PICKUP_STEPS = ["Placed", "Cooking", "Ready", "Picked up"];
function trackingSteps() { return state.fulfilment === "pickup" ? PICKUP_STEPS : TRACKING_STEPS; }
function renderTracking(currentStep, terminalLabel) {
  const steps = trackingSteps();
  const finished = currentStep >= steps.length - 1;
  if (terminalLabel) {
    /* Cancelled/expired/rejected: a terminated timeline, never an
       in-progress-looking "Order placed" (audit B3). */
    $("trackingTimeline").innerHTML =
      `<li class="terminated">${esc(terminalLabel)}</li>`;
  } else {
    $("trackingTimeline").innerHTML = steps.map((label, i) =>
      `<li class="${i < currentStep || finished ? "done" : i === currentStep ? "current" : ""}">${label}</li>`).join("");
  }
  /* Only on the tracking screen: at load it said "Order placed" in the middle of checkout (Muse). */
  if (state.view === "tracking") announce(terminalLabel || steps[currentStep] || "");
  $("ratingPanel").hidden = terminalLabel ? true : currentStep < steps.length - 1;
  const back = $("backToMenuButton");
  back.classList.toggle("btn-primary", $("ratingPanel").hidden);
  back.classList.toggle("btn-secondary", !$("ratingPanel").hidden);
  /* Call-driver appears only when dispatch supplies a real driver
     number; until then it stays hidden rather than showing a wrong one. */
}
function renderStars(selected) {
  $("starRow").innerHTML = [1, 2, 3, 4, 5].map((n) =>
    `<button type="button" class="star-btn${n <= selected ? " is-on" : ""}" data-star="${n}"
       role="radio" aria-checked="${n === selected}" aria-label="${n} star${n > 1 ? "s" : ""}">
       <svg viewBox="0 0 24 24" width="30" height="30" fill="${n <= selected ? "currentColor" : "none"}"
         stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
         <path d="m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17l-5.4 2.8 1.1-6.1L3.2 9.4l6.1-.8z"/></svg>
     </button>`).join("");
}

/* ---------- order again (remembered device) ---------- */
function renderOrderAgain() {
  try {
    const saved = readStored(LS.lastOrder, "counterdoor-last-order", 90 * DAY_MS);
    if (!saved || !saved.lines || !saved.lines.length) return;
    $("orderAgain").hidden = false;
    const when = saved.orderedAt ? new Date(saved.orderedAt) : null;
    const days = when ? Math.floor((new Date().setHours(0,0,0,0) - new Date(when).setHours(0,0,0,0)) / 864e5) : null;
    const whenText = days === null ? "" : days <= 0 ? " · Ordered today"
      : days === 1 ? " · Ordered yesterday"
      : " · Ordered " + when.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
    $("orderAgainSummary").textContent = saved.summary + whenText;
    const refill = () => {
      if (saved.fulfilment) setFulfilment(saved.fulfilment);
      if (typeof saved.tipPercent === "number") {
        state.tipPercent = saved.tipPercent;
        document.querySelectorAll("[data-tip]").forEach((b) => {
          const on = Number(b.dataset.tip) === state.tipPercent;
          b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on));
        });
      }
      const skipped = [];
      let added = 0;
      saved.lines.forEach((l) => {
        const item = findItem(l.itemId);
        if (item && !itemUnavailable(item)) {
          const price = priceToday(item, l.detail);
          if (price == null) { skipped.push(item.name); return; }
          addLine(item, l.qty, String(l.detail || "").slice(0, 600), price);
          added += 1;
        } else if (item) skipped.push(item.name);
      });
      return { added, skipped };
    };
    const reorder = (toCheckout) => {
      const { added, skipped } = refill();
      const notice = $("cartNotice");
      if (skipped.length) {
        notice.textContent = added
          ? `${skipped.join(", ")} ${skipped.length === 1 ? "is" : "are"} not available right now, so ${skipped.length === 1 ? "it was" : "they were"} left out. Everything else is in your cart.`
          : `${skipped.join(", ")} ${skipped.length === 1 ? "is" : "are"} not available right now, so nothing was added. Pick something else from the menu.`;
        notice.hidden = false;
        announce(notice.textContent);
      } else notice.hidden = true;
      /* Below-minimum or nothing added: land in cart with the reason,
         never a dead-end checkout (audit 6+7). */
      const t = cartTotals();
      const belowMin = state.fulfilment === "delivery" && t.subtotal > 0 &&
        t.subtotal < RESTAURANT.minimumDeliveryCents;
      if (toCheckout && added && !belowMin) { showView("checkout"); renderCart(); }
      else openCart();
    };
    $("orderAgainButton").onclick = () => reorder(false);
    $("orderAgainCheckoutButton").onclick = () => reorder(true);
    $("notYouButton").onclick = () => {
      if (!window.confirm("Remove your name, address and past orders from this phone? This cannot be undone.")) return;
      /* Full device clear (audit S8/M25): session, caches, cart,
         details, tokens, theme — every PlateBy key. */
      clearAllDeviceData();
      state.cart = []; state.orderNote = ""; currentOrderId = null;
      ["nameInput","phoneInput","addressInput","unitInput","postalInput","notesInput"]
        .forEach((id) => { if ($(id)) $(id).value = ""; });
      $("savedDetailsNote").hidden = true;
      $("orderAgain").hidden = true;
      syncFloatLabels(); renderCart();
      showToast("Saved details cleared from this device.");
    };
  } catch (e) { /* remembered device is optional; menu still works */ }
}

/* ---------- wiring ---------- */
document.addEventListener("input", (e) => {
  if (e.target.id === "customTipInput") {
    const note = $("customTipNote");
    if (e.target.value.trim() === "") {
      /* Empty never silently zeroes a chosen tip (audit W2). */
      if (note) { note.hidden = false;
        note.textContent = `Tip kept at ${state.tipPercent}% — type a percent, or tap No tip.`; }
      return;
    }
    const raw = Number(e.target.value);
    if (!isFinite(raw)) return;
    const v = Math.min(100, Math.max(0, raw));
    state.tipPercent = v; state.tipChosen = true;
    if (note) {
      note.hidden = raw === v;
      if (raw > 100) note.textContent = "Maximum tip is 100% — applied 100%.";
      else if (raw < 0) note.textContent = "Tip cannot be below 0% — applied 0%.";
    }
    document.querySelectorAll("[data-tip]").forEach((b) => { b.classList.remove("is-active"); b.setAttribute("aria-pressed","false"); });
    renderCart(); saveDraft();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "customTipInput" && e.target.value.trim() !== "") {
    /* Clamp visibly once typing ends — never rewrite under fingers. */
    const raw = Number(e.target.value);
    if (isFinite(raw)) e.target.value = String(Math.min(100, Math.max(0, raw)));
  }
});
document.addEventListener("click", (e) => {
  const add = e.target.closest("[data-add]");
  if (add) {
    const article = add.closest(".menu-item");
    quickAdd(findItem(add.dataset.add));
    /* Add becomes a stepper: keep keyboard focus on the new control
       instead of dropping it to the page body (fresh audit). */
    const next = article && article.querySelector("[data-row-inc]");
    if (next) next.focus({ preventScroll: true });
    return;
  }
  const rowInc = e.target.closest("[data-row-inc]"), rowDec = e.target.closest("[data-row-dec]");
  if (rowInc) {
    const item = findItem(rowInc.dataset.rowInc);
    const article = rowInc.closest(".menu-item");
    const lines = state.cart.filter((l) => l.itemId === item.id);
    const last = lines[lines.length - 1];
    if (hasChoices(item)) { openItem(item); return; } /* the next one can be a different size */
    if (last) addLine(item, 1, last.detail, last.unitCents);
    else quickAdd(item);
    const next = article && article.querySelector("[data-row-inc]");
    if (next) next.focus({ preventScroll: true });
    return;
  }
  if (rowDec) {
    const article = rowDec.closest(".menu-item");
    const lines = state.cart.filter((l) => l.itemId === rowDec.dataset.rowDec);
    const line = lines[lines.length - 1];
    if (line) { line.qty -= 1; if (line.qty <= 0) state.cart = state.cart.filter((l) => l !== line); renderCart(); }
    const next = article && (article.querySelector("[data-row-dec]") || article.querySelector("[data-add]"));
    if (next) next.focus({ preventScroll: true });
    return;
  }
  const card = e.target.closest(".menu-item");
  if (card && !e.target.closest("button")) { openItem(findItem(card.dataset.item)); return; }
  const upsell = e.target.closest("[data-upsell]");
  if (upsell) {
    const item = findItem(upsell.dataset.upsell);
    if (!item.options || item.options.length === 0) {
      // Simple upsell: add directly, button confirms "Added", total updates.
      state.justAddedUpsell = item.id;
      addLine(item, 1, "", item.priceCents);
      setTimeout(() => { state.justAddedUpsell = null; renderCart(); }, 1300);
    } else {
      // Needs a choice (e.g. pop flavour): sheet opens ON TOP of the
      // cart page (fixed backdrop z-100; cart is normal flow).
      openItem(item);
    }
    return;
  }
  const addNote = e.target.closest("[data-note-line]");
  if (addNote) { const l = state.cart.find((x) => x.key === addNote.dataset.noteLine); if (!l) return;
    noteEdit = { key: l.key, place: addNote.dataset.place, text: noteOf(l.detail) }; renderCart();
    const box = document.querySelector("[data-note-form] input"); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } return; }
  const change = e.target.closest("[data-edit-line]");
  if (change) { const l = state.cart.find((x) => x.key === change.dataset.editLine), it = l && findItem(l.itemId); if (it) openItem(it, l); return; }
  const inc = e.target.closest("[data-inc]"), dec = e.target.closest("[data-dec]");
  if (inc || dec) {
    const btn = inc || dec;
    const key = btn.dataset.inc || btn.dataset.dec;
    const listId = (btn.closest("ul[id]") || {}).id || "cartLines";
    const line = state.cart.find((l) => l.key === key);
    if (line) {
      const removed = dec && line.qty <= 1 ? { ...line } : null;
      line.qty = Math.min(MAX_QTY, line.qty + (inc ? 1 : -1));
      if (line.qty <= 0) state.cart = state.cart.filter((l) => l !== line);
      renderCart();
      if (removed) showToast(`Removed ${removed.name}`, "Undo", () => {
        if (!state.cart.some((l) => l.key === removed.key)) state.cart.push(removed);
        renderCart();
      });
      if (state.cart.length === 0 && state.view === "checkout") {
        /* Last item removed at Review-and-pay: land in the empty
           cart with a way back, never a stranded checkout (C4). */
        showView("cart");
        const notice = $("cartNotice");
        notice.textContent = "Your cart is empty. Add something from the menu to order.";
        notice.hidden = false;
        $("browseMenuButton").focus({ preventScroll: true });
        return;
      }
    }
    /* Lines re-render: restore focus to the same stepper (fresh audit). */
    const next = document.querySelector(
      `#${listId} [data-${inc ? "inc" : "dec"}="${CSS.escape(key)}"]`) ||
      document.querySelector(`#${listId} [data-inc], #${listId} [data-dec]`);
    if (next) next.focus({ preventScroll: true });
    return;
  }
  const toggle = e.target.closest("[data-fulfilment]");
  if (toggle) { setFulfilment(toggle.dataset.fulfilment); return; }
  const tip = e.target.closest("[data-tip]");
  if (tip) {
    state.tipPercent = Number(tip.dataset.tip); state.tipChosen = true;
    if ($("customTipInput")) $("customTipInput").value = "";
    if ($("customTipNote")) $("customTipNote").hidden = true;
    document.querySelectorAll("[data-tip]").forEach((b) => { b.classList.toggle("is-active", b === tip); b.setAttribute("aria-pressed", String(b === tip)); });
    $("tipCustom").hidden = true; $("tipOther").classList.remove("is-active"); $("tipOther").setAttribute("aria-pressed", "false");
    renderCart(); return;
  }
  if (e.target.closest("#tipOther")) {
    document.querySelectorAll("[data-tip]").forEach((b) => { b.classList.remove("is-active"); b.setAttribute("aria-pressed", "false"); });
    $("tipOther").classList.add("is-active"); $("tipOther").setAttribute("aria-pressed", "true");
    $("tipCustom").hidden = false; $("customTipInput").focus(); return;
  }
  const star = e.target.closest("[data-star]");
  if (star) { renderStars(Number(star.dataset.star)); return; }
});
let searchTimer = null;
/* The diet choices open in place under the search box; the button keeps
   saying which filter is on after they are closed. */
function syncDietToggle() {
  const names = { vegetarian: "Vegetarian", vegan: "Vegan", "no-spice": "No spice" };
  $("dietToggleText").textContent = names[state.diet] || "Diet";
  $("dietToggle").classList.toggle("is-active", state.diet !== "all");
}
$("dietToggle").addEventListener("click", () => {
  const open = $("dietFilterRow").hidden;
  $("dietFilterRow").hidden = !open;
  $("dietToggle").setAttribute("aria-expanded", String(open));
});
$("searchInput").addEventListener("focus", () => { if (!$("searchInput").value) $("searchChips").hidden = false; });
$("searchInput").addEventListener("blur", () => setTimeout(() => { $("searchChips").hidden = true; }, 180));
document.addEventListener("click", (e) => {
  const pair = e.target.closest("[data-pair]");
  if (pair) { const it = findItem(pair.dataset.pair); if (it) openItem(it); return; }
  const diet = e.target.closest("[data-diet]");
  if (diet) { state.diet = diet.dataset.diet;
    document.querySelectorAll("[data-diet]").forEach((b) => { b.classList.toggle("is-active", b === diet); b.setAttribute("aria-pressed", String(b === diet)); });
    /* Keep the page exactly where the customer's thumb is: the
       filter row is above the sections, so filtering must not
       scroll the page or move the buttons at all. */
    const y = window.scrollY;
    syncDietToggle();
    renderMenu();
    if (window.scrollY !== y) window.scrollTo(0, y);
    const firstSection = document.querySelector("#menuSections .menu-section");
    if (firstSection) setActiveSection(firstSection.id.replace("section-", ""));
    return; }
  if (e.target.closest("#largeTextToggle")) {
    const on = document.documentElement.classList.toggle("large-text");
    $("largeTextToggle").setAttribute("aria-pressed", String(on));
    $("largeTextToggle").classList.toggle("is-active", on); return; }
  const chip = e.target.closest("[data-search-chip]");
  if (chip) { $("searchInput").value = chip.dataset.searchChip;
    $("searchInput").dispatchEvent(new Event("input", { bubbles: true }));
    $("searchChips").hidden = true; }
});
$("searchInput").addEventListener("input", (e) => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderMenu, 120);
});
function clearDiet() {
  state.diet = "all";
  syncDietToggle();
  document.querySelectorAll("[data-diet]").forEach((b) => {
    const on = b.dataset.diet === "all";
    b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on));
  });
}
function clearSearch() { state.search = ""; $("searchInput").value = ""; renderMenu(); $("searchInput").focus(); }
$("searchClear").addEventListener("click", clearSearch);
$("clearSearchButton").addEventListener("click", () => {
  if (state.diet !== "all") clearDiet();
  clearSearch();
});
$("searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("searchInput").value) {
    e.preventDefault(); e.stopPropagation(); clearSearch();
  }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-suggest]"); if (!b) return;
  /* Search a distinctive word, not the full dish name (audit W10). */
  state.search = b.dataset.suggest.split(/\s+/)[0] || b.dataset.suggest;
  $("searchInput").value = state.search; renderMenu();
});
$("browseMenuButton").addEventListener("click", () => { menuScrollY = 0; showView("menu", { top: true }); });
document.querySelectorAll("[data-nav]").forEach((link) => link.addEventListener("click", (e) => {
  e.preventDefault();
  if (state.view !== "menu") showView("menu", { top: true });
  let target = link.dataset.nav === "top" ? document.body : $(link.dataset.nav);
  if (link.dataset.nav === "deals") {
    /* Land on the Deals section itself, not the menu top (W12). */
    const dealSection = MENU.find((sec) => /deal|offer/i.test(sec.layout || "") ||
      (sec.items.length && sec.items.every((i) => i.isOffer)));
    target = (dealSection && $("section-" + dealSection.id)) || $("menuSections");
  }
  if (target === document.body) window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  else if (target) target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}));
$("categoryNav").addEventListener("click", (e) => {
  const link = e.target.closest(".category-link");
  if (!link) return;
  e.preventDefault();
  if (state.search) { state.search = ""; $("searchInput").value = ""; renderMenu(); }
  setActiveSection(link.dataset.section);
  const section = $("section-" + link.dataset.section);
  if (section) section.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});
$("cartButton").addEventListener("click", openCart);
$("cartBar").addEventListener("click", openCart);
$("closeCart").addEventListener("click", closeCart);
$("addMoreButton").addEventListener("click", () => showView("menu"));
$("panelCheckout").addEventListener("click", () => $("checkoutButton").click());
$("searchToggle").addEventListener("click", () => {
  const on = document.body.classList.toggle("search-open"); $("searchToggle").setAttribute("aria-expanded", String(on));
  if (on) $("searchInput").focus(); else { if (state.search) { state.search = ""; $("searchInput").value = ""; } if (state.diet !== "all") clearDiet(); $("dietFilterRow").hidden = true; renderMenu(); }
});
$("closeItemModal").addEventListener("click", closeItemModal);
$("itemBackdrop").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeItemModal(); });
$("itemModalBody").addEventListener("change", (e) => {
  /* "Pick up to 3" stops at 3 here. Before, the order was refused at payment. */
  const set = e.target.closest && e.target.closest(".option-group"), g = set && (modalItem.options || []).find((x) => x.id === set.dataset.group);
  if (g && g.type === "multi" && e.target.checked && set.querySelectorAll("input:checked").length > g.max) {
    e.target.checked = false; showToast(`${g.label}: you can pick up to ${g.max}.`); }
  updateModalButton();
});
$("itemModalBody").addEventListener("input", updateModalButton);
$("itemModalBody").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-option-tab]"); if (!tab) return;
  document.querySelectorAll("[data-option-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b === tab)));
  document.querySelectorAll("#itemModalBody .is-tabbed").forEach((set) => { set.hidden = set.dataset.group !== tab.dataset.optionTab; });
});
$("qtyMinus").addEventListener("click", () => { modalQty = Math.max(1, modalQty - 1); $("qtyValue").textContent = modalQty; updateModalButton(); });
$("qtyPlus").addEventListener("click", () => { modalQty = Math.min(MAX_QTY, modalQty + 1); $("qtyValue").textContent = modalQty; updateModalButton(); });
$("addToCartButton").addEventListener("click", () => {
  const sel = modalSelection(), item = modalItem, qty = modalQty;
  const missing = missingGroup();
  if (missing) { const set = document.querySelector(`#itemModalBody [data-group="${CSS.escape(missing.id)}"]`);
    set.classList.add("is-missing"); set.scrollIntoView({ block: "center" }); set.querySelector("input").focus({ preventScroll: true }); announce(`Choose ${missing.label}.`); return; }
  if (sel.detail.length > 600) { showToast("That is too many choices for one dish. Remove a few, or shorten the note."); return; }
  const backToCart = modalReturnToCart;
  const edit = modalEdit && state.cart.includes(modalEdit) ? modalEdit : null;
  closeItemModal();
  if (edit) { /* changed in place; joins a line that is already the same */
    const key = item.id + "|" + sel.detail, twin = state.cart.find((l) => l !== edit && l.key === key);
    if (twin) { twin.qty = Math.min(MAX_QTY, twin.qty + qty); state.cart = state.cart.filter((l) => l !== edit); }
    else Object.assign(edit, { key, detail: sel.detail, unitCents: sel.unitCents, qty });
    renderCart(); announce(`${item.name} changed.`); return;
  }
  addLine(item, qty, sel.detail, sel.unitCents);
  /* From the menu: stay on the menu (cart bar updates) so adding the next
     dish needs no extra tap. From the cart page (upsell): stay there. */
  if (backToCart) openCart();
});
$("checkoutButton").addEventListener("click", () => {
  const t = cartTotals();
  if (t.count === 0) { announce("Your cart is empty. Add something from the menu first."); $("browseMenuButton").focus(); return; }
  if (state.fulfilment === "delivery" && t.subtotal < RESTAURANT.minimumDeliveryCents) {
    showToast(`Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more to reach the ${money(RESTAURANT.minimumDeliveryCents)} delivery minimum, or switch to pickup.`);
    $("minimumWarning").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    return;
  }
  showView("checkout"); renderCart();
});
$("backToMenu").addEventListener("click", goBack);
document.querySelectorAll('input[name="fulfilment"]').forEach((r) =>
  r.addEventListener("change", () => setFulfilment(r.value)));
function fmtLocalInput(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function setWhen(value) {
  /* Closed: ASAP is not a real choice — land on Schedule, preselected,
     with the earliest slot (next opening + prep) already filled in. */
  if (value === "asap" && asapProblem()) value = "scheduled";
  state.when = value;
  document.querySelectorAll("[data-when]").forEach((b) => {
    const active = b.dataset.when === value;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-pressed", String(active));
  });
  $("scheduleField").hidden = value !== "scheduled";
  if (value === "scheduled") {
    /* Only available slots exist in the select; an untouched default
       follows fulfilment (pickup prep vs delivery prep), a customer's
       own pick is kept while it remains an available slot. */
    buildScheduleOptions();
    setFieldError($("scheduleInput"), $("scheduleError"), scheduleProblem());
    syncFloatLabels();
  }
  updateWhenUI();
}
document.querySelectorAll("[data-when]").forEach((b) =>
  b.addEventListener("click", () => { state.autoScheduled = false; setWhen(b.dataset.when); }));
function scheduleProblem() {
  const v = $("scheduleInput").value;
  if (!v && !availableScheduleSlots().length) return "There are no times to pick right now. Please call the restaurant.";
  if (!v) return "Pick a date and time for your order.";
  const when = new Date(v), now = restaurantNow();
  if (isNaN(when)) return "Pick a date and time for your order.";
  if (when < now) return "That time has already passed — pick a later time.";
  if (!isOpenNow(now) && when < earliestValidSchedule(now)) {
    const e = earliestValidSchedule(now);
    return `Earliest is ${dayLabel(e, now)} ${timeLabel(e)} — we open ${dayLabel(nextOpening(now), now)} ${timeLabel(nextOpening(now))} and need prep time.`;
  }
  if (when < new Date(now.getTime() + 30 * 60000))
    return "Give us at least 30 minutes — pick a time a little later, or choose As soon as possible.";
  if (when > new Date(now.getTime() + RESTAURANT.scheduleMaxDays * 864e5))
    return `We take scheduled orders for today and the next ${RESTAURANT.scheduleMaxDays} days — pick a sooner time.`;
  if (!isOpenNow(when)) {
    const oc = openCloseHours(when);
    return `We are closed at that time${oc ? ` (open ${oc.openLabel} – ${oc.closeLabel})` : ""} — pick a time while we are open.`;
  }
  if (state.cart.some((l) => { const it = findItem(l.itemId); return it && it.lunchWindow; }) && !lunchAvailable(when))
    return "That lunch item is only available in its lunch window — pick a weekday lunch time, or remove it from your cart.";
  if (!availableScheduleSlots(now).some((slot) => fmtLocalInput(slot) === v))
    return "That time is not available — pick one of the available times.";
  return "";
}
const onScheduleInput = () => {
  scheduleTouched = true;
  setFieldError($("scheduleInput"), $("scheduleError"), scheduleProblem());
  updateLunchWarning();
};
$("scheduleInput").addEventListener("input", onScheduleInput);
$("scheduleInput").addEventListener("change", onScheduleInput);
/* Enter moves to the next field instead of doing nothing / submitting. */
const ENTER_NEXT = { addressInput: "postalInput", unitInput: "postalInput",
  postalInput: "nameInput", notesInput: "nameInput", nameInput: "phoneInput" };
Object.entries(ENTER_NEXT).forEach(([from, to]) => {
  $(from).addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (from === "addressInput" && !$("addressSuggestions").hidden) return; // suggestion pick handles Enter
    e.preventDefault(); $(to).focus();
  });
});
$("postalInput").addEventListener("input", (e) => {
  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  e.target.value = raw.length > 3 ? raw.slice(0, 3) + " " + raw.slice(3) : raw;
  /* Flag a wrong shape as soon as it is complete enough to judge —
     a US ZIP must not silently reformat into a fake postal code. */
  let msg = "";
  if (/^\d{5}$/.test(raw)) msg = `That looks like a US ZIP code. Enter a Canadian postal code, like ${postalExample()}.`;
  else if (raw.length === 6 && !/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(raw))
    msg = `That postal code does not look right. Example: ${postalExample()}.`;
  else if (raw.length >= 3 && /^[A-Z]\d[A-Z]/.test(raw) && Object.keys(POSTAL_KM).length && !(raw.slice(0, 3) in POSTAL_KM) &&
      !(state.deliveryDistanceKm != null && !state.deliveryDistanceEstimated))
    msg = "That postal code is outside our delivery area. Choose pickup, or call us and we will see what we can do.";
  if (!msg && raw.length === 6 && state.deliveryPoint && state.deliveryPoint.fsa && raw.slice(0, 3) !== state.deliveryPoint.fsa)
    msg = `That postal code does not match the address you picked (${state.deliveryPoint.fsa}). Check the postal code, or pick the address again.`;
  setFieldError(e.target, $("postalError"), msg);
  /* A street picked without a postal code gets its area now, so the fee is the one the server will charge. */
  const pt = state.deliveryPoint;
  if (!msg && raw.length === 6 && pt && !pt.fsa) { pt.fsa = raw.slice(0, 3); setDeliveryDistance(pointKm(pt.lat, pt.lng, pt.fsa), false); }
});
let trackingStep = 0;
function setFieldError(input, errorEl, message) {
  input.setAttribute("aria-invalid", message ? "true" : "false");
  if (errorEl) { errorEl.hidden = !message; errorEl.textContent = message || ""; }
  return !message;
}
/* A street address needs a house number. (It used to refuse "700 Bedford Highway, B3M" because Bedford has other postal codes.) */
/* Examples come from the restaurant's own address and phone, so they fit wherever it is. */
const postalExample = () => ((RESTAURANT.address || "").match(/\b[A-Z]\d[A-Z] ?\d[A-Z]\d\b/i) || ["K1A 0B1"])[0].toUpperCase();
const phoneExample = () => `(${((RESTAURANT.phoneHref || "").replace(/\D/g, "").match(/^1?(\d{3})\d{7}$/) || [0, "613"])[1]}) 555-0100`;
function addressProblem() {
  const addr = $("addressInput").value.trim();
  if (!addr) return "Add your delivery address, or switch to pickup.";
  if (!/\d/.test(addr)) return "Add the house number and street, like 123 Robie Street.";
  return "";
}
function nameProblem() {
  const name = $("nameInput").value.trim();
  if (!name) return "Add your name so the restaurant knows whose order it is.";
  if (name.length < 2 || !/[a-z]/i.test(name))
    return "Add your full name so the restaurant knows whose order it is.";
  return "";
}
function phoneProblem() {
  const digits = phoneDigits();
  if (/[a-z]/i.test($("phoneInput").value) || digits.length !== 10)
    return `That number does not look right. Example: ${phoneExample()}.`;
  if (/^(\d)\1{9}$/.test(digits) || /^[01]/.test(digits))
    return `That number does not look right. Example: ${phoneExample()}.`;
  return "";
}
function postalProblem() {
  const postal = $("postalInput").value.trim().toUpperCase();
  if (!postal) return "Add your postal code so we can check the delivery area.";
  if (!/^[A-Z]\d[A-Z][ -]?\d[A-Z]\d$/.test(postal))
    return `That postal code does not look right. Example: ${postalExample()}.`;
  /* Muse: postal B4D with a picked B4C address went through unflagged. The area must match the address. */
  const pt = state.deliveryPoint;
  if (pt && /^[A-Z]\d[A-Z]$/.test(pt.fsa || "") && postal.replace(/[^A-Z0-9]/g, "").slice(0, 3) !== pt.fsa)
    return `That postal code does not match the address you picked (${pt.fsa}). Check the postal code, or pick the address again.`;
  if (!(postal.replace(/[^A-Z0-9]/g, "").slice(0, 3) in POSTAL_KM) &&
      !(state.deliveryDistanceKm != null && !state.deliveryDistanceEstimated &&
        state.deliveryDistanceKm <= RESTAURANT.deliveryZone.maxKm))
    return "That postal code is outside our delivery area. Choose pickup, or call us and we will see what we can do.";
  if (state.deliveryDistanceKm != null &&
      state.deliveryDistanceKm > RESTAURANT.deliveryZone.maxKm)
    return `That address is about ${state.deliveryDistanceKm.toFixed(1)} km away, outside our delivery area. Choose pickup, or call us and we will see what we can do.`;
  return "";
}
function validateCheckout() {
  /* First bad card wins (audit B2): delivery/schedule are checked
     before details, so Pay opens the earliest incomplete card with
     its error visible, never a later one. */
  let ok = true, firstBad = null;
  const check = (input, errorEl, message) => {
    if (!setFieldError(input, errorEl, message)) { ok = false; if (!firstBad) firstBad = input; }
  };
  if (state.fulfilment === "delivery") {
    estimateFromPostal();
    check($("addressInput"), $("addressError"), addressProblem());
    $("postalInput").value = $("postalInput").value.trim().toUpperCase();
    const pp = postalProblem();
    if (pp && /about .* km away/.test(pp))
      check($("addressInput"), $("addressError"), pp);
    else check($("postalInput"), $("postalError"), pp);
  }
  if (state.when === "scheduled")
    check($("scheduleInput"), $("scheduleError"), scheduleProblem());
  else if (lunchProblem()) {
    updateLunchWarning();
    ok = false;
    if (!firstBad) firstBad = document.querySelector('[data-when="scheduled"]');
  }
  check($("nameInput"), $("nameError"), nameProblem());
  check($("phoneInput"), $("phoneError"), phoneProblem());
  if (firstBad) {
    if (window.__openCheckoutCard) window.__openCheckoutCard(firstBad);
    firstBad.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    setTimeout(() => firstBad.focus({ preventScroll: true }), 120);
  }
  return ok;
}
[["nameInput","nameError"],["addressInput","addressError"]].forEach(([id, errId]) =>
  $(id).addEventListener("input", () => setFieldError($(id), $(errId), "")));
$("postalInput").addEventListener("input", estimateFromPostal);
/* A customer who types the address and never taps a suggestion still gets a real map point (Dec 31: QFC287 to
   QFC290 reached the driver without one). Only an exact match counts: same house number, same postal area.
   Anything else stays an estimate, and the page says so. */
let typedLookup = "";
async function findTypedAddress() {
  const text = $("addressInput").value.trim(), civic = typedCivicNumber().toLowerCase();
  const postal = $("postalInput").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (state.fulfilment !== "delivery" || state.deliveryPoint || !civic || !/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(postal)) return;
  const key = text + "|" + postal; if (typedLookup === key) return; typedLookup = key;
  const same = () => !state.deliveryPoint && $("addressInput").value.trim() === text &&
    $("postalInput").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") === postal;
  const words = (s) => String(s || "").toLowerCase().replace(/\b(street|st|road|rd|avenue|ave|drive|dr|crescent|cres|court|ct|lane|ln|boulevard|blvd|north|south|east|west)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  let hit = null;
  try {
    const q = `${text}, ${postal.slice(0, 3)} ${postal.slice(3)}`;
    const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}${nearRestaurant()}&limit=6&lang=en&bbox=-141,42,-52,72`);
    if (!res.ok) throw new Error("geocode " + res.status);
    hit = ((await res.json()).features || []).find((f) => { const p = f.properties || {}, c = f.geometry && f.geometry.coordinates, st = words(p.street);
      return c && c.length === 2 && String(p.housenumber || "").toLowerCase() === civic && st && words(text).includes(st) &&
        String(p.postcode || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) === postal.slice(0, 3); });
  } catch (e) { typedLookup = ""; /* no internet: try again next time */ }
  if (!same()) return;
  const note = $("addressStatus");
  if (!hit) {
    note.textContent = "We could not find this exact address on the map, so the distance is a guess. Tap a suggestion if you see yours, or add a delivery note for the driver.";
    note.className = "field-note status-warning"; return;
  }
  const [lng, lat] = hit.geometry.coordinates;
  state.deliveryPoint = { lat, lng, text, fsa: postal.slice(0, 3) };
  note.textContent = "Address found on the map."; note.className = "field-note status-success";
  setDeliveryDistance(pointKm(lat, lng, postal.slice(0, 3)), false);
}
$("postalInput").addEventListener("input", () => { if ($("postalInput").value.replace(/[^A-Za-z0-9]/g, "").length === 6) findTypedAddress(); });
["addressInput", "postalInput"].forEach((id) => $(id).addEventListener("change", findTypedAddress));
$("addressInput").addEventListener("blur", estimateFromPostal);
$("phoneInput").addEventListener("input", () => {
  const v = $("phoneInput").value;
  setFieldError($("phoneInput"), $("phoneError"),
    /[a-z]/i.test(v) ? "Enter digits only — no extension." : "");
});
$("phoneInput").addEventListener("blur", () => {
  const v = $("phoneInput").value.trim();
  const digits = v.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (!v) return;
  if (phoneProblem()) {
    setFieldError($("phoneInput"), $("phoneError"), phoneProblem());
    return;
  }
  setFieldError($("phoneInput"), $("phoneError"), "");
  $("phoneInput").value = `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`;
});
let placingOrder = false;
let checkoutAttemptKey = null;
window.__resetPlacing = () => { placingOrder = false; };
$("placeOrderButton").addEventListener("click", () => placeCheckoutOrder(false));
async function placeCheckoutOrder(useExpress) {
  if (placingOrder) return false;
  if (pendingPaymentOrderId) { return confirmPendingPayment("checkout", useExpress); }
  if (cartTotals().count === 0) { setPlaceNote("Your cart is empty — add something from the menu first.", "warning"); return; }
  if (state.fulfilment === "delivery" && cartTotals().subtotal < RESTAURANT.minimumDeliveryCents) {
    setPlaceNote(`Delivery minimum is ${money(RESTAURANT.minimumDeliveryCents)} — add ${money(RESTAURANT.minimumDeliveryCents - cartTotals().subtotal)} more, or switch to pickup.`, "warning");
    openCart(); return;
  }
  if (!moneyConfigReady()) {
    lastConfigRefreshAt = 0; moneyBadSince = 0;
    await refreshMoneyConfig();
    renderCart();
    if (!moneyConfigReady()) {
      setPlaceNote("Tax and delivery prices are not loading from the restaurant right now, so ordering is paused for a moment. Check your connection and try again \u2014 nothing was sent or charged.", "error");
      return;
    }
  }
  if (!validateCheckout()) { setPlaceNote("Check the highlighted fields above.", "error"); return; }
  if (!navigator.onLine) {
    setPlaceNote("You are offline — reconnect and place the order again. Your cart is saved on this device.", "warning");
    return;
  }
  if (!paymentConfigured()) {
    setPlaceNote("Card payment isn't connected yet — the restaurant can't take online orders yet. Nothing was sent or charged.", "error");
    return;
  }
  if (state.when !== "scheduled" && asapProblem()) {
    orderNeedsTime();
    return;
  }
  /* A saved or typed address with no map point: find it now, so the distance and the driver's price are right.
     If that changes the total, say so before anything is charged. */
  if (state.fulfilment === "delivery" && !state.deliveryPoint) {
    const before = cartTotals().total;
    typedLookup = "";
    setPlaceNote("Checking your address…");
    await Promise.race([findTypedAddress(), new Promise((r) => setTimeout(r, 4000))]);
    if (placingOrder) return false;
    if (cartTotals().total !== before) {
      renderCart();
      setPlaceNote(`We found your address on the map, so delivery is now ${money(cartTotals().deliveryFee)}. Check the total, then place the order again.`, "warning");
      return false;
    }
  }
    const gone = state.cart.filter((l) => { const it = findItem(l.itemId); return !it || it.soldOut; });
  if (gone.length) {
    setPlaceNote(gone.map((l) => l.name).join(", ") + " just sold out — remove it from the cart or pick a substitute, then place the order.", "error");
    return;
  }
  const t = cartTotals();
  placingOrder = true;
  $("placeOrderButton").disabled = true;
  try {
    /* Stripe deferred-intent pattern: the Payment Element is already
       mounted in Review-and-pay; submit() runs first on Pay, before
       any async order/intent work. */
    if (!paymentPanelOpen() && window.__openCheckoutCard)
      window.__openCheckoutCard($("placeOrderButton"));
    await ensurePaymentElement("checkout", t.total);
    await submitPaymentElement("checkout", useExpress);
    try {
      writeStored(LS.details, detailsSnapshot()); /* with the map point: without it the next order had no distance (QFC303) */
      writeStored(LS.lastOrder, {
        summary: state.cart.map((l) => `${l.qty} \u00d7 ${l.name}${l.detail ? " (" + l.detail + ")" : ""}`).join(", ") +
          ` \u00b7 ${money(t.subtotal)}`,
        orderedAt: Date.now(), fulfilment: state.fulfilment, tipPercent: state.tipPercent,
        lines: state.cart.map((l) => ({ itemId: l.itemId, qty: l.qty, detail: l.detail, unitCents: l.unitCents })),
      });
    } catch (e) { /* remembered device is optional */ }
    if (!CD) throw new Error("Can't reach the restaurant system. Check the internet and try again — nothing was sent or charged.");
    if (!checkoutAttemptKey) checkoutAttemptKey = "cd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
    trackingStep = 0;
    const placed = CD.placeOrder({
      idem: checkoutAttemptKey,
      fulfilment: state.fulfilment,
      customer: $("nameInput").value.trim(), phone: $("phoneInput").value.trim(),
      address: state.fulfilment === "delivery" ? [$("addressInput").value.trim(), $("unitInput").value.trim(), $("postalInput").value.trim()].filter(Boolean).join(", ") : "",
      notes: ($("notesInput") ? $("notesInput").value.trim() : ""), kitchenNote: (state.orderNote || "").trim(),
      items: state.cart.map((l) => ({ itemId: l.itemId, name: l.name, qty: l.qty, priceCents: l.unitCents, opt: l.detail })),
      foodCents: t.subtotal, feeCents: t.deliveryFee, tipCents: t.tip, taxCents: t.tax, totalCents: t.total,
      scheduledFor: state.when === "scheduled" && scheduleDate() ? restaurantWallToInstant(scheduleDate()).toISOString() : null,
      distanceKm: state.fulfilment === "delivery" ? state.deliveryDistanceKm : null,
      whatsappChallengeId: null,
      whatsappPollToken: null,
      whatsappConsent: false,
    });
    currentOrderId = placed.id;
    setPlaceNote("Confirming payment…");
    await CD.whenSynced(placed.id);
    const real = CD.getOrder(placed.id);
    if (real) currentOrderId = real.id;
    checkoutAttemptKey = null;
    writeStored(LS.currentOrder, currentOrderId);
    pendingPaymentOrderId = currentOrderId;
    pendingPaymentTotalCents = (CD.getOrder(currentOrderId) || {}).totalCents || t.total;
    /* Amount charged is locked to the server total. If the server
       total differs from what was submitted (price changed mid-
       checkout), update the Elements amount and re-submit before
       confirming — never charge a different figure silently. */
    if (pendingPaymentTotalCents !== paySurfaces.checkout.amount) {
      updateSurfaceAmount(paySurfaces.checkout, pendingPaymentTotalCents);
      renderCart();
      await submitPaymentElement("checkout", useExpress);
    }
    await confirmWithElements("checkout", currentOrderId, useExpress);
    return true;
  } catch (e) {
    setPlaceNote(plainPaymentError(e) +
      (pendingPaymentOrderId
        ? " Your order is waiting unpaid — check the card and tap Pay again, or call the restaurant."
        : " Your cart is saved — nothing was charged."), "error");
    return false;
  } finally {
    placingOrder = false;
    $("placeOrderButton").disabled = false;
    updatePlaceOrderButton();
    showPayProblem();
  }
}
/* A problem is never said where nobody can see it. */
function showPayProblem() {
  const said = $("placeOrderNote"), at = said.getBoundingClientRect();
  if (said.dataset.error && state.view === "checkout" && checkoutStep === "pay" && (at.top < 0 || at.bottom > innerHeight - 90)) said.scrollIntoView({ block: "center" });
}
function stepForStatus(status) {
  const pickup = state.fulfilment === "pickup";
  const map = pickup
    ? { awaiting_payment:0, scheduled:0, new:0, preparing:1, ready:2, delivered:3, rejected:0, cancelled:0, expired:0 }
    : { awaiting_payment:0, scheduled:0, new:0, preparing:1, ready:2, delivery:3, delivered:4, rejected:0, cancelled:0, expired:0 };
  return map[status] ?? 0;
}
function renderTrackingRecap(o) {
  const recap = $("trackingRecap");
  if (!recap || !o) return;
  /* Items + total always on tracking, payment link included (B3). */
  recap.hidden = false;
  /* Where it goes and when (Muse, Dec 22: the confirmation had neither). The time is the kitchen's
     own ready time, shown only once the restaurant has accepted; no guessed delivery time. */
  const addr = typeof o.address === "string" ? o.address : (o.address && o.address.text) || "";
  const readyReal = o.promisedReadyAt ? new Date(o.promisedReadyAt) : null;
  const ready = readyReal && !isNaN(readyReal) ? restaurantNow(readyReal) : null; /* restaurant time, like the schedule */
  const open = !["cancelled", "rejected", "expired", "delivered", "noshow"].includes(o.status);
  const whenTxt = !open || o.status === "delivery" ? "" : ready && !isNaN(ready)
    ? (o.fulfilment === "delivery" ? `Food ready about ${timeLabel(ready)}, then a driver brings it.` : `Ready for pickup about ${timeLabel(ready)}.`)
    : o.acceptBy && o.status !== "awaiting_payment" ? `If the restaurant does not accept by ${timeLabel(restaurantNow(new Date(o.acceptBy)))}, the order is cancelled and you get all your money back.`
    : "The time shows here once the restaurant accepts your order.";
  /* The one time that matters leads the screen: when the kitchen promised the food, then when the driver's own route says it arrives. */
  const coming = o.status === "delivery" && o.arrivesAt && new Date(o.arrivesAt) > Date.now() - 60000 ? restaurantNow(new Date(o.arrivesAt)) : null;
  const eta = !!coming || (o.status === "preparing" && ready && !isNaN(ready));
  $("trackingEta").hidden = !eta;
  if (coming) { $("trackingEtaLabel").textContent = "Arriving about"; $("trackingEtaTime").textContent = timeLabel(coming); }
  else if (eta) { $("trackingEtaLabel").textContent = o.fulfilment === "delivery" ? "Food ready about" : "Ready for pickup about"; $("trackingEtaTime").textContent = timeLabel(ready); }
  const call = $("trackingCall"); if (call) { call.href = RESTAURANT.phoneHref || "#"; call.hidden = !RESTAURANT.phoneHref; }
  const head = (o.fulfilment === "delivery" && addr ? `<div class="total-row"><span>Delivering to</span><span>${esc(addr)}</span></div>` : "") +
    (whenTxt && !eta ? `<p class="recap-when">${esc(whenTxt)}</p>` : "");
  recap.innerHTML = head + "<h2>What you ordered</h2>" +
    (o.items || []).map((l) =>
      `<div class="total-row"><span>${l.qty} &times; ${esc(l.name)}${l.opt ? " (" + esc(l.opt) + ")" : ""}</span><span>${money(l.priceCents * l.qty)}</span></div>`).join("") +
    (o.kitchenNote ? `<p class="recap-when">Note: ${esc(o.kitchenNote)}</p>` : "") +
    (o.feeCents ? `<div class="total-row"><span>Delivery fee</span><span>${money(o.feeCents)}</span></div>` : "") +
    ((o.now || {}).tax || o.taxCents ? `<div class="total-row"><span>Tax</span><span>${money(o.now ? o.now.tax : o.taxCents)}</span></div>` : "") +
    (o.tipCents ? `<div class="total-row"><span>Tip</span><span>${money(o.tipCents)}</span></div>` : "") +
    `<div class="total-row total-grand"><span>Total</span><span>${money(o.now ? o.now.total : o.totalCents)}</span></div>` + changedMoneyRows(o);
}
const UNREAD_NOTICE = "New message from the restaurant. Tap Message to read it.";
function syncTrackingFromEngine() {
  if (!CD || !currentOrderId) return;
  const o = CD.getOrder(currentOrderId); if (!o) return;
  state.fulfilment = o.fulfilment;
  $("trackingView").dataset.order = o.id; /* driver-chat.js reads this */
  trackingStep = stepForStatus(o.status);
  const terminal = { cancelled: "Cancelled", expired: "Payment link expired",
    rejected: "Not accepted by the restaurant" }[o.status] || "";
  renderTracking(trackingStep, terminal);
  renderTrackingRecap(o);
  if (window.drawNotify) window.drawNotify(o);
  const sched = $("trackingScheduled");
  if (sched) {
    const real = o.scheduledFor ? new Date(o.scheduledFor) : null;
    const showSched = real && !isNaN(real) &&
      (o.status === "scheduled" || real.getTime() > Date.now());
    const when = showSched ? restaurantNow(real) : null; /* shown in restaurant time, like the time picked */
    sched.hidden = !showSched;
    if (showSched)
      sched.textContent = `Scheduled for ${dayLabel(when)} ${when.toLocaleDateString("en-CA", { month: "short", day: "numeric" })} at ${timeLabel(when)}`;
  }
  const labels = { awaiting_payment:"Waiting for payment — pay below and the kitchen gets your order.", scheduled:"Scheduled and paid — the kitchen is alerted at cooking time.", new:"Paid and sent. We are waiting for the restaurant to accept it.", preparing:"The restaurant accepted your order and is cooking it now.", ready: o.fulfilment === "pickup" ? "Your order is ready at the counter." : "Your food is ready and waiting for the driver.", delivery:"The driver has your food.", delivered: o.fulfilment === "pickup" ? "Picked up. Enjoy!" : "Delivered.", rejected:"The restaurant could not take this order — refund issued in full.", cancelled:"Cancelled — any payment is refunded in full.", expired:"This payment link expired unpaid, so the order was not cooked. Call the restaurant to order again." };
  /* A recorded-but-unsent refund stays plainly visible on tracking
     (polls/reload included) — never "refunded in full" until it is. */
  const refundPending = o.refund && o.refund.status === "pending" &&
    ["cancelled", "rejected"].includes(o.status);
  const refundFailed = o.refund && o.refund.status === "failed" &&
    ["cancelled", "rejected"].includes(o.status);
  $("trackingStatus").textContent = refundPending
    ? (o.status === "rejected"
        ? "The restaurant could not take this order and the refund is recorded, but it has not reached your card yet. We keep trying by ourselves. Call the restaurant if it does not arrive in a few days."
        : "Your order is cancelled and the refund is recorded, but it has not reached your card yet. We keep trying by ourselves. Call the restaurant if it does not arrive in a few days.")
    : refundFailed
      ? "Your order is cancelled, but the refund could not be sent to your card. Please call the restaurant so they can fix it."
      : o.syncError
        ? "Sync problem: " + o.syncError
        : (o.status === "awaiting_payment" && paidHere(o.id)
          ? "Payment received. Waiting for the restaurant system to confirm; this page updates by itself. Do not pay again."
          : (labels[o.status] || o.status));
  /* Noor's rule: any order can be cancelled online until the restaurant
     accepts it; a scheduled one also not inside the owner's cutoff (the
     server checks the same). After that, the customer messages the restaurant. */
  const cut = CD.getConfig().scheduledCutoffHours;
  /* Noor: 2 hours unless the owner set a longer window. */
  const cutHours = Number(cut) > 0 ? Number(cut) : 2;
  const cancellable = !o.acceptedAt &&
    ["awaiting_payment", "new", "scheduled"].includes(o.status) &&
    (!o.scheduledFor || new Date(o.scheduledFor).getTime() - Date.now() > cutHours * 3600 * 1000);
  /* An open question has its own Cancel button. */
  const asked = !!o.change && ["pending", "paying"].includes(o.change.state);
  $("cancelOrderButton").hidden = !cancellable || asked || !$("cancelConfirm").hidden;
  if (!cancellable || asked) $("cancelConfirm").hidden = true;
  const confirming = o.status === "awaiting_payment" && paidHere(o.id);
  $("trackingHeadline").textContent = confirming ? "Confirming payment" : { awaiting_payment: "Waiting for payment", scheduled: "Scheduled",
    new: "Sent to the kitchen", preparing: "Being prepared", ready: o.fulfilment === "pickup" ? "Ready to collect" : "Ready for the driver",
    delivery: "On the way", delivered: o.fulfilment === "pickup" ? "Picked up" : "Delivered", rejected: "Not accepted",
    cancelled: "Cancelled", expired: "Payment link expired" }[o.status] || "Your order";
  /* Never say the same thing twice ("Delivered" / "Delivered."). */
  $("trackingStatus").hidden = $("trackingStatus").textContent.replace(/\.$/, "") === $("trackingHeadline").textContent;
  $("trackingMeta").textContent =
    `Order ${o.id} · ${o.fulfilment === "delivery" ? "Delivery" : "Pickup"} · ${money(o.now ? o.now.total : o.totalCents)}`;
  const payPanel = $("trackingPaymentPanel");
  if (payPanel) {
    const awaiting = o.status === "awaiting_payment" && !paidHere(o.id);
    payPanel.hidden = !awaiting;
    if (awaiting) {
      pendingPaymentOrderId = o.id;
      pendingPaymentTotalCents = o.totalCents;
      $("trackingPaymentNote").textContent = paymentConfigured()
        ? `Total ${money(o.totalCents)}. Pay by card, Apple Pay, or Google Pay — the kitchen starts once payment is confirmed.`
        : "Card payment isn't connected yet — the restaurant can't take online orders yet. Call the restaurant to finish this order.";
      $("trackingPayButton").textContent = `Pay ${money(o.totalCents)}`;
      if (paymentConfigured())
        ensurePaymentElement("tracking", o.totalCents).catch((e) => {
          $("trackingPaymentNote").textContent = plainPaymentError(e);
        });
    } else if (pendingPaymentOrderId === o.id) {
      pendingPaymentOrderId = null; pendingPaymentTotalCents = 0;
    }
  }
  /* Unread restaurant messages: badge and notice until the chat is opened.
     Once the order is delivered there is nothing left to message about. */
  const canMessage = o.status !== "delivered";
  const seenMsgs = Number(localStorage.getItem(LS.msgSeenPrefix + o.id) ||
    localStorage.getItem("cd-cust-msg-seen-" + o.id) || 0);
  const unread = canMessage && !$("chatSheet").open
    ? o.messages.filter((m) => m.from === "restaurant" && new Date(m.at).getTime() > seenMsgs).length : 0;
  const msgBtn = $("messageRestaurantButton");
  msgBtn.hidden = !canMessage;
  msgBtn.innerHTML = "Message" + (unread ? `<span class="msg-badge">${unread}</span>` : "");
  $("trackingActions").hidden = !canMessage && $("cancelOrderButton").hidden && $("messageDriverButton").hidden && $("trackingCall").hidden;
  /* Unread notice sits BESIDE the status, never replaces it (B4). */
  if (unread) { showTrackingNotice(UNREAD_NOTICE); }
  else if ($("trackingMessageNotice").textContent === UNREAD_NOTICE) showTrackingNotice("");
  renderChat(o);
  /* Substitute request: approve / decline. */
  const subPanel = $("substitutePanel");
  if (subPanel && o.change) renderOrderChange(o, subPanel);
  else if (subPanel) {
    const sub = o.substituteRequest;
    if (sub && sub.state === "pending") {
      subPanel.hidden = false;
      subPanel.innerHTML = `<h2>Substitute request</h2>
        <p>${esc(sub.item)} is not available. The restaurant proposes: <b>${esc(sub.proposal)}</b></p>
        <p class="muted small">Please answer soon — if the restaurant does not hear back in 5 minutes they will call you.</p>
        <div class="substitute-actions"><button type="button" class="btn btn-primary" id="subApprove">Approve</button>
        <button type="button" class="btn btn-secondary" id="subDecline">Decline</button></div>`;
      const answer = async (approve) => {
        try { CD.respondSubstitute(o.id, approve); await CD.whenSynced(o.id); }
        catch (e) { showTrackingNotice("Answer did not send: " + CD.plainError(e && e.message || e)); }
        syncTrackingFromEngine();
      };
      $("subApprove").onclick = () => answer(true);
      $("subDecline").onclick = () => answer(false);
    } else if (sub) {
      subPanel.hidden = false;
      subPanel.innerHTML = `<p>Substitute ${esc(sub.state)}: ${esc(sub.item)} — ${esc(sub.proposal)}</p>`;
    } else subPanel.hidden = true;
  }
}
/* Engine notifications fire on genuine changes only, but guard here
   too (Noor, Dec 18 glitch): if the shelf content signature is
   unchanged, never rebuild the menu DOM — image nodes, scroll,
   cart and filter state stay exactly as they are. Tracking and
   the connection banner still update on every notification. */
let lastShelfSignature = "";
function shelfSignature() {
  try { return JSON.stringify([RESTAURANT, MENU, CD ? CD.getConfig() : null]); }
  catch (e) { return String(Date.now()); }
}
if (CD) CD.subscribe(() => {
  applyEngineShelf();
  const sig = shelfSignature();
  if (sig !== lastShelfSignature) {
    lastShelfSignature = sig;
    renderCategories(); renderMenu(); fillRestaurantInfo(); renderCart();
    /* Hours changed: the times offered and the Open/Closed line move together (Muse #6). */
    scheduleOptionsSig = ""; refreshOpenState();
  }
  syncTrackingFromEngine(); updateOnlineBanner();
  updateWhatsAppSenderNote(CD.getConfig().whatsapp && CD.getConfig().whatsapp.senderScope);
});
/* Cancelling takes two taps: never one accidental tap. */
$("cancelOrderButton").addEventListener("click", () => {
  const o = CD && CD.getOrder(currentOrderId); if (!o) return;
  $("cancelConfirmText").textContent = o.status === "awaiting_payment"
    ? "Cancel this order? Nothing has been charged."
    : `Cancel this order? You get a full refund of ${money(o.now ? o.now.total : o.totalCents)} to your card.`;
  $("cancelOrderButton").hidden = true; $("cancelConfirm").hidden = false;
  $("keepOrderButton").focus();
});
$("keepOrderButton").addEventListener("click", () => {
  $("cancelConfirm").hidden = true; syncTrackingFromEngine(); $("cancelOrderButton").focus();
});
$("confirmCancelButton").addEventListener("click", async () => {
  if (!CD || !currentOrderId) return;
  $("cancelConfirm").hidden = true;
  CD.transition(currentOrderId, "cancelled", "Customer cancelled before acceptance", "customer");
  syncTrackingFromEngine();
  let cancelError = "";
  try { await CD.whenSynced(currentOrderId); }
  catch (e) { const m = CD.plainError(e && e.message || e);
    cancelError = /refund is recorded, but it could not be sent/i.test(m)
      ? m
      : "Cancel did not reach the restaurant: " + m +
        " Call the restaurant to be sure."; }
  syncTrackingFromEngine();
  /* After the re-render, so the plain failure is what stays on screen. */
  if (cancelError) $("trackingStatus").textContent = cancelError;
});
let selectedStars = 0;
let ratingSent = false;
$("starRow").addEventListener("click", (e) => {
  const star = e.target.closest("[data-star]");
  if (star && !ratingSent) { selectedStars = Number(star.dataset.star); renderStars(selectedStars); }
});
$("starRow").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  e.preventDefault();
  selectedStars = Math.min(5, Math.max(1, (selectedStars || 0) + (e.key === "ArrowRight" ? 1 : -1)));
  renderStars(selectedStars);
  const btn = document.querySelector(`[data-star="${selectedStars}"]`);
  if (btn) btn.focus();
});
$("submitRatingButton").addEventListener("click", async () => {
  if (!selectedStars) { $("ratingStatus").textContent = "Tap a star first, then send your rating."; $("ratingStatus").className = "field-note status-error"; return; }
  ratingSent = true;
  document.querySelectorAll("[data-star]").forEach((b) => { b.disabled = true; });
  if (CD && currentOrderId) {
    CD.rate(currentOrderId, selectedStars, $("ratingComment").value.trim());
    {
      try { await CD.whenSynced(currentOrderId); }
      catch (e) {
        ratingSent = false;
        document.querySelectorAll("[data-star]").forEach((b) => { b.disabled = false; });
        $("submitRatingButton").disabled = false;
        $("ratingStatus").textContent = "Rating did not send: " + CD.plainError(e && e.message || e);
        $("ratingStatus").className = "field-note status-error";
        return;
      }
    }
  }
  $("ratingStatus").textContent = "Thanks for rating — sent to the restaurant.";
  $("ratingStatus").className = "field-note status-success";
  $("submitRatingButton").disabled = true;
  $("submitRatingButton").textContent = "Rating sent";
});
function showTrackingNotice(message) {
  const notice = $("trackingMessageNotice");
  if (!notice) return;
  notice.hidden = !message;
  notice.textContent = message || "";
}
/* ---------- messages with the restaurant ---------- */
function markChatSeen() {
  try { localStorage.setItem(LS.msgSeenPrefix + currentOrderId, String(Date.now())); } catch (e) {}
}
function chatNote(message, isError) {
  const note = $("chatNote");
  note.hidden = !message; note.textContent = message || "";
  note.classList.toggle("is-error", !!isError);
}
function renderChat(o) {
  const sheet = $("chatSheet"), box = $("chatScroll");
  if (!sheet.open) return;
  markChatSeen();
  $("chatTitle").textContent = RESTAURANT.name;
  $("chatOrder").textContent = `Order ${o.id}, ${$("trackingHeadline").textContent.toLowerCase()}`;
  const closed = o.status === "delivered";
  $("chatForm").hidden = closed;
  $("chatQuick").hidden = closed || o.messages.some((m) => m.from === "customer");
  if (closed) chatNote("This order is complete, so messages are closed.");
  $("chatEmpty").hidden = o.messages.length > 0;
  /* Messages in a row from one side share one time, under the last. */
  const minute = (m) => m && m.at ? timeLabel(new Date(m.at)) : "";
  const html = o.messages.map((m, i) => {
    const mine = m.from === "customer", next = o.messages[i + 1];
    const last = !next || (next.from === "customer") !== mine || minute(next) !== minute(m);
    return `<li class="${mine ? "is-mine" : "is-theirs"}${last ? " is-last" : ""}"><span class="visually-hidden">${mine ? "You" : "Restaurant"}: </span><p>${esc(m.text)}</p>${last ? `<time>${minute(m)}</time>` : ""}</li>`;
  }).join("");
  const thread = $("messageThread");
  if (thread.dataset.html === html) return;
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const first = thread.dataset.html === undefined;
  thread.innerHTML = html; thread.dataset.html = html;
  if (atEnd || first) box.scrollTop = box.scrollHeight;
}
/* Keep the message field above the phone keyboard. */
function fitChat() {
  const v = window.visualViewport;
  if (!v || !$("chatSheet").open) return;
  $("chatSheet").style.setProperty("--chat-h", Math.round(v.height) + "px");
  $("chatSheet").style.setProperty("--chat-y", Math.round(v.offsetTop) + "px");
  $("chatScroll").scrollTop = $("chatScroll").scrollHeight;
}
if (window.visualViewport) {
  visualViewport.addEventListener("resize", fitChat);
  visualViewport.addEventListener("scroll", fitChat);
}
function openChat() {
  const o = CD && currentOrderId && CD.getOrder(currentOrderId); if (!o) return;
  chatNote("");
  const quick = ["Please add extra napkins", "No cutlery, please",
    o.fulfilment === "pickup" ? "I am running a few minutes late" : "Please ring the doorbell"];
  $("chatQuick").innerHTML = quick.map((q) => `<button type="button" class="chat-chip">${esc(q)}</button>`).join("");
  delete $("messageThread").dataset.html;
  $("chatSheet").showModal();
  document.body.classList.add("no-scroll");
  syncTrackingFromEngine(); fitChat();
  $("chatScroll").focus({ preventScroll: true });
}
$("messageRestaurantButton").addEventListener("click", openChat);
$("chatClose").addEventListener("click", () => $("chatSheet").close());
$("chatSheet").addEventListener("click", (e) => { if (e.target === $("chatSheet")) $("chatSheet").close(); });
$("chatSheet").addEventListener("close", () => { document.body.classList.remove("no-scroll"); syncTrackingFromEngine(); });
/* A quick message fills the field; the customer still presses Send. */
$("chatQuick").addEventListener("click", (e) => {
  const chip = e.target.closest(".chat-chip"); if (!chip) return;
  $("messageInput").value = chip.textContent; $("messageInput").focus();
});
async function sendMessage() {
  const field = $("messageInput"), text = field.value.trim();
  if (!text) { field.focus(); return; }
  if (!CD || !currentOrderId || $("sendMessageButton").disabled) return;
  $("sendMessageButton").disabled = true;
  field.value = ""; chatNote("Sending…");
  CD.addMessage(currentOrderId, "customer", text);
  syncTrackingFromEngine();
  $("chatScroll").scrollTop = $("chatScroll").scrollHeight;
  try {
    await CD.whenSynced(currentOrderId);
    chatNote("Sent"); announce("Message sent.");
  } catch (e) {
    /* Give the words back so nothing has to be typed twice. */
    if (!field.value) field.value = text;
    chatNote("Not sent. " + CD.plainError(e && e.message || e), true);
  } finally { $("sendMessageButton").disabled = false; }
}
$("chatForm").addEventListener("submit", (e) => { e.preventDefault(); sendMessage(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (!$("itemBackdrop").hidden) closeItemModal(); else if (state.view === "cart") closeCart(); }
  if ((e.key === "Enter" || e.key === " ") && e.target.classList &&
      e.target.classList.contains("menu-item")) {
    e.preventDefault();
    openItem(findItem(e.target.dataset.item));
  }
});

/* ---------- smart address autocomplete ----------
   Photon (OpenStreetMap data, no API key), debounced, nearest the restaurant first.
   Production at scale may need paid geocoding (Google/Mapbox) — Photon is
   a free community service with fair-use limits, so we debounce, cache,
   cap results, and never call it per keystroke. Manual typing always works. */
/* Only when a restaurant has no map point yet: the search then covers the whole country. */
const nearRestaurant = () => RESTAURANT.lat != null && RESTAURANT.lon != null ? `&lat=${RESTAURANT.lat}&lon=${RESTAURANT.lon}` : "";
let addressTimer = null, addressAbort = null, addressCache = {}, addressActive = -1, addressResults = [];
function addressLabel(p) {
  const street = [p.housenumber, p.street || p.name].filter(Boolean).join(" ");
  return [street, p.city || p.town || p.village, p.state, p.postcode].filter(Boolean).join(", ");
}
function closeSuggestions() {
  $("addressSuggestions").hidden = true;
  $("addressInput").setAttribute("aria-expanded", "false");
  $("addressInput").removeAttribute("aria-activedescendant");
  addressActive = -1;
}
function typedCivicNumber() {
  const m = ($("addressInput").value || "").trim().match(/^(\d+[A-Za-z]?)\b/);
  return m ? m[1] : "";
}
function suggestionLabel(p) {
  const civic = typedCivicNumber();
  const label = addressLabel(p);
  /* Suggestions often name only the street. The house number the
     customer typed must survive — in the list and in the field. */
  return civic && !p.housenumber && !label.startsWith(civic) ? `${civic} ${label}` : label;
}
function showSuggestions(features) {
  /* One row per distinct address (Muse, Dec 22: five identical rows). */
  const seen = new Set();
  features = features.filter((f) => {
    const k = suggestionLabel(f.properties || {}).toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(k)) return false; seen.add(k); return true;
  });
  addressResults = features;
  const list = $("addressSuggestions");
  if (!features.length) { closeSuggestions(); return; }
  list.innerHTML = features.map((f, i) =>
    `<li role="option" id="addr-opt-${i}" data-addr="${i}" aria-selected="false">${esc(suggestionLabel(f.properties))}</li>`).join("");
  list.hidden = false; $("addressCredit").hidden = false;
  $("addressInput").setAttribute("aria-expanded", "true");
  addressActive = -1;
}
function pickSuggestion(i) {
  const f = addressResults[i]; if (!f) return;
  const p = f.properties;
  const civic = p.housenumber || typedCivicNumber();
  const street = p.street || p.name || "";
  $("addressInput").value = [civic && !street.startsWith(civic) ? civic : "", street]
    .filter(Boolean).join(" ") || suggestionLabel(p);
  if (p.postcode) $("postalInput").value = p.postcode;
  state.pickedPostal = p.postcode ? $("postalInput").value.trim() : "";
  $("addressInput").removeAttribute("aria-invalid");
  setFieldError($("addressInput"), $("addressError"), "");
  $("addressStatus").textContent = p.city ? `${p.city}${p.postcode ? " · " + p.postcode : ""}` : "";
  const coords = f.geometry && f.geometry.coordinates;
  if (coords && coords.length === 2)
    { state.deliveryPoint = { lat: coords[1], lng: coords[0], text: $("addressInput").value.trim(),
        fsa: String(p.postcode || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) };
      setDeliveryDistance(pointKm(coords[1], coords[0], state.deliveryPoint.fsa), false); }
  else estimateFromPostal();
  /* Picking a suggestion revalidates immediately: a stale
     outside-area error never survives a valid pick (audit B5). */
  setFieldError($("postalInput"), $("postalError"),
    p.postcode ? postalProblem() : "");
  closeSuggestions();
  syncFloatLabels();
  /* Unit is optional: jump to the next field actually needed. */
  const next = !$("postalInput").value.trim() ? $("postalInput")
    : [...document.querySelectorAll("#panelDelivery .card-continue, #stickyPlaceButton")].find((b) => b.getClientRects().length) || $("placeOrderButton");
  next.focus();
}
async function fetchSuggestions(q) {
  if (addressCache[q]) { showSuggestions(addressCache[q]); return; }
  if (addressAbort) addressAbort.abort();
  addressAbort = new AbortController();
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}${nearRestaurant()}&limit=6&lang=en&bbox=-141,42,-52,72`;
    const res = await fetch(url, { signal: addressAbort.signal });
    if (!res.ok) throw new Error("geocode " + res.status);
    const data = await res.json();
    let features = (data.features || []).filter((f) => f.properties && (f.properties.street || f.properties.name));
    /* In Canada, and near the restaurant before the same street name somewhere else. */
    const far = (f) => { const c = f.geometry && f.geometry.coordinates;
      return (f.properties.countrycode && f.properties.countrycode !== "CA" ? 1e5 : 0) + (c && RESTAURANT.lat != null && distanceKm(RESTAURANT.lat, RESTAURANT.lon, c[1], c[0]) > 60 ? 1 : 0); };
    features.sort((a, b) => far(a) - far(b));
    features = features.slice(0, 5);
    addressCache[q] = features;
    $("addressStatus").textContent = features.length ? "" : "No matches — keep typing or enter it manually.";
    $("addressStatus").className = "field-note" + (features.length ? "" : " status-warning");
    showSuggestions(features);
  } catch (err) {
    if (err.name === "AbortError") return;
    closeSuggestions();
    $("addressStatus").textContent = "Suggestions unavailable right now — type your address manually.";
    $("addressStatus").className = "field-note status-warning";
  }
}
$("addressInput").addEventListener("input", (e) => {
  /* Typing changes the address, so the picked point no longer applies, unless the text is back to
     exactly the address that was picked (Muse: the same address retyped cost $15, not $18). */
  const pt = state.deliveryPoint || state.lastPickedPoint;
  if (pt && pt.text && e.target.value.trim().toLowerCase() === pt.text.toLowerCase()) {
    state.deliveryPoint = pt;
    if (pt.postal && !$("postalInput").value.trim()) { $("postalInput").value = pt.postal; state.pickedPostal = pt.postal; syncFloatLabels(); }
    restorePickedDistance(); closeSuggestions(); return;
  }
  if (state.deliveryPoint) state.lastPickedPoint = state.deliveryPoint;
  state.deliveryPoint = null;
  if (state.deliveryDistanceKm != null && !state.deliveryDistanceEstimated) setDeliveryDistance(null, false);
  /* The postal code a pick filled in belongs to that address: a new address drops it, and the
     fee it gave, until a new pick or a typed postal code (Muse: old B3H quote stayed). */
  const oldFsa = (state.lastPickedPoint && state.lastPickedPoint.fsa) || "";
  const postalNow = $("postalInput").value.trim();
  if (postalNow && (postalNow === state.pickedPostal ||
      (oldFsa && postalNow.toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(oldFsa)))) {
    if (state.lastPickedPoint) state.lastPickedPoint.postal = postalNow;
    $("postalInput").value = ""; state.pickedPostal = "";
    $("addressStatus").textContent = "";
    if (state.deliveryDistanceEstimated) setDeliveryDistance(null, false);
    setFieldError($("postalInput"), $("postalError"), ""); syncFloatLabels();
  }
  const q = e.target.value.trim();
  clearTimeout(addressTimer);
  if (q.length < 3) { closeSuggestions(); return; }
  addressTimer = setTimeout(() => fetchSuggestions(q), 350);
});
$("addressInput").addEventListener("keydown", (e) => {
  const list = $("addressSuggestions");
  if (list.hidden) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    addressActive = e.key === "ArrowDown"
      ? Math.min(addressResults.length - 1, addressActive + 1)
      : Math.max(0, addressActive - 1);
    [...list.children].forEach((li, i) => {
      li.classList.toggle("is-active", i === addressActive);
      li.setAttribute("aria-selected", String(i === addressActive));
    });
    $("addressInput").setAttribute("aria-activedescendant", "addr-opt-" + addressActive);
  } else if (e.key === "Enter" && addressActive >= 0) {
    e.preventDefault(); pickSuggestion(addressActive);
  } else if (e.key === "Escape") closeSuggestions();
});
$("addressSuggestions").addEventListener("click", (e) => {
  const li = e.target.closest("[data-addr]");
  if (li) pickSuggestion(Number(li.dataset.addr));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".address-wrap")) closeSuggestions();
});
$("useLocationButton").addEventListener("click", () => {
  if (!navigator.geolocation) {
    $("addressStatus").textContent = "Location is not available on this device — type your address.";
    $("addressStatus").className = "field-note status-warning";
    return;
  }
  $("addressStatus").textContent = "Finding your location…";
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try {
      const { latitude, longitude } = pos.coords;
      const res = await fetch(`https://photon.komoot.io/reverse?lat=${latitude}&lon=${longitude}&lang=en`);
      if (!res.ok) throw new Error("reverse " + res.status);
      const data = await res.json();
      const f = (data.features || [])[0];
      if (!f) throw new Error("no result");
      addressResults = [f]; pickSuggestion(0);
      $("addressStatus").textContent = "Location added — check the address is right.";
      $("addressStatus").className = "field-note status-success";
    } catch (err) {
      $("addressStatus").textContent = "Could not turn your location into an address — type it manually.";
      $("addressStatus").className = "field-note status-warning";
    }
  }, () => {
    $("addressStatus").textContent = "Location permission was not given — type your address manually.";
    $("addressStatus").className = "field-note status-warning";
  }, { timeout: 10000, maximumAge: 60000 });
});

/* Focus trap: Tab stays inside the open modal. */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const container = !$("itemBackdrop").hidden ? $("itemModal") : null;
  if (!container) return;
  const focusables = [...container.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === container)) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault(); first.focus();
  }
});
/* Checkout is two pages (Noor, Dec 31): "Checkout" with address, time, details, tip and total, then "Payment" with the
   wallets and the card form. The button on the first page never pays; it checks the details and turns the page. */
let checkoutStep = "details";
function setCheckoutStep(step, opts) {
  opts = opts || {};
  checkoutStep = step; $("checkoutView").dataset.step = step;
  $("checkoutTitle").textContent = step === "pay" ? "Payment" : "Checkout";
  $("backToMenu").setAttribute("aria-label", step === "pay" ? "Back to your details" : "Back to your order");
  if (step === "pay") {
    const when = state.when === "scheduled" && scheduleDate() ? `${dayLabel(scheduleDate())} ${timeLabel(scheduleDate())}` : $("whenNow").textContent;
    $("payFor").textContent = [state.fulfilment === "delivery" ? `Delivery to ${$("addressInput").value.trim()}` : "Pickup", when, $("nameInput").value.trim()].filter(Boolean).join(" \u00b7 ");
    if (opts.push) { histIdx += 1; curHistIdx = histIdx; history.pushState({ view: "checkout", step: "pay", idx: histIdx }, ""); }
    ensureCheckoutPaymentElement().catch(() => {});
  }
  updatePlaceOrderButton();
  if (!opts.stay) window.scrollTo({ top: 0, behavior: "instant" });
  if (step === "pay" && opts.push) { $("checkoutTitle").focus({ preventScroll: true }); announce("Payment. Choose how to pay."); }
}
function syncStickyButton() {
  const s = $("stickyPlaceButton"), btn = $("placeOrderButton"); if (!s || !btn) return;
  const go = checkoutStep === "details" && /^Pay /.test(btn.textContent);
  s.innerHTML = go ? `<span>Continue to payment</span><span>${esc(btn.textContent.replace(/^Pay /, ""))}</span>` : esc(btn.textContent);
  s.classList.toggle("btn-split", go); s.classList.toggle("is-blocked", btn.classList.contains("is-blocked"));
}
async function continueToPayment() {
  const t = cartTotals();
  if (t.count === 0) { openCart(); return; }
  if (pendingPaymentOrderId) { setCheckoutStep("pay", { push: true }); return; }
  if (state.fulfilment === "delivery" && t.subtotal < RESTAURANT.minimumDeliveryCents) {
    showToast(`Add ${money(RESTAURANT.minimumDeliveryCents - t.subtotal)} more for delivery, or switch to pickup.`); openCart(); return; }
  if (!moneyConfigReady()) {
    lastConfigRefreshAt = 0; moneyBadSince = 0; await refreshMoneyConfig(); renderCart();
    if (!moneyConfigReady()) { showToast("Tax and delivery prices are not loading. Check the internet and try again."); return; }
  }
  if (!validateCheckout()) return;
  if (state.when !== "scheduled" && asapProblem()) { orderNeedsTime(); return; }
  setCheckoutStep("pay", { push: true });
}
/* The kitchen stopped taking orders for now while the customer was filling in the page. */
function orderNeedsTime() {
  const why = asapProblem(); setWhen("scheduled"); setCheckoutStep("details", { stay: true });
  showToast(`${why} Your order is set for ${dayLabel(scheduleDate())} ${timeLabel(scheduleDate())}. Check the time, then continue.`);
  $("scheduleInput").scrollIntoView({ block: "center" });
}
$("stickyPlaceButton").addEventListener("click", () => checkoutStep === "details" ? continueToPayment() : $("placeOrderButton").click());
$("payEdit").addEventListener("click", goBack);
/* A field that needs fixing is on the first page, the card form on the second. */
window.__openCheckoutCard = (el) => { const step = el && el.closest(".pay-part") ? "pay" : "details"; if (step !== checkoutStep) setCheckoutStep(step, { stay: true }); };
if ($("editCartButton")) $("editCartButton").addEventListener("click", openCart);
/* ---------- Stripe payment (Payment Element, deferred intent) ----------
   The Payment Element mounts visibly in Review-and-pay BEFORE the
   order exists (deferred-intent pattern): Elements is created with
   mode/amount/currency, the amount follows the cart total, Pay runs
   elements.submit() first, then the order + PaymentIntent are
   created server-side (amount locked to the server total), then
   stripe.confirmPayment(). Card, Apple Pay and Google Pay all come
   through the one element; card details never touch our code. */
let pendingPaymentOrderId = null, pendingPaymentTotalCents = 0;
let stripePromise = null, stripeClient = null;
const paySurfaces = {
  checkout: { boxId: "paymentElement", expressBoxId: "expressCheckoutElement", expressWrapId: "expressCheckoutBox", elements: null, expressElements: null, amount: 0, mounting: null },
  tracking: { boxId: "trackingPaymentElement", expressBoxId: "trackingExpressCheckoutElement", expressWrapId: "trackingExpressCheckoutBox", elements: null, expressElements: null, amount: 0, mounting: null },
};
function updateSurfaceAmount(surf, amount) {
  /* Never let a payment-library hiccup break cart rendering. */
  try { if (surf.elements && surf.elements.update) surf.elements.update({ amount }); } catch (e) {}
  try { if (surf.expressElements && surf.expressElements.update) surf.expressElements.update({ amount }); } catch (e) {}
  surf.amount = amount;
}
function paymentConfigured() {
  return !!(CD && CD.config && CD.config.stripePublishableKey && (paymentIsTest() || payAccount()));
}
function paymentIsTest() {
  return !!(CD && CD.config && /^pk_test/.test(CD.config.stripePublishableKey || ""));
}
/* The restaurant's own Stripe account. Without one, test payments use PlateBy's; real cards are never taken. */
function payAccount() {
  const p = (CD && CD.getConfig && CD.getConfig().pay) || {};
  return p[paymentIsTest() ? "test" : "live"] || null;
}
let stripeFor = null;
/* One Stripe form belongs to one account. If the restaurant just connected its bank, the open form is made again. */
function stripeNow(Ctor) {
  const account = payAccount();
  if (!stripeClient || stripeFor !== account) {
    Object.values(paySurfaces).forEach((s) => { s.elements = null; s.expressElements = null; s.amount = 0;
      const w = $(s.expressWrapId); if (w) w.hidden = true; });
    stripeClient = Ctor(CD.config.stripePublishableKey, account ? { stripeAccount: account } : undefined);
    stripeFor = account;
  }
  return stripeClient;
}
/* The server decides which account is paid. Never confirm a card on another one. */
async function sameAccount(started) {
  if ((started.account || null) === stripeFor) return started.client_secret;
  try { await CD.syncNow(); } catch (e) { /* the next try asks again */ }
  stripeClient = null; stripeFor = null;
  Object.values(paySurfaces).forEach((s) => { s.elements = null; s.expressElements = null; s.amount = 0; });
  setTimeout(() => { ensureCheckoutPaymentElement().catch(() => {}); syncTrackingFromEngine(); }, 0);
  throw new Error("The card form was updated. Enter your card again. Nothing was charged.");
}
function updatePaymentLabels() {
  const setupNote = $("paymentSetupNote");
  if (setupNote) setupNote.textContent = !paymentConfigured()
    ? "Card payment isn't connected yet — the restaurant can't take online orders yet."
    : paymentIsTest()
      ? "Test payment mode — pay with a Stripe test card. No real money is charged."
      : "";
  const stripeNote = $("paymentStripeNote");
  if (stripeNote) stripeNote.textContent =
    "Secure payment by Stripe.";
}
/* Raw Stripe integration errors never reach the customer. Genuine
   card messages (declined, incorrect number…) are already plain. */
/* The engine turns a refused order into one general sentence. Keep the
   server's own reason for the last order attempt, so the customer is told
   what to fix. Only order placing is read; nothing is changed. */
let lastOrderRefusal = "";
let unknownRestaurant = !!window.__cdUnknownRestaurant;
window.__cdShowUnknownRestaurant = () => { unknownRestaurant = true; if (!contentLoaded)
  missingNow(); };
const pageFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  /* Quote = charge (Muse/Noor, Dec 22: $5 delivery quoted, $15 charged). The engine sends only the
     address text, so the server fell back to its postal-code table. Add the point the customer picked
     (the server then prices that exact distance, the same way this page did) and the total this page
     showed (the server refuses the order, uncharged, if its own total is different). */
  try {
    if (init && typeof init.body === "string" && /\/rpc\/place_order(\?|$)/.test(String((input && input.url) || input))) {
      const b = JSON.parse(init.body);
      if (b && b.p && b.p.slug) {
        const t = cartTotals();
        if (b.p.fulfilment === "delivery" && state.deliveryPoint && !state.deliveryDistanceEstimated) {
          b.p.lat = state.deliveryPoint.lat; b.p.lng = state.deliveryPoint.lng; b.p.road = true;
        }
        b.p.quoted_total_cents = t.subtotal + t.deliveryFee + t.tax + (Number(b.p.tip_cents) || 0);
        init = Object.assign({}, init, { body: JSON.stringify(b) });
      }
    }
  } catch (e) { /* the order still goes; the server's own checks stand */ }
  const res = await pageFetch(input, init);
  try {
    /* Read the reason before handing the response back, so the first error shown is the real
       one (Muse, Dec 22: the first Pay said "can't reach", the second showed the first's reason). */
    /* A link to a restaurant that does not exist: the shelf call says so; the engine only says
       "something went wrong", which the page showed as a connection problem (Muse, Dec 22). */
    if (!res.ok && /\/rpc\/get_(public|preview)_shelf(\?|$)/.test(String(input && input.url || input)))
      await res.clone().json().then((d) => {
        if (/not available|not found/i.test(String((d && d.message) || ""))) {
          unknownRestaurant = true;
          if (!contentLoaded) setTimeout(() => { if (!contentLoaded)
            missingNow(); }, 0);
        }
      }).catch(() => {});
    if (!res.ok && /\/rpc\/place_order(\?|$)/.test(String(input && input.url || input)))
      await res.clone().json().then((d) => { lastOrderRefusal = String((d && (d.message || d.hint)) || ""); }).catch(() => {});
  } catch (e) { /* reading the reason is optional */ }
  return res;
};
function orderRefusalText() {
  const m = lastOrderRefusal;
  const dish = (key) => { const it = findItem(key); return it ? it.name : "A dish in your cart"; };
  let r;
  if ((r = /item not on the menu: (.+)$/i.exec(m))) return `${dish(r[1].trim())} can't be ordered online right now. Remove it from your cart, then try again.`;
  if ((r = /^choose (.+) for (.+)$/i.exec(m))) return `Pick the ${r[1].toLowerCase()} for ${r[2]}, then try again.`;
  if ((r = /^unknown option for (.+?):/i.exec(m))) return `One of the choices for ${r[1]} is no longer offered. Remove it from your cart and add it again.`;
  if (/time slot is full/i.test(m)) return "That time is fully booked. Pick another time.";
  if (/scheduled time is in the past/i.test(m)) return "That time has already passed. Pick a later time.";
  if (/scheduled too far ahead/i.test(m)) return "That time is too far ahead. Pick a sooner time.";
  if (/tip out of range|pickup tip/i.test(m)) return "The tip could not be used. Change the tip, then try again.";
  if (/not taking orders/i.test(m)) return "The restaurant is not taking online orders right now. Call them to order.";
  return "";
}
function plainPaymentError(e) {
  const refused = !pendingPaymentOrderId && orderRefusalText();
  lastOrderRefusal = "";
  if (refused) return refused;
  const m = String((e && e.message) || e || "");
  if (/elements\.submit|confirmPayment|clientSecret|client_secret|integration|payment ?element|publishable|api key|stripe\.js|payment_method|automatic payment|allowed_payment|configured through|collected through/i.test(m))
    return "Payment could not be completed. Check the card and try again — nothing was charged.";
  if (/declin|insufficient|incorrect|expired|invalid card|card number|cvc|security code|processing error/i.test(m))
    return m;
  return CD ? CD.plainError(m) : (m || "Payment could not be completed — nothing was charged.");
}
function loadStripe() {
  if (!paymentConfigured())
    return Promise.reject(new Error("Card payment isn't connected yet — the restaurant can't take online orders yet."));
  if (window.Stripe) return Promise.resolve(window.Stripe);
  if (!stripePromise) stripePromise = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = "https://js.stripe.com/v3/";
    sc.onload = () => window.Stripe ? resolve(window.Stripe)
      : reject(new Error("Card payment could not load. Check the internet and try again."));
    sc.onerror = () => { stripePromise = null; reject(new Error("Card payment could not load. Check the internet and try again.")); };
    document.head.appendChild(sc);
  });
  return stripePromise;
}
function stripeLook() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  const probe = document.createElement("i"); probe.className = "brand-probe"; document.body.appendChild(probe);
  const brand = getComputedStyle(probe).color; probe.remove();
  return { theme: document.documentElement.dataset.theme === "dark" ? "night" : "stripe",
    variables: { colorPrimary: brand, colorBackground: v("--ground"), colorText: v("--ink"),
      colorDanger: v("--danger"), borderRadius: "8px", fontSizeBase: "16px", fontFamily: "Arial, sans-serif" } };
}
/* A theme change after the card form is up restyles it in place. */
new MutationObserver(() => {
  Object.values(paySurfaces).forEach((s) => { try { if (s.elements) s.elements.update({ appearance: stripeLook() }); } catch (e) {} });
}).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
async function ensurePaymentElement(surface, amountCents) {
  const surf = paySurfaces[surface];
  const amount = Math.max(0, Math.round(amountCents || 0));
  if (surf.elements && stripeFor !== payAccount()) { surf.elements = null; surf.expressElements = null; surf.amount = 0; }
  if (surf.elements) {
    if (amount > 0 && amount !== surf.amount) updateSurfaceAmount(surf, amount);
    return surf.elements;
  }
  if (surf.mounting) { await surf.mounting; return ensurePaymentElement(surface, amount); }
  if (amount <= 0) return null;
  surf.mounting = (async () => {
    const StripeCtor = await loadStripe();
    stripeNow(StripeCtor);
    /* No paymentMethodTypes: deferred Elements must match the
       server PaymentIntent's automatic_payment_methods, otherwise
       Stripe refuses confirmation. Dashboard-enabled methods
       (card + Apple Pay + Google Pay) show automatically. */
    surf.elements = stripeClient.elements({
      mode: "payment", amount, currency: "cad", appearance: stripeLook(),
    });
    surf.amount = amount;
    /* Wallets live ONLY in the Express Checkout button above
       (Noor Dec 18: Apple Pay showed twice — black Express button
       AND an Apple Pay tab here). Payment Element = card only. */
    const el = surf.elements.create("payment", {
      wallets: { applePay: "never", googlePay: "never" },
    });
    const box = $(surf.boxId);
    box.innerHTML = "";
    el.mount(box);
    mountExpressCheckout(surface, amount);
  })();
  try { await surf.mounting; }
  catch (e) { surf.elements = null; surf.expressElements = null; surf.amount = 0; throw e; }
  finally { surf.mounting = null; }
  return surf.elements;
}
/* Express Checkout Element: the one-click Apple Pay / Google Pay
   buttons above the card fields. It gets its OWN Elements instance
   (same deferred mode/amount/currency) so elements.submit() for a
   wallet never validates the empty card form, and the proven card
   flow is untouched. The wrap stays hidden until Stripe reports a
   wallet is actually available on this device/domain — no empty
   box, and no fake button when Apple Pay domain registration or
   the device wallet is missing. */
function mountExpressCheckout(surface, amount) {
  const surf = paySurfaces[surface];
  try {
    surf.expressElements = stripeClient.elements({
      mode: "payment", amount, currency: "cad",
    });
    const express = surf.expressElements.create("expressCheckout", {
      paymentMethods: { link: "never", paypal: "never", amazonPay: "never", klarna: "never" },
    });
    express.on("ready", (e) => {
      const m = (e && e.availablePaymentMethods) || {};
      const wrap = $(surf.expressWrapId);
      if (wrap) wrap.hidden = !(m.applePay || m.googlePay);
    });
    express.on("click", (event) => {
      if (surface === "checkout" && !pendingPaymentOrderId &&
          (placingOrder || cartTotals().count === 0 || !moneyConfigReady() || !validateCheckout())) {
        if (!placingOrder && cartTotals().count > 0 && moneyConfigReady())
          setPlaceNote("Check the highlighted fields above, then tap Apple Pay or Google Pay again.", "error");
        event.reject();
        return;
      }
      event.resolve({ lineItems: [{ name: "Order total", amount: surf.amount }] });
    });
    express.on("confirm", async (event) => {
      const ok = surface === "checkout"
        ? await placeCheckoutOrder(true)
        : await confirmPendingPayment("tracking", true);
      if (!ok && event.paymentFailed) {
        try { event.paymentFailed({ reason: "fail" }); } catch (e) { /* note already shown */ }
      }
    });
    express.on("cancel", () => { /* customer closed the wallet sheet; nothing sent */ });
    const box = $(surf.expressBoxId);
    if (box) { box.innerHTML = ""; express.mount(box); }
  } catch (e) {
    /* Wallets are an addition, never a blocker: card flow continues. */
    surf.expressElements = null;
    const wrap = $(surf.expressWrapId);
    if (wrap) wrap.hidden = true;
  }
}
function paymentPanelOpen() { return checkoutStep === "pay"; }
function ensureCheckoutPaymentElement() {
  /* Mount only while the payment page is open: a Payment
     Element mounted inside a display:none collapsed card can come
     up with a collapsed iframe. Stripe.js itself preloads earlier. */
  if (!paymentConfigured() || state.view !== "checkout" || !paymentPanelOpen())
    return Promise.resolve(null);
  const total = cartTotals().total;
  if (total <= 0) return Promise.resolve(null);
  return ensurePaymentElement("checkout", total).catch((e) => {
    setPlaceNote(plainPaymentError(e), "error");
    throw e;
  });
}
function syncCheckoutPaymentAmount(totalCents) {
  const surf = paySurfaces.checkout;
  if (surf.elements && totalCents > 0 && totalCents !== surf.amount && !placingOrder) {
    updateSurfaceAmount(surf, totalCents);
  } else if (!surf.elements && state.view === "checkout" && paymentPanelOpen() && totalCents > 0 && paymentConfigured()) {
    ensureCheckoutPaymentElement().catch(() => {});
  }
}
async function submitPaymentElement(surface, useExpress) {
  const surf = paySurfaces[surface];
  const elements = useExpress ? surf.expressElements : surf.elements;
  if (!elements)
    throw new Error("Card payment could not load. Check the internet and try again — nothing was charged.");
  const { error } = await elements.submit();
  if (error) throw new Error(error.message || "Check the card details and try again.");
}
async function confirmWithElements(surface, orderId, useExpress) {
  const clientSecret = await sameAccount(await CD.createPaymentIntent(orderId));
  const result = await stripeClient.confirmPayment({
    elements: useExpress ? paySurfaces[surface].expressElements : paySurfaces[surface].elements,
    clientSecret,
    confirmParams: { return_url: location.href.split("?")[0] + "?" + (CD && CD.config && CD.config.slug ? "restaurant=" + encodeURIComponent(CD.config.slug) + "&" : "") + "paid=" + encodeURIComponent(orderId) },
    redirect: "if_required",
  });
  if (result && result.error)
    throw new Error(result.error.message || "Payment did not go through. Check the card and try again — nothing was charged.");
  await finishPaidOrder(orderId);
}
/* Orders paid in this browser in the last 30 minutes. Stripe has taken the money, but the
   restaurant system can take a few seconds to record it; until then the order still reads
   "awaiting_payment". Without this the Pay button came back and a customer could pay twice. */
const PAID_HERE_KEY = "cd-paid-here";
function paidHereMap() { try { return JSON.parse(sessionStorage.getItem(PAID_HERE_KEY) || "{}") || {}; } catch (e) { return {}; } }
function markPaidHere(id) {
  try { const m = paidHereMap(); m[id] = Date.now();
    Object.keys(m).forEach((k) => { if (Date.now() - m[k] > 30 * 60000) delete m[k]; });
    sessionStorage.setItem(PAID_HERE_KEY, JSON.stringify(m)); } catch (e) { /* private mode: best effort */ }
}
function paidHere(id) { const t = paidHereMap()[id]; return !!t && Date.now() - t < 30 * 60000; }
async function finishPaidOrder(orderId) {
  markPaidHere(orderId);
  currentOrderId = orderId;
  writeStored(LS.currentOrder, orderId);
  state.orderPlaced = true;
  selectedStars = 0; ratingSent = false; renderStars(0);
  $("submitRatingButton").disabled = false;
  $("submitRatingButton").textContent = "Send rating";
  $("ratingStatus").textContent = "";
  $("ratingComment").value = "";
  const order = CD.getOrder(orderId);
  if (order) renderTrackingRecap(order);
  state.cart = []; state.orderNote = ""; saveCart();
  showView("tracking");
  syncTrackingFromEngine();
  let flipped = false;
  for (let i = 0; i < 8 && !flipped; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try { await CD.syncNow(); } catch (e) { /* keep polling */ }
    const now = CD.getOrder(orderId);
    flipped = !!now && now.status !== "awaiting_payment";
    syncTrackingFromEngine();
  }
  if (flipped) {
    pendingPaymentOrderId = null; pendingPaymentTotalCents = 0;
    checkoutAttemptKey = null;
  } else {
    $("trackingStatus").textContent =
      "Payment received — waiting for the restaurant system to confirm. Keep this page open; it updates by itself.";
  }
}
/* Retry path: order already created and waiting unpaid (checkout
   retry or tracking/payment-link panel). Same deferred pattern:
   element mounted with the order total, submit() first on Pay. */
async function confirmPendingPayment(where, useExpress) {
  if (!pendingPaymentOrderId || placingOrder) return false;
  const orderId = pendingPaymentOrderId;
  const note = (msg, kind) => {
    if (where === "tracking") $("trackingPaymentNote").textContent = msg;
    else setPlaceNote(msg, kind);
  };
  placingOrder = true;
  $("placeOrderButton").disabled = true;
  note("Confirming payment…");
  try {
    if (where === "checkout" && !paymentPanelOpen() && window.__openCheckoutCard)
      window.__openCheckoutCard($("placeOrderButton"));
    await ensurePaymentElement(where, pendingPaymentTotalCents);
    await submitPaymentElement(where, useExpress);
    await confirmWithElements(where, orderId, useExpress);
    return true;
  } catch (e) {
    note(plainPaymentError(e) + " If money left your account, do not pay again — call the restaurant. Otherwise check the card and try again.", "error");
    return false;
  } finally {
    placingOrder = false;
    $("placeOrderButton").disabled = false;
    updatePlaceOrderButton();
    if (where === "checkout") showPayProblem();
  }
}
$("trackingPayButton").addEventListener("click", () => confirmPendingPayment("tracking"));
/* Sensitive params never stay in the address bar/history (M16):
   capture first, then scrub pay/token/invite/paid via replaceState,
   keeping restaurant/theme/host params the page still needs. */
function scrubSensitiveParams() {
  try {
    const url = new URL(location.href);
    let changed = false;
    ["pay", "token", "invite", "paid"].forEach((k) => {
      if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; }
    });
    if (changed)
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  } catch (e) {}
}
async function handlePaymentLink() {
  const q = new URLSearchParams(location.search);
  const payId = q.get("pay"), token = q.get("token"), paidId = q.get("paid");
  scrubSensitiveParams();
  if (payId && token && CD) {
    CD.adoptTrackingToken(payId, token);
    currentOrderId = payId;
    writeStored(LS.currentOrder, payId);
    try { await CD.syncNow(); } catch (e) { /* tracking shows the problem */ }
    showView("tracking", { replace: true });
    syncTrackingFromEngine();
  } else if (paidId && CD) {
    markPaidHere(paidId);
    currentOrderId = paidId;
    try { await CD.syncNow(); } catch (e) { /* tracking shows the problem */ }
    showView("tracking", { replace: true });
    syncTrackingFromEngine();
  }
}
/* Only boxes that open a keyboard. Picking a day or a time does not, and there the pay button must stay (Noor, Jan 1). */
const TYPING = "#checkoutView input:not([type=radio]):not([type=checkbox]):not([type=range]), #checkoutView textarea";
/* Keyboard open: the checkout sticky bar steps aside while typing so it
   never covers the focused field; it returns when typing ends. */
document.addEventListener("focusin", (e) => {
  if (e.target.matches(TYPING))
    document.body.classList.add("keyboard-open");
});
document.addEventListener("focusout", () => {
  setTimeout(() => {
    if (!document.activeElement?.matches?.(TYPING))
      document.body.classList.remove("keyboard-open");
  }, 60);
});


/* ---------- cart persistence / offline / back button ---------- */
function saveCart() {
  writeStored(LS.cart,
    { cart: state.cart, fulfilment: state.fulfilment, orderNote: state.orderNote || "",
      tipPercent: state.tipPercent, tipChosen: state.tipChosen });
}
function restoreCart() {
  try {
    const saved = readStored(LS.cart, "counterdoor-cart", 14 * DAY_MS);
    if (!saved || !Array.isArray(saved.cart)) return;
    /* Never trust stored prices/names: rebuild from the menu, cap detail. */
    const merged = new Map();
    saved.cart.filter((l) => findItem(l.itemId) && l.qty > 0 && !findItem(l.itemId).soldOut)
      .forEach((l) => {
        const k = l.itemId + "|" + String(l.detail || "").slice(0, 600);
        if (merged.has(k)) merged.get(k).qty += Number(l.qty) || 0;
        else merged.set(k, { ...l });
      });
    state.cart = [...merged.values()]
      .map((l) => { const item = findItem(l.itemId);
        const extra = Math.min(2000, Math.max(0, (Number(l.unitCents) || item.priceCents) - item.priceCents));
        const detail = String(l.detail || "").slice(0, 600);
        return { key: item.id + "|" + detail, itemId: item.id, name: item.name,
          unitCents: priceToday(item, detail) ?? item.priceCents + extra,
          qty: Math.min(MAX_QTY, Math.max(1, Math.floor(l.qty) || 1)),
          detail }; });
    state.orderNote = typeof saved.orderNote === "string" ? saved.orderNote.slice(0, 200) : "";
    if (saved.fulfilment === "delivery" || saved.fulfilment === "pickup") state.fulfilment = saved.fulfilment;
    if (typeof saved.tipPercent === "number" && saved.tipPercent >= 0 && saved.tipPercent <= 100) state.tipPercent = saved.tipPercent;
    if (saved.tipChosen) state.tipChosen = true;
  } catch (e) { /* fresh cart */ }
}
function updateOnlineBanner() {
  const banner = $("offlineBanner");
  if (!banner) return;
  const serverError = CD && CD.status().lastError;
  if (!navigator.onLine) {
    banner.hidden = false;
    $("offlineBannerText").textContent = "You are offline. Your cart is saved on this device — ordering needs a connection.";
  } else if (unknownRestaurant && !contentLoaded) {
    /* A link to a restaurant that does not exist is not a connection problem (Muse, Dec 22). */
    missingNow();
  } else if (serverError) {
    banner.hidden = false;
    $("offlineBannerText").textContent = (contentLoaded ? "Can't reach the restaurant: " : "") + serverError;
  } else banner.hidden = true;
}
$("retryConnectionButton").addEventListener("click", async () => {
  if (!CD) return;
  $("offlineBannerText").textContent = "Trying again…";
  try { await CD.syncNow(); } catch (e) { /* banner re-renders below */ }
  updateOnlineBanner();
});
window.addEventListener("online", updateOnlineBanner);
window.addEventListener("offline", updateOnlineBanner);
/* Browser Back/Forward: show the view that history entry names.
   After an order is placed, Back skips cart/checkout (that order is
   done) and lands on tracking/menu instead of a stale checkout. */
window.addEventListener("popstate", (e) => {
  const view = (e.state && e.state.view) || "menu";
  const idx = (e.state && e.state.idx) || 0;
  const dir = idx < curHistIdx ? -1 : 1;
  curHistIdx = idx;
  if (state.orderPlaced && (view === "cart" || view === "checkout")) {
    /* Skip the finished order's cart/checkout in whichever direction
       the customer is travelling, so Forward still reaches tracking
       (audit Dec 17: always-back made Forward dead). */
    if (dir < 0) history.back(); else history.forward();
    return;
  }
  if (view === "checkout") setCheckoutStep((e.state && e.state.step) === "pay" && (pendingPaymentOrderId || $("nameInput").value.trim()) ? "pay" : "details", { stay: true });
  showView(view, { fromHistory: true });
});


/* The owner picks one colour. From it we work out a fill, the text on that
   fill, and a readable text colour, for both the light and the dark page, so
   no choice of colour can make a button or a link unreadable. */
function applyBrand(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || "")) return;
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (c, to, t) => c.map((v, i) => Math.round(v + (to[i] - v) * t));
  const until = (c, to, ground, min) => { let t = 0, out = c; while (contrast(out, ground) < min && t < 1) { t += 0.04; out = mix(c, to, t); } return out; };
  const white = [255, 255, 255], ink = [23, 23, 20], night = [19, 19, 17];
  const onFill = (f) => contrast(f, white) >= 4.5 ? white : ink;
  const css = (c) => `rgb(${c.join(" ")})`;
  const root = document.documentElement.style;
  const fillD = until(rgb, white, night, 3);
  root.setProperty("--brand-l", css(rgb)); root.setProperty("--on-brand-l", css(onFill(rgb)));
  root.setProperty("--brand-text-l", css(until(rgb, ink, white, 5)));
  root.setProperty("--brand-d", css(fillD)); root.setProperty("--on-brand-d", css(onFill(fillD)));
  root.setProperty("--brand-text-d", css(until(rgb, white, night, 6)));
}
function fillRestaurantInfo() {
  /* Header stays clean: delivery fee + minimum appear only in
     cart/checkout, where the customer needs them before paying. */
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  set("infoAddress", String(RESTAURANT.address || "").replace(/\b([A-Z]\d[A-Z]) (\d[A-Z]\d)\b/i, "$1\u00a0$2"));
  /* The icon added to the home screen is named after the restaurant, not "Restaurant". */
  const appTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appTitle && RESTAURANT.name) appTitle.content = String(RESTAURANT.name).slice(0, 30);
  const oc = openCloseHours();
  set("infoHours", !contentLoaded ? "" : oc ? (oc.always ? "Open 24 hours today" : `Open today ${oc.openLabel} – ${oc.closeLabel}`) : "Closed today");
  set("infoArea", RESTAURANT.deliveryZone.label
    || RESTAURANT.deliveryBaseFeeCents ? ["Delivery" + (RESTAURANT.deliveryZone.label ? ": " + RESTAURANT.deliveryZone.label : ""), RESTAURANT.deliveryBaseFeeCents ? "from " + money(RESTAURANT.deliveryBaseFeeCents) : "", RESTAURANT.minimumDeliveryCents ? money(RESTAURANT.minimumDeliveryCents) + " minimum" : ""].filter(Boolean).join(" \u00b7 ") : "");
  $("restaurantName").textContent = contentLoaded ? RESTAURANT.name : "";
  loadRating();
  $("restaurantTitle").textContent = contentLoaded ? RESTAURANT.name : "";
  document.title = "Order — " + RESTAURANT.name;
  const hero = $("heroImage");
  if (hero) {
    hero.hidden = !RESTAURANT.heroUrl;
    /* Only touch src when it actually changes — resetting it on
       every render reloads/flickers the hero image. */
    if (RESTAURANT.heroUrl && hero.getAttribute("src") !== RESTAURANT.heroUrl) {
      hero.src = RESTAURANT.heroUrl; hero.alt = RESTAURANT.heroAlt || RESTAURANT.name;
    }
  }
  const logo = $("brandLogo");
  if (logo) {
    /* A broken logo URL must never show a broken-image icon beside the
       name: hide until it actually loads, hide again on any error.
       A URL that already failed is never retried on re-render —
       that re-requested the broken logo on every poll. */
    logo.onload = () => { logo.hidden = false; };
    logo.onerror = () => { logo.hidden = true; logo.dataset.failedSrc = logo.getAttribute("src") || ""; logo.removeAttribute("src"); };
    if (RESTAURANT.logoUrl && logo.dataset.failedSrc !== RESTAURANT.logoUrl) {
      if (logo.getAttribute("src") !== RESTAURANT.logoUrl) { logo.hidden = true; logo.src = RESTAURANT.logoUrl; }
      else if (logo.complete && logo.naturalWidth > 0) logo.hidden = false;
    } else { logo.hidden = true; if (!RESTAURANT.logoUrl) logo.removeAttribute("src"); }
  }
  applyBrand(RESTAURANT.colourTheme && RESTAURANT.colourTheme.primary);
  document.documentElement.dataset.type = ["serif", "rounded", "humanist"].includes(RESTAURANT.font) ? RESTAURANT.font : "house";
  const pageCfg = RESTAURANT.page || {};
  const cartBar = $("cartBar");
  document.body.classList.toggle("cart-left", pageCfg.cartSide === "left");
  document.documentElement.style.setProperty("--head", headerHeight() + "px");
  const chips = $("searchChips");
  if (chips) chips.innerHTML = (RESTAURANT.searchChips || []).map((c) =>
    `<button type="button" class="chip-btn" data-search-chip="${esc(String(c).toLowerCase())}">${esc(c)}</button>`).join("");
  const sugg = $("searchSuggestions");
  if (sugg) sugg.innerHTML = allItems().slice(0,4).map((i) =>
    `<button type="button" class="chip-btn" data-suggest="${esc(i.name)}">${esc(i.name)}</button>`).join("");
  const call = $("callRestaurantLink");
  if (call) { call.href = RESTAURANT.phoneHref; call.setAttribute("aria-label", `Call ${RESTAURANT.name} at ${formatPhoneDisplay(RESTAURANT.phoneDisplay)}`); }
  const callText = $("callRestaurantText");
  if (callText) callText.textContent = `Call ${formatPhoneDisplay(RESTAURANT.phoneDisplay)}`;
  if (call) call.parentElement.hidden = !contentLoaded; /* nothing to call or find yet */
  const dir = $("directionsLink");
  if (dir) dir.href = "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent(RESTAURANT.name + " " + RESTAURANT.address);
  updateWhatsAppAvailability();
  updatePaymentLabels();
  refreshOpenState();
}

/* ---------- init ---------- */
/* A link must name its restaurant (?restaurant=slug). Without it the engine would quietly open
   its built-in default restaurant, so customers land on the wrong menu. Payment links are left alone. */
function linkNamesRestaurant() {
  const q = new URLSearchParams(location.search);
  return !!(q.get("restaurant") || q.get("pay") || q.get("paid"));
}
const previewing = /[?&]preview=/.test(location.search);
/* What customers gave it. The server answers only from 5 ratings, and not when the owner hides it. */
let ratingFor = "";
async function loadRating() {
  const slug = RESTAURANT.id; if (!contentLoaded || !slug || ratingFor === slug || !CD || !CD.rating || previewing) return; ratingFor = slug;
  try { const r = await CD.rating(slug), p = $("placeRating"); if (!r || !p) return;
    p.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg><b>${Number(r.avg).toFixed(1)}</b> <span>${Number(r.n)} ratings</span>`; p.setAttribute("aria-label", `${Number(r.avg).toFixed(1)} of 5 stars, ${Number(r.n)} ratings`); p.hidden = false; }
  catch (e) { /* the page is fine without it */ }
}
function missingNow() {
  if (previewing) showMissingRestaurant("This preview has ended", "Open it again from the restaurant app. A preview lasts two hours.");
  else showMissingRestaurant("We can't find this restaurant", "Check the link with the restaurant. It may have changed its ordering link.");
}
function showMissingRestaurant(title, text) {
  const main = document.querySelector("main") || document.body;
  const h = title || "This link is missing the restaurant";
  main.innerHTML = '<section class="missing-link" role="alert"><h1>' + esc(h) + '</h1>' +
    '<p>' + esc(text || "Ask the restaurant for its ordering link. It ends with ?restaurant= and the restaurant's name.") + '</p></section>';
  document.title = title ? "Restaurant not found" : "Ordering link incomplete";
  ["cartBar", "offlineBanner"].forEach((id) => { const el = $(id); if (el) el.hidden = true; });
}
function init() {
  if (previewing) document.body.insertAdjacentHTML("afterbegin", '<p class="preview-bar" role="status">Preview. Customers cannot see this yet, and orders are off.</p>');
  if (!linkNamesRestaurant()) { showMissingRestaurant(); return; }
  if (window.__cdUnknownRestaurant) { window.__cdShowUnknownRestaurant(); return; }
  applyEngineShelf();
  lastShelfSignature = shelfSignature();
  fillRestaurantInfo();
  restoreCart();
  renderCategories();
  renderMenu();
  renderCart();
  renderOrderAgain();
  try {
    const d = readStored(LS.details, "counterdoor-details", 90 * DAY_MS);
    if (d && (d.name || d.phone)) { $("savedDetailsNote").hidden = false; $("nameInput").value = d.name || ""; $("phoneInput").value = d.phone || "";
      $("addressInput").value = d.address || ""; $("unitInput").value = d.unit || "";
      $("postalInput").value = d.postal || "";
      if (d.phone && phoneProblem()) $("phoneInput").value = ""; /* an old saved bad number is not brought back */ }
    if (d && d.point && d.point.text && d.point.text === ($("addressInput").value || "").trim()) {
      state.deliveryPoint = { lat: Number(d.point.lat), lng: Number(d.point.lng), text: d.point.text, fsa: d.point.fsa || "" };
      state.lastPickedPoint = state.deliveryPoint;
      if (d.point.fsa && $("postalInput").value.toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(d.point.fsa))
        state.pickedPostal = $("postalInput").value.trim();
    }
    if (d && (d.fulfilment === "delivery" || d.fulfilment === "pickup")) state.fulfilment = d.fulfilment;
    savedWhen = d && d.when === "scheduled" ? { when: "scheduled", schedule: d.schedule || "" } : null;
  } catch (e) { /* saved details are optional */ }
  /* Prune stale message markers (M25). */
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(LS.msgSeenPrefix) || k.startsWith("cd-cust-msg-seen-"))
      .forEach((k) => {
        if (Date.now() - Number(localStorage.getItem(k) || 0) > 30 * DAY_MS)
          localStorage.removeItem(k);
      });
  } catch (e) {}
  updatePaymentLabels();
  updateWhatsAppAvailability();
  renderTracking(0);
  renderStars(0);
  syncFloatLabels();
  renumberSteps();
  /* Sticky checkout bar hides itself while the real Place Order
     button is on screen — one total, one action at a time. */
  const placeBlock = document.querySelector(".place-order-block");
  if (placeBlock && "IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      entries.forEach((entry) =>
        $("checkoutStickyBar").classList.toggle("is-yielded", entry.isIntersecting));
    }, { threshold: 0.35 }).observe(placeBlock);
  }
  setFulfilment(state.fulfilment || "delivery");
  restorePickedDistance();
  /* Saved address without a picked point: the postal estimate, so step 1 already shows delivery in the total (Muse #3). */
  if (!state.deliveryPoint && $("addressInput").value.trim() && $("postalInput").value.trim()) estimateFromPostal();
  if (savedWhen) {
    setWhen("scheduled");
    if (savedWhen.schedule) {
      buildScheduleOptions();
      const g = scheduleGroups.findIndex(([, ds]) => ds.some((x) => fmtLocalInput(x) === savedWhen.schedule));
      if (g >= 0) { $("scheduleDay").value = String(g); fillScheduleTimes(g, savedWhen.schedule); scheduleTouched = true; }
    }
  }
  refreshOpenState();
  setInterval(refreshOpenState, 60000);
  updateOnlineBanner();
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  history.replaceState({ view: "menu", idx: 0 }, "");
  /* Reload restores the customer's place (audit B7): cart/checkout
     come back when the cart still has items; a payment link wins. */
  try {
    const q = new URLSearchParams(location.search);
    const savedView = sessionStorage.getItem("counterdoor-customer-view");
    if (!q.get("pay") && !q.get("paid") &&
        (savedView === "checkout" || savedView === "cart") &&
        cartTotals().count > 0) {
      histIdx = 1; curHistIdx = 1;
      showView(savedView, { fromHistory: true });
      history.pushState({ view: savedView, idx: 1 }, "");
    }
  } catch (e) {}
}
init();
handlePaymentLink();
/* Offline shell: network-first service worker (sw.js) so a reload with
   no connection still shows the menu; fresh code always wins online. */
if ("serviceWorker" in navigator && location.protocol.startsWith("http"))
  navigator.serviceWorker.register("sw.js").catch(() => {});

/* Image retry (delegated; no inline handlers, CSP-safe). */
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t && t.id === "brandLogo") { t.hidden = true; t.removeAttribute("src"); return; }
  if (t && t.tagName === "IMG" && !t.dataset.retried && t.src.includes("/images/")) {
    t.dataset.retried = "1";
    t.src = t.src.split("?")[0] + "?retry=1";
  }
}, true);

/* Save checkout details as typed so a refresh mid-checkout loses
   nothing. Global on purpose: the custom-tip handler saves through
   here too (audit B1 — it used to call an out-of-scope copy).
   "Not you?" clears it. Payment details are never saved. */
let draftTimer = null;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    writeStored(LS.details, detailsSnapshot());
  }, 400);
}
/* Everything a reload needs to put checkout back as it was (Muse: a refresh lost the schedule, the
   delivery fee and so the total). A phone is kept only once it is valid. Payment details never. */
function detailsSnapshot() {
  const pt = state.deliveryPoint || state.lastPickedPoint;
  return {
    name: $("nameInput").value.trim(), phone: phoneProblem() ? "" : $("phoneInput").value.trim(),
    address: $("addressInput").value.trim(), unit: $("unitInput").value.trim(),
    postal: $("postalInput").value.trim(),
    point: pt && pt.text ? { lat: pt.lat, lng: pt.lng, text: pt.text, fsa: pt.fsa || "" } : null,
    fulfilment: state.fulfilment, when: state.when,
    schedule: state.when === "scheduled" ? ($("scheduleInput").value || "") : "",
  };
}
function restorePickedDistance() {
  const pt = state.deliveryPoint;
  if (!pt || RESTAURANT.lat == null || RESTAURANT.lon == null) return;
  setDeliveryDistance(pointKm(pt.lat, pt.lng, pt.fsa), false);
}
["scheduleInput", "scheduleDay"].forEach((id) => { const el = $(id); if (el) el.addEventListener("change", saveDraft); });
document.querySelectorAll("[data-when], [name='fulfilment']").forEach((el) => el.addEventListener("click", saveDraft));
["nameInput", "phoneInput", "addressInput", "unitInput", "postalInput"]
  .forEach((id) => { const el = $(id); if (el) el.addEventListener("input", saveDraft); });

$("backToMenuButton").addEventListener("click", () => { menuScrollY = 0; showView("menu", { top: true }); });


/* Category tab bar is flat until it sticks under the header,
   then a soft shadow separates it from scrolling dishes. */
(function stuckShadow() {
  const nav = $("categoryNav");
  if (!nav) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    nav.classList.toggle("is-stuck",
      nav.getBoundingClientRect().top <= headerHeight() + 0.5 && window.scrollY > 8);
  };
  window.addEventListener("scroll", () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
})();

/* Swipe-to-close from the dish sheet head (body scroll untouched). */
(function swipeClose() {
  const wire = (head, axis, close) => {
    if (!head) return;
    let start = null;
    head.addEventListener("touchstart", (e) => {
      if (e.target.closest("button")) return;
      const t = e.changedTouches[0];
      start = axis === "y" ? t.clientY : t.clientX;
    }, { passive: true });
    head.addEventListener("touchend", (e) => {
      if (start === null) return;
      const t = e.changedTouches[0];
      const delta = (axis === "y" ? t.clientY : t.clientX) - start;
      start = null;
      if (delta > 70) close();
    }, { passive: true });
  };
  wire(document.querySelector(".modal-head"), "y", closeItemModal);
  wire($("itemModalPhoto"), "y", closeItemModal);
  
})();

window.__refreshCheckoutLabels = () => {
  const title = document.querySelector("#panelDelivery .card-title");
  if (title) title.textContent = state.fulfilment === "delivery" ? "Delivery details" : "Pickup details";
};
window.__refreshCheckoutLabels();
["nameInput", "phoneInput", "addressInput", "postalInput"].forEach((id) => { const el = $(id); if (el) el.addEventListener("input", updatePlaceOrderButton); });

/* On a computer the order and its price stay open beside the checkout. */
(function () {
  const wide = matchMedia("(min-width: 960px)"), more = $("sumMore"), food = document.querySelector(".sum-food");
  const set = () => { if (!wide.matches || !more || !food) return; more.open = true; food.open = true; };
  set(); wide.addEventListener("change", set); new MutationObserver(set).observe($("checkoutView"), { attributes: true, attributeFilter: ["hidden"] });
})();
