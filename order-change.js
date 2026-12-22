"use strict";
/* The restaurant wants to change this order: the customer's answer, and paying a difference (Noor, Dec 22).
   Loaded before app.js and uses its helpers. Amounts come from the server; nothing is worked out here. */
let changeSig = "", changeCard = null;
const PAID_CHANGE_KEY = "cd-change-paid";
function changePaidHere(id) { try { return sessionStorage.getItem(PAID_CHANGE_KEY) === id; } catch (e) { return changePaidHere.id === id; } }
function markChangePaid(id) { changePaidHere.id = id; try { sessionStorage.setItem(PAID_CHANGE_KEY, id); } catch (e) { /* private mode */ } }

function changedMoneyRows(o) {
  if (!o.now) return "";
  const back = o.refund && o.refund.status !== "failed" ? o.refund.amountCents : 0;
  const row = (t, v) => `<div class="total-row"><span>${t}</span><span>${v}</span></div>`;
  return row("You first paid", money(o.totalCents)) + (o.extraCents ? row("You paid later", money(o.extraCents)) : "") +
    (back ? row(o.refund.status === "pending" ? "Going back to your card" : "Sent back to your card", money(back)) : "");
}
function renderOrderChange(o, panel) {
  const c = o.change, open = ["pending", "paying"].includes(c.state) && ["new", "scheduled", "preparing"].includes(o.status);
  const paid = changePaidHere(c.id);
  const sig = [o.id, c.id, c.state, open, paid, o.refund && o.refund.status].join("|");
  if (sig === changeSig && !panel.hidden) return; /* polling must not wipe a half-typed card */
  changeSig = sig; changeCard = null;
  const show = (html) => { panel.hidden = false; panel.innerHTML = html; };
  if (!open) {
    const back = c.back > 0 ? ` ${money(c.back)} goes back to your card. It can take a few days to show.` : "";
    if (["yes", "phone", "done", "off"].includes(c.state) && o.status !== "cancelled" && o.status !== "rejected")
      show(`<h2>Your order was changed</h2>${(o.changeLog || []).slice(-1).map((l) => `<p>${esc(l.text)}${esc(back)}</p>`).join("")}`);
    else panel.hidden = true;
    return;
  }
  const say = (x) => x.op === "off" ? `<s>${x.was_qty} ${esc(x.name)}</s><b>Sold out, taken off</b>`
    : x.op === "qty" ? `<s>${x.was_qty} ${esc(x.name)}</s><b>${x.qty} ${esc(x.name)}</b>`
    : x.op === "price" ? `<s>${x.was_qty} ${esc(x.name)}, ${money(x.was_price)} each</s><b>${x.was_qty} ${esc(x.name)}, ${money(x.price_cents)} each</b>`
    : `<s>${x.was_qty} ${esc(x.name)}, ${money(x.was_price)} each</s><b>${x.was_qty} ${esc(x.to_name)}${x.to_opt ? " (" + esc(x.to_opt) + ")" : ""}, ${money(x.price_cents)} each</b>`;
  const list = `<ul class="change-ask">${(c.ops || []).map((x) => `<li>${say(x)}</li>`).join("")}</ul>`;
  const cancel = `<button type="button" class="btn btn-secondary btn-block" id="chgCancel">Cancel the order, full refund</button>`;
  const note = `<p class="field-note" id="chgNote" role="status"></p>`;
  if (c.state === "paying" && paid) {
    show(`<h2>Payment received</h2><p>We are updating your order. Do not pay again.</p>${note}`);
    settleChange(o.id); return;
  }
  if (c.state === "paying") {
    show(`<h2>Pay ${money(-c.back)} more</h2><p>Your new total is ${money(c.next.total)}. The kitchen gets the change once this is paid.</p>${list}
      <div id="changeCard"></div>${note}<button type="button" class="btn btn-primary btn-block" id="chgPay" disabled>Pay ${money(-c.back)}</button>
      ${c.off ? `<button type="button" class="btn btn-secondary btn-block" id="chgOff">Take it off instead</button>` : ""}${cancel}`);
    mountChangeCard(o, c);
  } else {
    const gone = (c.ops || []).every((x) => x.op === "off" || x.op === "qty");
    show(`<h2>Is this change OK?</h2><p>The restaurant asked. ${o.acceptedAt ? "Please answer soon." : "They start cooking after you answer."}</p>${list}
      ${o.allergy && !gone ? `<p class="warning-note">You told us about an allergy: ${esc(o.allergy)}. Ask the restaurant about the new dish.</p>` : ""}
      <p class="change-money">${c.back > 0 ? `${money(c.back)} goes back to your card.` : c.back < 0 ? `You pay ${money(-c.back)} more.` : "Your total stays the same."} New total ${money(c.next.total)}.</p>${note}
      <button type="button" class="btn btn-primary btn-block" id="chgYes">${c.back < 0 ? `Yes, pay ${money(-c.back)} more` : "Yes, change it"}</button>
      ${c.off ? `<button type="button" class="btn btn-secondary btn-block" id="chgOff">No, take it off. ${money(c.was.total - c.off.total)} back</button>` : ""}${cancel}`);
  }
  const lock = (on) => panel.querySelectorAll("button").forEach((b) => { b.disabled = on; });
  const answer = (a) => async () => {
    lock(true); $("chgNote").textContent = "Sending your answer…";
    try { const r = await CD.answerChange(o.id, c.id, a); syncTrackingFromEngine(); if (r.order.status !== "cancelled") renderTrackingRecap(CD.getOrder(o.id)); }
    catch (e) { lock(false); if ($("chgPay")) $("chgPay").disabled = !changeCard; $("chgNote").textContent = CD.plainError(e && e.message || e); CD.syncNow().catch(() => {}); }
  };
  if ($("chgYes")) $("chgYes").onclick = answer("yes");
  if ($("chgOff")) $("chgOff").onclick = answer("off");
  /* Two taps, never one by accident. */
  $("chgCancel").onclick = () => { const b = $("chgCancel"); b.textContent = `Yes, cancel. ${money(c.was.total)} back`; b.onclick = answer("cancel"); };
}
async function mountChangeCard(o, c) {
  const note = (t) => { if ($("chgNote")) $("chgNote").textContent = t; };
  if (!paymentConfigured()) { note("Card payment isn't connected yet. Please call the restaurant."); return; }
  try {
    const Ctor = await loadStripe();
    if (!stripeClient) stripeClient = Ctor(CD.config.stripePublishableKey);
    if (!$("changeCard")) return;
    const els = stripeClient.elements({ mode: "payment", amount: -c.back, currency: "cad", appearance: stripeLook() });
    els.create("payment").mount($("changeCard"));
    changeCard = els; $("chgPay").disabled = false;
    $("chgPay").onclick = async () => {
      const all = $("substitutePanel").querySelectorAll("button"); all.forEach((b) => { b.disabled = true; }); note("Paying…");
      try {
        const v = await els.submit(); if (v.error) throw new Error(v.error.message);
        const clientSecret = await CD.payChange(o.id);
        const r = await stripeClient.confirmPayment({ elements: els, clientSecret, redirect: "if_required", confirmParams: { return_url: location.href } });
        if (r && r.error) throw new Error(r.error.message || "The payment did not go through. Nothing was charged.");
        markChangePaid(c.id); syncTrackingFromEngine();
      } catch (e) { all.forEach((b) => { b.disabled = false; }); note(/^Order change: /.test(e.message) ? CD.plainError(e.message) : e.message || "The payment did not go through. Try again."); }
    };
  } catch (e) { note("The card form could not load. Check the internet and open this page again. Nothing was charged."); }
}
/* The server also checks once a minute by itself, so closing the page here is safe. */
async function settleChange(id) {
  for (let i = 0; i < 6; i++) {
    let st = ""; try { st = await CD.settleChange(id); } catch (e) { /* try again */ }
    if (st === "succeeded") { syncTrackingFromEngine(); renderTrackingRecap(CD.getOrder(id)); return; }
    if (st === "refunded" || st === "refund_due") { if ($("chgNote")) $("chgNote").textContent = "The order had already moved on, so this payment is going back to your card."; return; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if ($("chgNote")) $("chgNote").textContent = "Your payment is safe. This page updates by itself in a minute or two.";
}
