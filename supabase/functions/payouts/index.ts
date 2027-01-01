// CounterDoor payouts: a restaurant connects its own Stripe account and bank. Deployed with --no-verify-jwt.
//  state {slug}: what we know, without asking Stripe
//  check {slug}: asks Stripe how far the account is
//  start {slug}: makes the account once, then a one-time link to Stripe's own secure pages
// The member's own login and the owner PIN are checked first (member_payout_authorize). Bank details, ID and
// passwords are only ever typed on Stripe's pages. Test or live follows the key on the server.
type Env = Record<string, string | undefined>;
type Deps = { env: Env; fetchFn: typeof fetch };
const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"];
const APP = "https://order.plateby.com/restaurant/";
const EVENTS = ["account.updated", "payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.canceled", "charge.refunded",
  "refund.created", "refund.updated", "refund.failed", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed"];
const NOT_OPEN = "Bank setup is not open yet. PlateBy has to finish its own sign-up with Stripe first.";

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
class StripeNo extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }
// v1 takes a form, v2 takes JSON and its own version.
async function stripe({ env, fetchFn }: Deps, method: string, path: string, body?: Record<string, unknown>, o: { key?: string; account?: string } = {}) {
  const v2 = path.startsWith("v2/"), form = new URLSearchParams();
  if (body && !v2) for (const [k, v] of Object.entries(body)) for (const x of Array.isArray(v) ? v : [v]) form.append(Array.isArray(v) ? k + "[]" : k, String(x));
  const r = await fetchFn(`https://api.stripe.com/${path}`, { method, body: !body ? undefined : v2 ? JSON.stringify(body) : form.toString(),
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Stripe-Version": v2 ? "2026-12-16.endive" : "2024-06-20",
      "Content-Type": v2 ? "application/json" : "application/x-www-form-urlencoded",
      ...(o.account ? { "Stripe-Account": o.account } : {}), ...(o.key ? { "Idempotency-Key": o.key } : {}) } });
  const data = await r.json().catch(() => null) as any;
  if (!r.ok) throw new StripeNo(String(data?.error?.code || r.status), String(data?.error?.message || "Stripe said no"));
  return data;
}

// Payments on the restaurants' own accounts are reported to a second Stripe destination. Made once per mode, then remembered.
async function ensureEvents(d: Deps, live: boolean) {
  const name = `connect_webhook_${live ? "live" : "test"}`;
  if ((await db(d, `pay_secrets?select=name&name=eq.${name}`)).length) return;
  const w = await stripe(d, "POST", "v1/webhook_endpoints", { url: `${d.env.SUPABASE_URL}/functions/v1/stripe-webhook`, connect: true,
    api_version: "2024-06-20", description: "CounterDoor: payments on restaurants' own accounts", enabled_events: EVENTS }, { key: `counterdoor-${name}-1` });
  if (!/^whsec_/.test(w?.secret || "")) throw new Error("no signing secret");
  await db(d, "pay_secrets?on_conflict=name", "POST", { name, value: w.secret }, "resolution=ignore-duplicates,return=minimal");
}
async function check(d: Deps, account: string) {
  const a = await stripe(d, "GET", `v1/accounts/${account}`);
  const seen = await db(d, "rpc/cd_payout_seen", "POST", { p_account: account, p_data: a });
  // Apple Pay and Google Pay need the ordering page's address registered on every restaurant's account.
  if (seen?.newly_on) await stripe(d, "POST", "v1/payment_method_domains", { domain_name: new URL(APP).hostname }, { account }).catch(() => null);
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
  if (!b || !["state", "check", "start"].includes(b.action) || typeof b.slug !== "string") return no("Bad request.", 400);
  const mode = (d.env.STRIPE_SECRET_KEY || "").match(/^(?:sk|rk)_(test|live)_/)?.[1];
  if (!mode || !serviceKey(d.env)) return no(NOT_OPEN, 503);
  const live = mode === "live";

  const who = await d.fetchFn(`${d.env.SUPABASE_URL}/rest/v1/rpc/member_payout_authorize`, { method: "POST", body: JSON.stringify({ p_slug: b.slug }),
    headers: { apikey: req.headers.get("apikey") || d.env.SUPABASE_ANON_KEY || "", Authorization: auth, "Content-Type": "application/json" } }).catch(() => null);
  const r = await who?.json().catch(() => null) as any;
  if (!who?.ok || !r?.id) return /PIN/.test(r?.message || "") ? no("Enter the owner PIN first.", 403) : no("Sign in again.", 403);

  try {
    const mine = `restaurant_payouts?select=account&restaurant_id=eq.${r.id}&live=is.${live}`;
    let account: string = (await db(d, mine))[0]?.account || "", url: string | undefined;
    if (b.action === "check" && account) await check(d, account);
    if (b.action === "start") {
      await ensureEvents(d, live);
      if (!account) {
        const made = await stripe(d, "POST", "v2/core/accounts", { display_name: r.name, ...(r.email ? { contact_email: r.email } : {}), dashboard: "full",
          identity: { country: "CA" }, defaults: { currency: "cad", responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
          configuration: { merchant: { capabilities: { card_payments: { requested: true } } } }, metadata: { restaurant_id: r.id } }, { key: `counterdoor-account-${mode}-${r.id}` });
        await db(d, "restaurant_payouts?on_conflict=restaurant_id,live", "POST", { restaurant_id: r.id, live, account: made.id }, "resolution=ignore-duplicates,return=minimal");
        account = (await db(d, mine))[0].account;
        await db(d, "audit_log", "POST", { restaurant_id: r.id, actor: "owner", action: "payouts_started", detail: { live } }, "return=minimal").catch(() => null);
      }
      const link = await stripe(d, "POST", "v2/core/account_links", { account, use_case: { type: "account_onboarding",
        account_onboarding: { configurations: ["merchant"], return_url: APP + "?payouts=back", refresh_url: APP + "?payouts=again" } } });
      url = link.url;
      if (!/^https:\/\/[a-z.]*stripe\.com\//.test(url || "")) throw new Error("bad link");
    }
    const state = (await db(d, "rpc/cd_payout_state", "POST", { p_restaurant: r.id }))?.[mode] || "none";
    return json({ ok: true, state, live, ...(url ? { url } : {}) });
  } catch (e) {
    const code = (e as StripeNo).code || "", m = String((e as Error).message || e);
    console.error("payouts", code, m);
    await db(d, "audit_log", "POST", { restaurant_id: r.id, actor: "system", action: "payouts_failed", detail: { code: code || null, message: m.slice(0, 200), doing: b.action } }, "return=minimal").catch(() => null);
    // Stripe says CounterDoor itself has not finished signing up as a platform.
    if (/platform|connect_profile|connect_identity|acknowledged|accounts_v2|activation_required|cannot_create|losses_collector/.test(code) || /signed up for connect|platform.profile/i.test(m)) return no(NOT_OPEN, 503);
    return no("Stripe did not answer. Nothing was changed. Try again in a minute.", 502);
  }
}
const D = (globalThis as any).Deno;
if (D?.serve) D.serve((req: Request) => handle(req, { env: D.env.toObject(), fetchFn: fetch }));
