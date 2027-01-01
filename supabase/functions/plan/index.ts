// PlateBy plan: what a restaurant pays PlateBy each month. Deployed with --no-verify-jwt.
//  state {slug}: price and where the plan stands   start {slug}: Stripe's own checkout page   manage {slug}: Stripe's page for card, receipts, cancel
// The member's own login and the owner PIN are checked first (member_payout_authorize). Cards are only ever typed at Stripe.
// Always asks Stripe before answering, so no webhook is needed. Practice or real follows the key; real also needs plans.live_ok.
type Env = Record<string, string | undefined>;
type Deps = { env: Env; fetchFn: typeof fetch };
const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"];
const APP = "https://order.plateby.com/restaurant/";
const NOT_OPEN = "Plans are not open yet. You do not have to pay anything now.";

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
async function stripe({ env, fetchFn }: Deps, method: string, path: string, body?: Record<string, string | number | boolean>, key?: string) {
  const form = new URLSearchParams(Object.entries(body || {}).map(([k, v]) => [k, String(v)]));
  const r = await fetchFn(`https://api.stripe.com/v1/${path}`, { method, body: body ? form.toString() : undefined,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Stripe-Version": "2024-06-20", "Content-Type": "application/x-www-form-urlencoded", ...(key ? { "Idempotency-Key": key } : {}) } });
  const data = await r.json().catch(() => null) as any;
  if (!r.ok) throw new Error(String(data?.error?.message || `Stripe ${r.status}`));
  return data;
}
const OPEN = ["active", "trialing", "past_due", "unpaid", "paused"];
const word = (p: any) => !p?.subscription ? "none" : ["past_due", "unpaid", "paused"].includes(p.status) ? "late" : !OPEN.includes(p.status) ? "ended"
  : p.ending ? "ending" : p.status === "trialing" ? "trial" : "on";

// The newest subscription that still counts, or the last one that ended.
async function sync(d: Deps, where: string, customer: string) {
  const all = (await stripe(d, "GET", `subscriptions?customer=${customer}&status=all&limit=20`)).data as any[];
  const s = all.find((x) => OPEN.includes(x.status)) || all.find((x) => x.status === "canceled");
  const row = { subscription: s?.id || null, status: s?.status || null, cents: s?.items?.data?.[0]?.price?.unit_amount ?? null,
    until: s?.current_period_end ? new Date(s.current_period_end * 1000).toISOString() : null, ending: !!(s?.cancel_at_period_end || s?.cancel_at), checked_at: new Date().toISOString() };
  await db(d, `restaurant_plans?${where}`, "PATCH", row, "return=minimal");
  return row;
}
// Stripe's page where an owner changes the card, sees receipts and cancels. Its settings are made once per mode.
async function portalSettings(d: Deps, mode: string) {
  const name = `plan_portal_${mode}`, had = (await db(d, `pay_secrets?select=value&name=eq.${name}`))[0]?.value;
  if (had) return had;
  const c = await stripe(d, "POST", "billing_portal/configurations", { "features[invoice_history][enabled]": true, "features[payment_method_update][enabled]": true,
    "features[subscription_cancel][enabled]": true, "features[subscription_cancel][mode]": "at_period_end", "business_profile[headline]": "Your PlateBy plan" }, `plateby-${name}-1`);
  await db(d, "pay_secrets?on_conflict=name", "POST", { name, value: c.id }, "resolution=ignore-duplicates,return=minimal");
  return c.id;
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const origin = req.headers.get("origin") || "", allowed = [...ORIGINS, (d.env.PUBLIC_BASE_URL || "").match(/^https:\/\/[^/]+/)?.[0]].filter(Boolean);
  const json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json", vary: "Origin",
    ...(allowed.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" } : {}) } });
  const no = (message: string, status = 409) => json({ ok: false, message }, status);
  if (req.method === "OPTIONS") return json(null, 204);
  if (req.method !== "POST") return no("Bad request.", 405);
  const auth = req.headers.get("authorization") || "", b = await req.json().catch(() => null) as any;
  if (!/^Bearer\s+\S+/.test(auth)) return no("Sign in again.", 401);
  if (!b || !["state", "start", "manage"].includes(b.action) || typeof b.slug !== "string") return no("Bad request.", 400);
  const mode = (d.env.STRIPE_SECRET_KEY || "").match(/^(?:sk|rk)_(test|live)_/)?.[1];
  if (!mode || !serviceKey(d.env)) return no(NOT_OPEN, 503);
  const live = mode === "live";

  const who = await d.fetchFn(`${d.env.SUPABASE_URL}/rest/v1/rpc/member_payout_authorize`, { method: "POST", body: JSON.stringify({ p_slug: b.slug }),
    headers: { apikey: req.headers.get("apikey") || d.env.SUPABASE_ANON_KEY || "", Authorization: auth, "Content-Type": "application/json" } }).catch(() => null);
  const r = await who?.json().catch(() => null) as any;
  if (!who?.ok || !r?.id) return /PIN/.test(r?.message || "") ? no("Enter the owner PIN first.", 403) : no("Sign in again.", 403);

  try {
    const plan = (await db(d, "plans?select=name,cents,trial_days,live_ok&code=eq.main"))[0];
    if (!plan || (live && !plan.live_ok)) return no(NOT_OPEN, 503);
    const where = `restaurant_id=eq.${r.id}&live=is.${live}`;
    let customer: string = (await db(d, `restaurant_plans?select=customer&${where}`))[0]?.customer || "", now: any = null, url: string | undefined;
    if (customer) now = await sync(d, where, customer);
    const state = word(now), going = !["none", "ended"].includes(state);
    if (b.action === "start") {
      if (going) return no("You already have a plan. Close this page and open it again to see it.");
      if (!customer) {
        const c = await stripe(d, "POST", "customers", { name: r.name, ...(r.email ? { email: r.email } : {}), "metadata[restaurant_id]": r.id }, `plateby-customer-${mode}-${r.id}`);
        await db(d, "restaurant_plans?on_conflict=restaurant_id,live", "POST", { restaurant_id: r.id, live, customer: c.id }, "resolution=ignore-duplicates,return=minimal");
        customer = (await db(d, `restaurant_plans?select=customer&${where}`))[0].customer;
      }
      // An older checkout page left open must not become a second plan.
      for (const s of (await stripe(d, "GET", `checkout/sessions?customer=${customer}&status=open&limit=20`)).data) await stripe(d, "POST", `checkout/sessions/${s.id}/expire`, {});
      const s = await stripe(d, "POST", "checkout/sessions", { mode: "subscription", customer, success_url: APP + "?plan=back", cancel_url: APP + "?plan=again",
        "line_items[0][quantity]": 1, "line_items[0][price_data][currency]": "cad", "line_items[0][price_data][unit_amount]": plan.cents,
        "line_items[0][price_data][recurring][interval]": "month", "line_items[0][price_data][product_data][name]": plan.name,
        "subscription_data[metadata][restaurant_id]": r.id, ...(plan.trial_days && state === "none" ? { "subscription_data[trial_period_days]": plan.trial_days } : {}) });
      url = s.url;
    }
    if (b.action === "manage") {
      if (!customer) return no("You do not have a plan yet.");
      url = (await stripe(d, "POST", "billing_portal/sessions", { customer, configuration: await portalSettings(d, mode), return_url: APP + "?plan=back" })).url;
    }
    if (b.action !== "state" && !/^https:\/\/[a-z.]*stripe\.com\//.test(url || "")) throw new Error("bad link");
    return json({ ok: true, state, live, cents: plan.cents, trial_days: plan.trial_days, paying: now?.cents ?? null, until: now?.until ?? null, ...(url ? { url } : {}) });
  } catch (e) {
    const m = String((e as Error).message || e);
    console.error("plan", m);
    await db(d, "audit_log", "POST", { restaurant_id: r.id, actor: "system", action: "plan_failed", detail: { message: m.slice(0, 200), doing: b.action } }, "return=minimal").catch(() => null);
    return no("Stripe did not answer. Nothing was changed. Try again in a minute.", 502);
  }
}
const D = (globalThis as any).Deno;
if (D?.serve) D.serve((req: Request) => handle(req, { env: D.env.toObject(), fetchFn: fetch }));
