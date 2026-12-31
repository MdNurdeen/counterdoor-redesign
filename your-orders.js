"use strict";
/* Your orders: past orders and receipts, kept on this device (Noor, Dec 22).
   Loaded after app.js and uses its helpers. The device keeps what a receipt needs and nothing about
   the person: no name, phone or address. The server's copy wins, so a later refund shows here too. */
const RECEIPTS_KEY = "counterdoor-customer-receipts-v1:" + ((CD && CD.config && CD.config.slug) || "");
const YEAR_MS = 365 * DAY_MS;
const OPEN_STATUS = ["awaiting_payment", "new", "scheduled", "preparing", "ready", "delivery"];
let receiptId = null, receiptsAsked = 0, receiptsSig = "";

function loadReceipts() {
  try { const d = JSON.parse(localStorage.getItem(RECEIPTS_KEY) || "null"); return d && d.orders && d.tokens ? d : { orders: {}, tokens: {} }; }
  catch (e) { return { orders: {}, tokens: {} }; }
}
function saveReceipts(d) {
  const keep = Object.values(d.orders).filter((o) => Date.now() - new Date(o.placedAt).getTime() < YEAR_MS)
    .sort((a, b) => String(b.placedAt).localeCompare(String(a.placedAt))).slice(0, 50);
  const out = { orders: {}, tokens: {} };
  keep.forEach((o) => { out.orders[o.id] = o; if (d.tokens[o.id]) out.tokens[o.id] = d.tokens[o.id]; });
  try { localStorage.setItem(RECEIPTS_KEY, JSON.stringify(out)); } catch (e) { /* storage optional */ }
}
function toReceipt(o) {
  const done = (o.events || []).filter((e) => e.status === o.status || (o.status === "delivered" && e.status === "handed_over")).pop();
  return { id: o.id, placedAt: o.placedAt, endedAt: o.endedAt || (done && done.at) || o.updatedAt, status: o.status,
    fulfilment: o.fulfilment, scheduledFor: o.scheduledFor || null,
    items: (o.items || []).map((i) => ({ itemId: i.itemId, name: i.name, qty: i.qty, priceCents: i.priceCents, opt: i.opt || "" })),
    discountCents: o.discountCents || 0, feeCents: o.feeCents || 0, tipCents: o.tipCents || 0, taxCents: o.taxCents || 0,
    totalCents: o.totalCents || 0, now: o.now || null, extraCents: o.extraCents || 0,
    refund: o.refund ? { amountCents: o.refund.amountCents, status: o.refund.status } : null };
}
/* Every order this device can already see is copied, so it is still here after the link expires. */
function keepReceipts() {
  if (!CD) return;
  const d = loadReceipts(); let changed = false;
  CD.listOrders().forEach((o) => {
    const token = CD.trackingToken(o.id);
    if (!token || o.status === "expired" || !o.placedAt) return;
    const had = d.orders[o.id]; if (had && (had.final || (!OPEN_STATUS.includes(had.status) && OPEN_STATUS.includes(o.status)))) return; /* the server's last word stays; this copy may be older */
    const r = toReceipt(o);
    if (JSON.stringify(d.orders[o.id]) !== JSON.stringify(r) || d.tokens[o.id] !== token) { d.orders[o.id] = r; d.tokens[o.id] = token; changed = true; }
  });
  if (changed) saveReceipts(d);
  showOrdersEntry();
}
async function askReceipts() {
  const d = loadReceipts(), tokens = Object.values(d.tokens);
  if (!tokens.length || Date.now() - receiptsAsked < 20000) return;
  receiptsAsked = Date.now();
  try {
    const list = await CD.receipts(tokens), fresh = loadReceipts();
    list.forEach((o) => { if (fresh.tokens[o.id]) fresh.orders[o.id] = { ...toReceipt(o), final: !OPEN_STATUS.includes(o.status) }; });
    saveReceipts(fresh);
    drawOrders();
  } catch (e) { await askOneByOne(d); /* offline: the copies on this device still show */ }
}
/* Without the receipts function: each unfinished order by its own link, which works until a day after it ends. */
async function askOneByOne(d) {
  const open = Object.values(d.orders).filter((o) => isOpen(o) && d.tokens[o.id]).slice(-10), got = [];
  for (const o of open) { try { got.push(await CD.orderByToken(d.tokens[o.id])); } catch (e) { /* link expired, or offline */ } }
  if (!got.length) return;
  const fresh = loadReceipts();
  got.forEach((o) => { if (fresh.tokens[o.id]) fresh.orders[o.id] = toReceipt(o); });
  saveReceipts(fresh); drawOrders();
}
/* An order nobody could check for three days is over, however its last copy looks. */
const isOpen = (o) => OPEN_STATUS.includes(o.status) && Date.now() - new Date(o.scheduledFor || o.placedAt).getTime() < 3 * DAY_MS;
const allReceipts = () => Object.values(loadReceipts().orders).sort((a, b) => String(b.placedAt).localeCompare(String(a.placedAt)));
function showOrdersEntry() {
  const any = allReceipts().some((o) => o.status !== "awaiting_payment");
  ["pastOrdersButton", "trackOrdersButton"].forEach((id) => { if ($(id)) $(id).hidden = !any; });
  if ($("ordersButton")) $("ordersButton").hidden = false; /* always there, so people know where past orders live */
}
/* What the customer's card was charged in the end. */
const sentBack = (o) => (o.refund && o.refund.status !== "failed" ? o.refund.amountCents : 0);
const paidInEnd = (o) => Math.max(0, o.totalCents + o.extraCents - sentBack(o));
function orderDay(iso) {
  const d = restaurantNow(new Date(iso)), t = restaurantNow(), y = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-CA", { month: "long", day: "numeric", ...(d.getFullYear() !== t.getFullYear() ? { year: "numeric" } : {}) });
}
function orderEnd(o) {
  if (o.status === "delivered") return o.fulfilment === "pickup" ? "Picked up" : "Delivered";
  return { cancelled: "Cancelled", rejected: "Not accepted by the restaurant", noshow: "Not picked up", expired: "Never paid" }[o.status] || "Ordered";
}
function openLine(o) {
  return { awaiting_payment: "Waiting for payment", new: "Sent to the kitchen", scheduled: "Scheduled", preparing: "Being prepared",
    ready: o.fulfilment === "pickup" ? "Ready to collect" : "Ready for the driver", delivery: "On its way" }[o.status] || "";
}
const dishes = (o) => o.items.map((i) => `${i.qty} ${i.name}`).join(", ");

