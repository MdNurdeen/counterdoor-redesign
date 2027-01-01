// CounterDoor order-change: the card side of changing an order. Deployed with --no-verify-jwt.
//  pay    {order_id, tracking_token}: a Stripe payment for the difference the customer agreed to
//  settle {order_id, tracking_token}: asks Stripe whether it was paid, then applies the change
//  sweep  {}: finishes whatever a closed page left behind (cron, once a minute). Returns no order data.
// Amounts only ever come from the database. The Stripe payment carries change_order_id, NOT order_id:
// stripe-webhook would otherwise see an amount that is not the order total and refund it.
type Env = Record<string, string | undefined>;
type Deps = { env: Env; fetchFn: typeof fetch };
const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function serviceKey(env: Env): string {
  try { const p = JSON.parse(env.SUPABASE_SECRET_KEYS || ""); const v = p.default || Object.values(p)[0]; if (v) return String(v); } catch { /* older key */ }
  return env.SUPABASE_SERVICE_ROLE_KEY || "";
}
async function db({ env, fetchFn }: Deps, path: string, method = "GET", body?: unknown, prefer?: string) {
  const k = serviceKey(env);
  const r = await fetchFn(`${env.SUPABASE_URL}/rest/v1/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: k, ...(k.startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {}), "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) } });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(String(data?.message || `db ${r.status}`));
  return data;
}
async function stripe({ env, fetchFn }: Deps, method: string, path: string, form?: Record<string, string>, key?: string, account?: string | null) {
  const r = await fetchFn(`https://api.stripe.com/v1/${path}`, { method, body: form ? new URLSearchParams(form).toString() : undefined,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2024-06-20", ...(account ? { "Stripe-Account": account } : {}), ...(key ? { "Idempotency-Key": key } : {}) } });
  return { ok: r.ok, data: await r.json().catch(() => null) as any };
}
async function sha256(t: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; }

async function refundExtra(d: Deps, id: string, intent: string, amount: number, account?: string | null): Promise<boolean> {
  const r = await stripe(d, "POST", "refunds", { payment_intent: intent, amount: String(amount), reason: "requested_by_customer" }, `counterdoor-extra-refund-${id}`, account);
  const ok = (r.ok && r.data?.id && !["failed", "canceled"].includes(r.data.status)) || r.data?.error?.code === "charge_already_refunded";
  if (ok) await db(d, `order_extra_payments?id=eq.${id}`, "PATCH", { status: "refunded", stripe_refund_id: r.data?.id || null, updated_at: new Date().toISOString() }, "return=minimal").catch(() => null);
  return ok;
}
// Asks Stripe, then applies the change or sends the money back.
async function check(d: Deps, intent: string, open: boolean, account?: string | null): Promise<string> {
  const { ok, data: pi } = await stripe(d, "GET", `payment_intents/${encodeURIComponent(intent)}`, undefined, undefined, account);
  if (!ok || !pi?.id) return "unknown";
  if (pi.status === "succeeded" && pi.currency === "cad") {
    const st = await db(d, "rpc/cd_change_paid", "POST", { p_intent: pi.id, p_amount: pi.amount_received ?? pi.amount });
    if (st !== "refund_due") return st;
    const [e] = await db(d, `order_extra_payments?select=id,amount_cents&stripe_payment_intent_id=eq.${encodeURIComponent(pi.id)}`);
    return e && await refundExtra(d, e.id, pi.id, Number(pi.amount_received ?? e.amount_cents), account) ? "refunded" : "refund_due";
  }
  // Nobody is waiting for this payment any more: close it so it can never be paid later.
  if (!open && pi.status !== "processing") {
    const c = pi.status === "canceled" ? { ok: true } : await stripe(d, "POST", `payment_intents/${encodeURIComponent(intent)}/cancel`, {}, undefined, account);
    if (c.ok) { await db(d, `order_extra_payments?stripe_payment_intent_id=eq.${encodeURIComponent(intent)}`, "PATCH", { status: "canceled", updated_at: new Date().toISOString() }, "return=minimal").catch(() => null); return "canceled"; }
  }
  return "waiting";
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const origin = req.headers.get("origin") || "", allowed = [...ORIGINS, (d.env.PUBLIC_BASE_URL || "").match(/^https:\/\/[^/]+/)?.[0]].filter(Boolean);
  const json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json", vary: "Origin",
    ...(allowed.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" } : {}) } });
  const no = (message: string, status = 409) => json({ ok: false, message: "Order change: " + message }, status);
  if (req.method === "OPTIONS") return json(null, 204);
  if (req.method !== "POST") return no("Bad request.", 405);
  if (!/^(sk|rk)_(test|live)_/.test(d.env.STRIPE_SECRET_KEY || "") || !serviceKey(d.env)) return no("Card payment isn't connected yet. Please call the restaurant.", 503);
  const b = await req.json().catch(() => null) as any;
  if (!b) return no("Bad request.", 400);
  try {
    if (b.action === "sweep") {
      let done = 0, failed = 0;
      for (const x of await db(d, "rpc/cd_change_due", "POST", {})) {
        try {
          let ok = true;
          if (x.do === "check") ok = (await check(d, x.intent, x.open, x.account)) !== "refund_due";
          else if (x.do === "refund_extra") ok = await refundExtra(d, x.id, x.intent, x.amount, x.account);
          else { // same key as member-refund uses, so the two can never both pay it
            const r = await stripe(d, "POST", "refunds", { payment_intent: x.intent, amount: String(x.amount), reason: "requested_by_customer",
              "metadata[order_id]": x.order, "metadata[refund_id]": x.id }, `counterdoor-refund-${x.id}`, x.account);
            ok = r.ok && !!r.data?.id;
            if (ok) await db(d, `refunds?id=eq.${x.id}`, "PATCH", { stripe_refund_id: r.data.id, updated_at: new Date().toISOString(),
              status: ["failed", "canceled"].includes(r.data.status) ? "failed" : r.data.status === "succeeded" ? "succeeded" : "pending" }, "return=minimal");
          }
          ok ? done++ : failed++;
        } catch { failed++; }
      }
      return json({ ok: failed === 0, done, failed });
    }

    const id = String(b.order_id || ""), token = String(b.tracking_token || "");
    if (!UUID.test(id) || token.length < 32) return no("This link is not valid. Please call the restaurant.", 400);
    const [o] = await db(d, `orders?select=id,restaurant_id,order_number,status,tracking_token_hash,order_change&id=eq.${id}`);
    if (!o?.tracking_token_hash || !same(await sha256(token), o.tracking_token_hash)) return no("This link is not valid. Please call the restaurant.", 403);
    const req_ = o.order_change?.req || {}, open = ["new", "preparing"].includes(o.status) && req_.state === "paying", owed = -Number(req_.back);

    if (b.action === "settle") {
      const [e] = await db(d, `order_extra_payments?select=stripe_payment_intent_id,stripe_account&change_id=eq.${UUID.test(String(req_.id)) ? req_.id : id}`);
      return json({ ok: true, state: e ? await check(d, e.stripe_payment_intent_id, true, e.stripe_account) : "waiting" });
    }
    if (b.action !== "pay") return no("Bad request.", 400);
    if (!open || !Number.isInteger(owed) || owed < 50) return no("The restaurant took this question back or it was already answered.");
    // Same account as the page's card form. Live money never goes to CounterDoor's own account.
    const live = /_live_/.test(d.env.STRIPE_SECRET_KEY || "");
    const account: string | null = await db(d, "rpc/cd_pay_account", "POST", { p_restaurant: o.restaurant_id, p_live: live }) || null;
    if (live && !account) return no("This restaurant can't take card payments yet. Please call the restaurant.");
    const pi = await stripe(d, "POST", "payment_intents", { amount: String(owed), currency: "cad", "automatic_payment_methods[enabled]": "true",
      "automatic_payment_methods[allow_redirects]": "never", description: `PlateBy order ${o.order_number}, change`,
      "metadata[change_order_id]": o.id, "metadata[change_id]": req_.id, "metadata[order_number]": o.order_number }, `counterdoor-extra-${req_.id}`, account);
    if (!pi.ok || !pi.data?.client_secret) return no("The payment could not be started. Nothing was charged. Try again.", 502);
    // Recorded before the card can be charged. If this fails the customer never gets the payment form.
    await db(d, "order_extra_payments?on_conflict=stripe_payment_intent_id", "POST", { order_id: o.id, restaurant_id: o.restaurant_id, change_id: req_.id,
      stripe_payment_intent_id: pi.data.id, amount_cents: owed, stripe_account: account }, "resolution=ignore-duplicates,return=minimal");
    return json({ ok: true, client_secret: pi.data.client_secret, amount_cents: owed, account });
  } catch (e) {
    console.error("order-change", String((e as Error).message || e));
    return no("That did not go through. Try again in a moment.", 502);
  }
}
const D = (globalThis as any).Deno;
if (D?.serve) D.serve((req: Request) => handle(req, { env: D.env.toObject(), fetchFn: fetch }));