function drawOrders() {
  const list = allReceipts(), live = list.filter(isOpen), past = list.filter((o) => !isOpen(o) && o.status !== "awaiting_payment");
  const html = live.map((o) => `<div class="live-order"><h2>${esc(openLine(o))}</h2><p class="muted">${esc(o.id)}, ${esc(orderDay(o.placedAt).toLowerCase())}</p>
      <p>${esc(dishes(o))}</p><button type="button" class="btn btn-primary btn-block" data-track-order="${esc(o.id)}">${o.status === "awaiting_payment" ? "Finish paying" : "Track it"}</button></div>`).join("") +
    (past.length ? `${live.length ? "<h2>Past orders</h2>" : ""}<ul class="past-orders">${past.map((o) => { const back = sentBack(o), net = paidInEnd(o);
      return `<li><button type="button" data-receipt="${esc(o.id)}"><span><b>${esc(orderDay(o.placedAt))}</b><span>${esc(dishes(o))}</span>
        <span>${esc(orderEnd(o))}${back ? (net ? ", part refunded" : ", refunded") : ""}</span></span><b>${money(net)}</b><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></li>`; }).join("")}</ul>`
      : live.length ? "" : `<p class="muted">No orders yet. Orders you place on this phone are kept here, with receipts.</p>`);
  const sig = html + "|" + receiptId;
  if (state.view === "orders" && $("ordersList").dataset.sig !== sig) { $("ordersList").innerHTML = html; $("ordersList").dataset.sig = sig; }
  if (state.view === "receipt") drawReceipt();
}
function drawReceipt() {
  const o = loadReceipts().orders[receiptId]; if (!o) { showView("orders", { replace: true }); return; }
  const sig = JSON.stringify(o); if (receiptsSig === sig && $("receiptBody").childElementCount) return;
  receiptsSig = sig;
  const row = (t, v, c) => `<div class="total-row${c ? " " + c : ""}"><span>${t}</span><span>${v}</span></div>`;
  const n = o.now, back = sentBack(o), end = new Date(o.endedAt), total = n ? n.total : o.totalCents;
  $("receiptDay").textContent = restaurantNow(new Date(o.placedAt)).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric" });
  $("receiptMeta").textContent = `Order ${o.id}, ${o.fulfilment === "delivery" ? "delivery" : "pickup"}. ${orderEnd(o)}${isNaN(end) ? "" : " at " + timeLabel(restaurantNow(end))}`;
  $("receiptBody").innerHTML = `<p class="print-only"><b>${esc(RESTAURANT.name)}</b><br>${esc(RESTAURANT.address)}</p>
    ${RESTAURANT.taxNumber ? `<p class="field-note">GST/HST number ${esc(RESTAURANT.taxNumber)}</p>` : ""}
    <ul class="receipt-food">${o.items.map((i) => `<li><b>${i.qty}</b><span>${esc(i.name)}${i.opt ? `<small>${esc(i.opt)}</small>` : ""}</span><span>${money(i.priceCents * i.qty)}</span></li>`).join("")}</ul>
    ${o.discountCents ? row("Discount", "−" + money(o.discountCents)) : ""}${o.feeCents ? row("Delivery fee", money(o.feeCents)) : ""}
    ${row("Tax", money(n ? n.tax : o.taxCents))}${o.tipCents ? row("Tip", money(o.tipCents)) : ""}
    ${row(n || back ? "Total" : "Total paid", money(total), "total-grand")}
    ${n ? row("You first paid", money(o.totalCents)) : ""}${o.extraCents ? row("You paid later", money(o.extraCents)) : ""}
    ${back ? row(o.refund.status === "pending" ? "Going back to your card" : "Sent back to your card", "−" + money(back)) : ""}
    ${o.refund && o.refund.status === "failed" ? `<p class="warning-note">A refund could not be sent to your card. Please call the restaurant.</p>` : ""}
    ${n || back ? row("You paid in the end", money(paidInEnd(o)), "total-grand") : ""}`;
  const call = $("receiptCall"); call.href = RESTAURANT.phoneHref; call.hidden = !RESTAURANT.phoneHref;
}
/* The same dishes at today's prices. A dish whose choices changed is left out and named, never guessed. */
function orderAgain(o) {
  const out = [], changed = [];
  setFulfilment(o.fulfilment);
  o.items.forEach((i) => {
    const item = findItem(i.itemId);
    if (!item || itemUnavailable(item)) { out.push(i.name); return; }
    const price = priceToday(item, i.opt);
    if (price == null) { changed.push(i.name); return; }
    addLine(item, i.qty, i.opt.slice(0, 600), price);
  });
  const parts = [];
  if (out.length) parts.push(`${out.join(", ")} ${out.length === 1 ? "is" : "are"} not available right now.`);
  if (changed.length) parts.push(`The choices for ${changed.join(", ")} have changed, so please add ${changed.length === 1 ? "it" : "them"} from the menu.`);
  $("cartNotice").hidden = !parts.length; $("cartNotice").textContent = parts.join(" ");
  if (parts.length) announce(parts.join(" "));
  openCart();
}
async function trackOrder(id) {
  const token = loadReceipts().tokens[id]; if (!token) return;
  if (!CD.getOrder(id)) { CD.adoptTrackingToken(id, token); try { await CD.syncNow(); } catch (e) { /* tracking shows the problem */ } }
  currentOrderId = id; writeStored(LS.currentOrder, id);
  showView("tracking"); syncTrackingFromEngine();
}
function openOrders() { showView("orders"); drawOrders(); askReceipts(); }

document.addEventListener("click", (e) => {
  const b = e.target.closest("#ordersButton, #placeOrdersButton, #pastOrdersButton, #trackOrdersButton, [data-track-order], [data-receipt]"); if (!b) return;
  if (b.dataset.trackOrder) trackOrder(b.dataset.trackOrder);
  else if (b.dataset.receipt) { receiptId = b.dataset.receipt; receiptsSig = ""; showView("receipt"); drawReceipt(); }
  else openOrders();
});
document.querySelectorAll("[data-orders-back]").forEach((b) => b.addEventListener("click", () => goBack()));
$("receiptAgain").addEventListener("click", () => { const o = loadReceipts().orders[receiptId]; if (o) orderAgain(o); });
$("receiptSave").addEventListener("click", () => window.print());
window.addEventListener("popstate", () => drawOrders());
window.addEventListener("counterdoor-device-cleared", () => { receiptId = null; showOrdersEntry(); });
if (CD) { CD.subscribe(() => { keepReceipts(); drawOrders(); }); keepReceipts(); }
setInterval(() => { if ((state.view === "orders" || state.view === "receipt") && !document.hidden) askReceipts(); }, 30000);
