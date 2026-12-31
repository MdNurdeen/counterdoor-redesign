// CounterDoor Edge Function shared logic (Deno; also unit-tested in Node).
//
// All handlers take injected deps { env, fetchFn } so qc/qc-real-functions.mjs
// can run them with mocked fetch/env. The index.ts files only wire
// Deno.serve + Deno.env + global fetch.
//
// Secrets come from env only (Supabase Edge Function secrets):
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET,
//   WHATSAPP_VERIFY_TOKEN, WHATSAPP_GRAPH_VERSION,
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID
//   (owner-PIN recovery only; customer verification/updates are WhatsApp),
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, PUBLIC_BASE_URL,
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (auto-injected by Supabase).
// Missing secrets -> plain 503 not-connected errors. Nothing pretends.
//
// Card data never touches this code: Stripe Payment Element collects the
// card in the browser; we only create PaymentIntents and read webhooks.

export type Env = Record<string, string | undefined>;
export interface Deps {
  env: Env;
  fetchFn: (url: string, init?: any) => Promise<any>;
  // The restaurant's own Stripe account for this request. Empty = CounterDoor's own account.
  account?: string | null;
}

export const WHATSAPP_KINDS = [
  "verification_success",
  "placed_tracking",
  "ready_or_nearby",
  "delivered_proof",
  "payment_link",
] as const;

export const RATE_LIMITS = {
  verifyCodePerPhoneHour: 5,
  verifyCheckPerPhoneHour: 20,
  orderTextPerOrderKindHour: 3,
  orderTextPerPhoneHour: 20,
};

// ---------- HTTP helpers ----------
// CORS allowlist (audit M22): only the public CounterDoor origin (and
// PUBLIC_BASE_URL's origin, plus localhost for development) may drive
// these endpoints from a browser. Handlers still emit a placeholder
// Access-Control-Allow-Origin; every index.ts wraps its handler with
// withCors(), which replaces it with the allowlisted origin or removes
// it. Webhooks (Stripe/Meta) are not browsers and need no CORS.
export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const CORS_ALLOWED_ORIGINS = new Set([
  "https://mdnurdeen.github.io",
]);

export function allowedCorsOrigin(req: Request, env: Env): string | null {
  const origin = req.headers.get("origin") || "";
  if (!origin) return null;
  if (CORS_ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  const base = (env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  if (base) {
    try {
      if (origin === new URL(base).origin) return origin;
    } catch { /* ignore malformed PUBLIC_BASE_URL */ }
  }
  return null;
}

export function withCors(req: Request, res: Response, env: Env): Response {
  const headers = new Headers(res.headers);
  const origin = allowedCorsOrigin(req, env);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  } else {
    headers.delete("Access-Control-Allow-Origin");
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function preflight(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed", message: "Use POST." }, 405);
  }
  return null;
}

// Unbounded bodies (audit M21): cap before parse. Oversized or
// unparseable bodies read as null; handlers answer a plain 400.
const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

async function readJson(req: Request): Promise<Record<string, any> | null> {
  try {
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared > MAX_JSON_BODY_BYTES) return null;
    const raw = await req.text();
    if (raw.length > MAX_JSON_BODY_BYTES) return null;
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

async function readRawCapped(
  req: Request, maxBytes = MAX_WEBHOOK_BODY_BYTES,
): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > maxBytes) return null;
  const raw = await req.text();
  return raw.length > maxBytes ? null : raw;
}

export function notConfigured(
  kind: "texting" | "payments" | "whatsapp" | "owner_recovery",
): Response {
  if (kind === "whatsapp") {
    return json({
      ok: false,
      error: "whatsapp_not_connected",
      message: "WhatsApp verification is not connected yet. Please call the restaurant to order.",
    }, 503);
  }
  if (kind === "payments") {
    return json({
      ok: false,
      error: "payments_not_configured",
      message: "Card payment is not set up yet. Please call the restaurant to order.",
    }, 503);
  }
  return json({
    ok: false,
    error: "owner_recovery_not_configured",
    message: "Owner PIN recovery texting is not set up yet. Contact CounterDoor support.",
  }, 503);
}

// ---------- phone / crypto helpers ----------
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  const digits = raw.replace(/[^0-9]/g, "");
  if (raw.startsWith("+")) {
    return digits.length >= 11 && digits.length <= 15 ? "+" + digits : null;
  }
  if (digits.length === 10) return "+1" + digits; // Canada / US
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  return null;
}

const enc = new TextEncoder();
function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export async function hmacSha256Hex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey(
    "raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Stripe webhook signature (HMAC, no SDK) ----------
export function parseStripeSignature(header: string): { t: number; v1: string[] } {
  const out = { t: 0, v1: [] as string[] };
  for (const part of String(header || "").split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s && s.trim());
    if (k === "t") out.t = Number(v);
    if (k === "v1" && v) out.v1.push(v);
  }
  return out;
}

export async function verifyStripeSignature(
  rawBody: string, header: string, secret: string,
  nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300,
): Promise<boolean> {
  const { t, v1 } = parseStripeSignature(header);
  if (!t || v1.length === 0) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return v1.some((sig) => timingSafeEqual(sig, expected));
}

// ---------- Supabase REST (service role) ----------
// New-format secret keys (sb_secret_...) arrive via SUPABASE_SECRET_KEYS
// (a JSON object keyed by name) and must go on the apikey header ONLY —
// as Authorization: Bearer they are rejected as invalid JWTs, which made
// getOrder throw and payments report "not set up" (Dec 18, 2026).
function serviceKey(env: Env): string {
  const raw = env.SUPABASE_SECRET_KEYS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const v = parsed && (parsed.default || Object.values(parsed)[0]);
      if (typeof v === "string" && v) return v;
    } catch { /* fall through to legacy */ }
  }
  return env.SUPABASE_SERVICE_ROLE_KEY || "";
}
function supabaseReady(env: Env): boolean {
  return !!(env.SUPABASE_URL && serviceKey(env));
}

async function rest(
  deps: Deps, path: string,
  opts: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ status: number; data: any; headers: any }> {
  const res = await deps.fetchFn(
    `${deps.env.SUPABASE_URL}/rest/v1/${path}`,
    {
      method: opts.method || "GET",
      headers: {
        apikey: serviceKey(deps.env),
        // Legacy JWT service_role also works as Bearer; sb_secret_ must not.
        ...(serviceKey(deps.env).startsWith("eyJ")
          ? { Authorization: `Bearer ${serviceKey(deps.env)}` } : {}),
        "Content-Type": "application/json",
        ...(opts.prefer ? { Prefer: opts.prefer } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    },
  );
  let data: any = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data, headers: res.headers };
}

async function rpc(
  deps: Deps, name: string, args: Record<string, unknown>,
): Promise<any> {
  const r = await rest(deps, `rpc/${name}`, { method: "POST", body: args });
  if (r.status >= 400) {
    const msg = String(r.data?.message || r.data?.error || `${name} failed`);
    const err = new Error(msg);
    (err as any).status = r.status;
    throw err;
  }
  return r.data;
}

async function countSms(
  deps: Deps,
  q: { phone?: string; kind?: string; orderId?: string; status?: string; sinceIso: string },
): Promise<number> {
  const params = new URLSearchParams({ select: "id", created_at: `gte.${q.sinceIso}` });
  if (q.phone) params.set("to_phone", `eq.${q.phone}`);
  if (q.kind) params.set("kind", `eq.${q.kind}`);
  if (q.orderId) params.set("order_id", `eq.${q.orderId}`);
  if (q.status) params.set("status", `eq.${q.status}`);
  const r = await rest(deps, `sms_log?${params}`, { prefer: "count=exact" });
  if (r.status >= 400) throw new Error("sms_log count failed");
  const range = r.headers?.get?.("content-range") || "";
  const total = Number(range.split("/")[1]);
  if (Number.isFinite(total)) return total;
  return Array.isArray(r.data) ? r.data.length : 0;
}

async function logSms(
  deps: Deps,
  row: {
    restaurant_id?: string | null; order_id?: string | null; kind: string;
    to_phone: string; provider_id?: string | null; status: string;
    error?: string | null;
  },
  required = false,
): Promise<void> {
  try {
    const r = await rest(deps, "sms_log", { method: "POST", body: row });
    if (r.status >= 400) throw new Error("sms_log write failed");
  } catch (e) {
    // Ordinary logging must not break customer flow. Owner-recovery
    // sent/check rows are security state, so those writes fail closed.
    if (required) throw e;
  }
}

async function audit(
  deps: Deps, restaurantId: string | null, action: string, detail: unknown,
): Promise<void> {
  try {
    await rest(deps, "audit_log", {
      method: "POST",
      body: { restaurant_id: restaurantId, actor: "system", action, detail },
    });
  } catch { /* best effort */ }
}

const ORDER_COLS =
  "id,restaurant_id,order_number,status,fulfilment,customer_phone,total_cents,tracking_token_hash,proof_photo_url,stripe_payment_intent_id,stripe_charge_id";

async function getOrder(deps: Deps, orderId: string): Promise<any | null> {
  const r = await rest(deps, `orders?select=${ORDER_COLS}&id=eq.${orderId}`);
  if (r.status >= 400) throw new Error("order fetch failed");
  return Array.isArray(r.data) && r.data.length ? r.data[0] : null;
}

async function getRestaurant(deps: Deps, id: string): Promise<any | null> {
  const r = await rest(deps, `restaurants?select=id,name,phone,slug&id=eq.${id}`);
  if (r.status >= 400) return null;
  return Array.isArray(r.data) && r.data.length ? r.data[0] : null;
}

// Caller identity: service-role key, or a signed-in member JWT.
async function caller(
  deps: Deps, req: Request,
): Promise<{ service: boolean; userId: string | null }> {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { service: false, userId: null };
  const sk = serviceKey(deps.env);
  const apiKey = (req.headers.get("apikey") || "").trim();
  if ((sk && timingSafeEqual(token, sk)) ||
      (sk && apiKey && timingSafeEqual(apiKey, sk)) ||
      (deps.env.SUPABASE_SERVICE_ROLE_KEY &&
       timingSafeEqual(token, deps.env.SUPABASE_SERVICE_ROLE_KEY))) {
    return { service: true, userId: null };
  }
  try {
    const res = await deps.fetchFn(`${deps.env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: sk,
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.status !== 200) return { service: false, userId: null };
    const user = await res.json();
    return { service: false, userId: user?.id || null };
  } catch {
    return { service: false, userId: null };
  }
}

async function isMember(
  deps: Deps, userId: string, restaurantId: string,
): Promise<boolean> {
  const r = await rest(
    deps,
    `restaurant_members?select=role&user_id=eq.${userId}&restaurant_id=eq.${restaurantId}`,
  );
  return r.status < 400 && Array.isArray(r.data) && r.data.length > 0;
}

// ---------- Twilio ----------
function twilioVerifyReady(env: Env): boolean {
  return !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN &&
            env.TWILIO_VERIFY_SERVICE_SID);
}
function twilioSmsReady(env: Env): boolean {
  return !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN &&
            env.TWILIO_FROM_NUMBER);
}

async function twilioPost(
  deps: Deps, url: string, form: Record<string, string>,
): Promise<{ status: number; data: any }> {
  const basic = btoa(`${deps.env.TWILIO_ACCOUNT_SID}:${deps.env.TWILIO_AUTH_TOKEN}`);
  const res = await deps.fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
  let data: any = null;
  try { data = await res.json(); } catch { /* ignore */ }
  return { status: res.status, data };
}

function twilioErrorText(data: any): string {
  const code = data?.code ? `twilio_${data.code}` : "twilio_error";
  const msg = String(data?.message || "").slice(0, 160);
  return msg ? `${code}: ${msg}` : code;
}

const hourAgo = () => new Date(Date.now() - 3600_000).toISOString();

// ---------- retired customer SMS ----------
// Noor moved customer verification and updates to WhatsApp on
// Dec 18, 2026. These old endpoints stay only so an old client gets a
// plain explanation instead of silently sending a text. Owner-PIN
// recovery below still uses Twilio Verify until separately redesigned.
export async function handleSendSms(req: Request, _deps: Deps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  return json({
    ok: false,
    error: "whatsapp_replaced_sms",
    message: "Customer texts were replaced by WhatsApp. Refresh the page and verify on WhatsApp.",
  }, 410);
}

export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function whatsappUpdateBody(
  kind: string, order: any, restaurant: any, url: string,
): string {
  const restaurantName = restaurant?.name || "the restaurant";
  // Platform sender for now: every message names CounterDoor and the
  // restaurant. Restaurant-owned sender later: restaurant name only.
  const name = restaurant?.sender_scope === "restaurant"
    ? restaurantName
    : `CounterDoor for ${restaurantName}`;
  const num = order.order_number;
  switch (kind) {
    case "verification_success":
      return `${name}: your phone is verified for ordering. We will send essential order updates here. Reply STOP to opt out.`;
    case "placed_tracking":
      return url
        ? `${name}: order ${num} received. Track it here: ${url}`
        : `${name}: order ${num} received. We will send essential updates here.`;
    case "ready_or_nearby":
      return order.fulfilment === "pickup"
        ? `${name}: order ${num} is ready for pickup.`
        : `${name}: order ${num} is on its way and should arrive soon.`;
    case "delivered_proof": {
      const proof = order.proof_photo_url ? ` Proof: ${order.proof_photo_url}` : "";
      return `${name}: order ${num} delivered. Enjoy your meal.${proof}`;
    }
    case "payment_link":
      return `${name}: pay ${money(order.total_cents)} for order ${num} here: ${url} This link expires in 30 minutes. Card details are handled by Stripe and are not saved on CounterDoor servers.`;
    default:
      return `${name}: update on order ${num}.`;
  }
}

export async function handleVerifyPhone(req: Request, _deps: Deps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  return json({
    ok: false,
    verified: false,
    error: "whatsapp_replaced_sms",
    message: "Phone verification moved to WhatsApp. Refresh the page and verify on WhatsApp.",
  }, 410);
}

// ---------- Stripe helpers (audit S5/S6, mediums 2/3) ----------
// Test-vs-live guard, fail closed: the secret key prefix decides the
// mode; a declared STRIPE_MODE that disagrees with the key, or an
// unrecognised key, means payments are NOT configured. Webhook events
// must carry the matching livemode, currency cad, status succeeded.
export function stripeKeyMode(env: Env): "test" | "live" | null {
  const key = env.STRIPE_SECRET_KEY || "";
  if (/^(sk|rk)_test_/.test(key)) return "test";
  if (/^(sk|rk)_live_/.test(key)) return "live";
  return null;
}

export function stripeReady(env: Env): boolean {
  const mode = stripeKeyMode(env);
  if (!mode) return false;
  const declared = (env.STRIPE_MODE || "").trim().toLowerCase();
  if (declared && declared !== mode) return false;
  return true;
}

async function stripeRequest(
  deps: Deps, method: string, path: string,
  form?: Record<string, string>, idempotencyKey?: string,
): Promise<{ status: number; data: any }> {
  const res = await deps.fetchFn(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${deps.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
      ...(deps.account ? { "Stripe-Account": deps.account } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  let data: any = null;
  try { data = await res.json(); } catch { /* ignore */ }
  return { status: res.status, data };
}

// Where this restaurant's card payments go. Live money never falls back to CounterDoor's own account.
async function payAccount(deps: Deps, restaurantId: string): Promise<string | null> {
  return await rpc(deps, "cd_pay_account", {
    p_restaurant: restaurantId, p_live: stripeKeyMode(deps.env) === "live",
  }) || null;
}

// Refund a PaymentIntent in full or part, idempotently. Returns the
// Stripe refund object, or null when Stripe refused (caller audits and
// decides retry vs plain error). charge_already_refunded counts as done.
async function stripeRefund(
  deps: Deps, paymentIntentId: string, amountCents: number,
  idempotencyKey: string, metadata: Record<string, string>,
): Promise<any | null> {
  const form: Record<string, string> = {
    payment_intent: paymentIntentId,
    amount: String(amountCents),
    reason: "requested_by_customer",
  };
  for (const [k, v] of Object.entries(metadata)) {
    form[`metadata[${k}]`] = v;
  }
  const r = await stripeRequest(deps, "POST", "refunds", form, idempotencyKey);
  if (r.status < 400 && r.data?.id) return r.data;
  if (r.data?.error?.code === "charge_already_refunded") {
    return { id: null, status: "succeeded", already_refunded: true };
  }
  return null;
}

async function recordSystemRefund(
  deps: Deps, order: any, amountCents: number, reason: string,
  status: string, stripeRefundId: string | null,
): Promise<void> {
  // One system refund per order (unique index in SQL 18). If a system
  // record already exists (e.g. reject/cancel created it pending),
  // update it with the Stripe outcome instead of double-recording.
  const found = await rest(
    deps,
    `refunds?select=id,amount_cents,status&order_id=eq.${order.id}&kind=eq.system`,
  );
  const existing = Array.isArray(found.data) ? found.data[0] : null;
  if (existing) {
    await rest(deps, `refunds?id=eq.${existing.id}`, {
      method: "PATCH",
      body: {
        status,
        ...(stripeRefundId ? { stripe_refund_id: stripeRefundId } : {}),
        updated_at: new Date().toISOString(),
      },
    }).catch(() => null);
    return;
  }
  await rest(deps, "refunds", {
    method: "POST",
    body: {
      order_id: order.id,
      restaurant_id: order.restaurant_id,
      amount_cents: amountCents,
      reason,
      kind: "system",
      issued_by_name: "system",
      status,
      stripe_refund_id: stripeRefundId,
    },
  }).catch(() => null);
}

async function orderPayments(deps: Deps, orderId: string): Promise<any[]> {
  const r = await rest(
    deps,
    `payments?select=id,order_id,restaurant_id,stripe_payment_intent_id,stripe_charge_id,stripe_account,amount_cents,status&order_id=eq.${orderId}&order=created_at.asc`,
  );
  if (r.status >= 400) throw new Error("payments fetch failed");
  return Array.isArray(r.data) ? r.data : [];
}

async function upsertPayment(
  deps: Deps, order: any, piId: string, chargeId: string | null,
  amountCents: number, status: string,
): Promise<void> {
  const up = await rest(deps, "payments?on_conflict=stripe_payment_intent_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates",
    body: {
      order_id: order.id,
      restaurant_id: order.restaurant_id,
      stripe_payment_intent_id: piId,
      stripe_charge_id: chargeId,
      stripe_account: deps.account || null,
      amount_cents: amountCents,
      status,
      updated_at: new Date().toISOString(),
    },
  });
  if (up.status >= 400) throw new Error("payments upsert failed");
  // Persist the PI on the order too, so a retry reuses/retrieves it
  // instead of creating a second chargeable intent (S6).
  await rest(deps, `orders?id=eq.${order.id}`, {
    method: "PATCH",
    body: {
      stripe_payment_intent_id: piId,
      ...(chargeId ? { stripe_charge_id: chargeId } : {}),
    },
  }).catch(() => null);
}

// ---------- create-payment-intent ----------
// { order_id, tracking_token } for an awaiting_payment order. Amount is
// ALWAYS orders.total_cents (server-recomputed at place_order); any
// client-sent amount is ignored. Returns Stripe client_secret for the
// Payment Element (card + Apple Pay / Google Pay).
// S6: a persisted PaymentIntent is retrieved and reused; an already
// succeeded payment blocks creating a new intent (no double charge).
export async function handleCreatePaymentIntent(
  req: Request, deps: Deps,
): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!stripeReady(deps.env) || !supabaseReady(deps.env)) {
    return notConfigured("payments");
  }
  const body = await readJson(req);
  if (!body) return json({ ok: false, error: "bad_json", message: "Bad request." }, 400);
  const orderId = String(body.order_id || "");
  const token = String(body.tracking_token || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId) || !token) {
    return json({
      ok: false, error: "bad_order",
      message: "This payment link is not valid. Please call the restaurant.",
    }, 400);
  }
  let order: any;
  try {
    order = await getOrder(deps, orderId);
  } catch {
    return json({
      ok: false, error: "payments_failed",
      message: "Payment could not be started. Try again, or call the restaurant.",
    }, 502);
  }
  if (!order || !order.tracking_token_hash ||
      !timingSafeEqual(await sha256Hex(token), order.tracking_token_hash)) {
    return json({
      ok: false, error: "bad_token",
      message: "This payment link is not valid. Please call the restaurant.",
    }, 403);
  }
  if (order.status !== "awaiting_payment") {
    return json({
      ok: false, error: "order_not_awaiting_payment",
      message: order.status === "new" || order.status === "preparing"
        ? "This order is already paid."
        : "This order can no longer be paid online. Please call the restaurant.",
    }, 409);
  }
  if (!Number.isInteger(order.total_cents) || order.total_cents <= 0) {
    return json({
      ok: false, error: "bad_amount",
      message: "This order has no amount to pay. Please call the restaurant.",
    }, 409);
  }

  let payments: any[] = [];
  try {
    payments = await orderPayments(deps, order.id);
  } catch {
    return json({
      ok: false, error: "payments_failed",
      message: "Payment could not be started. Try again, or call the restaurant.",
    }, 502);
  }
  // Already paid (webhook may still be in flight): never a second PI.
  if (payments.some((p) => p.status === "succeeded" ||
                           p.status === "partially_refunded" ||
                           p.status === "refunded")) {
    await audit(deps, order.restaurant_id, "payment_intent_blocked_already_paid", {
      order: order.order_number,
    });
    return json({
      ok: false, error: "already_paid",
      message: "This order is already paid.",
    }, 409);
  }

  let target: string | null;
  try {
    target = await payAccount(deps, order.restaurant_id);
  } catch {
    return json({
      ok: false, error: "payments_failed",
      message: "Payment could not be started. Try again, or call the restaurant.",
    }, 502);
  }
  if (!target && stripeKeyMode(deps.env) === "live") {
    return json({
      ok: false, error: "restaurant_not_connected",
      message: "This restaurant can't take card payments yet. Please call the restaurant.",
    }, 409);
  }

  // Reuse the persisted PaymentIntent when it is still payable.
  const persistedPiId = order.stripe_payment_intent_id ||
    [...payments].reverse().find((p) => p.status === "pending")
      ?.stripe_payment_intent_id || null;
  // An earlier try may sit on another account (the restaurant connected its bank in between).
  const from = payments.find((p) => p.stripe_payment_intent_id === persistedPiId)
    ?.stripe_account || null;
  deps = { ...deps, account: from };
  let idempotencySuffix = "";
  if (persistedPiId) {
    const got = await stripeRequest(
      deps, "GET", `payment_intents/${encodeURIComponent(persistedPiId)}`,
    ).catch(() => null);
    const existing = got && got.status < 400 ? got.data : null;
    if (existing?.id) {
      if (existing.status === "succeeded") {
        // Paid but webhook lost: settle it here exactly like the
        // webhook would, and refuse a second intent.
        const chargeId = typeof existing.latest_charge === "string"
          ? existing.latest_charge : existing.latest_charge?.id || null;
        try {
          await upsertPayment(deps, order, existing.id, chargeId,
            order.total_cents, "succeeded");
          const tr = await rest(
            deps, `orders?id=eq.${order.id}&status=eq.awaiting_payment`,
            { method: "PATCH", prefer: "return=representation",
              body: { status: "new" } },
          );
          if (Array.isArray(tr.data) && tr.data.length > 0) {
            await rest(deps, "order_events", {
              method: "POST",
              body: { order_id: order.id, restaurant_id: order.restaurant_id,
                event: "new", actor: "system",
                detail: { note: "Payment confirmed" } },
            });
          }
          await audit(deps, order.restaurant_id, "payment_recovered_on_retry", {
            order: order.order_number, payment_intent: existing.id,
          });
        } catch { /* webhook remains the backstop */ }
        return json({
          ok: false, error: "already_paid",
          message: "This order is already paid.",
        }, 409);
      }
      if (["requires_payment_method", "requires_confirmation",
           "requires_action", "processing"].includes(existing.status) &&
          from === target &&
          existing.amount === order.total_cents &&
          existing.currency === "cad" && existing.client_secret) {
        return json({
          ok: true,
          client_secret: existing.client_secret,
          payment_intent_id: existing.id,
          amount_cents: order.total_cents,
          currency: "cad",
          account: target,
          order_number: order.order_number,
          reused: true,
        });
      }
      // Moved to the restaurant's own account: the old try must never be payable as well.
      if (from !== target && existing.status !== "canceled") {
        const gone = await stripeRequest(deps, "POST",
          `payment_intents/${encodeURIComponent(existing.id)}/cancel`, {}).catch(() => null);
        if (!gone || gone.status >= 400) {
          return json({
            ok: false, error: "payments_failed",
            message: "An earlier try to pay is still open. Wait a minute and try again.",
          }, 409);
        }
      }
      // Canceled / amount changed: a fresh intent needs a fresh
      // idempotency key or Stripe replays the dead one.
      idempotencySuffix = `-${existing.id}`;
    }
  }

  deps = { ...deps, account: target };
  const form = {
    amount: String(order.total_cents),
    currency: "cad",
    "automatic_payment_methods[enabled]": "true",
    "automatic_payment_methods[allow_redirects]": "never",
    description: `CounterDoor order ${order.order_number}`,
    "metadata[order_id]": order.id,
    "metadata[restaurant_id]": order.restaurant_id,
    "metadata[order_number]": order.order_number,
  };
  const created = await stripeRequest(
    deps, "POST", "payment_intents", form,
    `counterdoor-pi-${order.id}-${order.total_cents}${idempotencySuffix}`,
  ).catch(() => null);
  const pi = created?.data;
  if (!created || created.status >= 400 || !pi?.client_secret) {
    await audit(deps, order.restaurant_id, "payment_intent_failed", {
      order: order.order_number, stripe_status: created?.status || null,
      stripe_code: pi?.error?.code || null, account: target,
    });
    // Stripe may have paused the restaurant's account: ask now, so the owner sees it.
    if (target && created && created.status >= 400) {
      const own = await stripeRequest({ ...deps, account: null }, "GET", `accounts/${target}`).catch(() => null);
      if (own?.data?.id === target) {
        await rpc(deps, "cd_payout_seen", { p_account: target, p_data: own.data }).catch(() => null);
      }
    }
    return json({
      ok: false, error: "payments_failed",
      message: "Payment could not be started. Try again, or call the restaurant.",
    }, 502);
  }

  // Record the attempt + persist the PI id on the order (S6); the
  // webhook is the source of truth for success.
  await upsertPayment(deps, order, pi.id, null, order.total_cents, "pending")
    .catch(() => null);

  return json({
    ok: true,
    client_secret: pi.client_secret,
    payment_intent_id: pi.id,
    amount_cents: order.total_cents,
    currency: "cad",
    account: target,
    order_number: order.order_number,
  });
}

// ---------- stripe-webhook ----------
// Signature-verified. Asserts livemode matches the secret key mode,
// currency cad, PI status succeeded, amount equals the server total.
// Paid-but-closed, amount mismatch and extra succeeded intents are
// auto-refunded with idempotency keys (S5/S6) — never silently kept.
// charge.refunded / refund.* / charge.dispute.* update payment, refund
// and dispute state and audit, so the kitchen is not cooking food that
// was already refunded in the Stripe dashboard.
export async function handleStripeWebhook(
  req: Request, deps: Deps,
): Promise<Response> {
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }
  if (!deps.env.STRIPE_WEBHOOK_SECRET || !supabaseReady(deps.env) ||
      !stripeReady(deps.env)) {
    return notConfigured("payments");
  }
  const raw = await readRawCapped(req);
  if (raw === null) {
    return json({ ok: false, error: "body_too_large" }, 400);
  }
  const signature = req.headers.get("stripe-signature") || "";
  let valid = await verifyStripeSignature(
    raw, signature, deps.env.STRIPE_WEBHOOK_SECRET,
  );
  // Events from the restaurants' own accounts come through a second Stripe
  // destination, which the payouts function sets up and signs with its own secret.
  if (!valid && parseStripeSignature(signature).t) {
    const name = `connect_webhook_${stripeKeyMode(deps.env)}`;
    const own = await rest(deps, `pay_secrets?select=value&name=eq.${name}`).catch(() => null);
    const secret = Array.isArray(own?.data) ? own.data[0]?.value : null;
    valid = !!secret && await verifyStripeSignature(raw, signature, secret);
  }
  if (!valid) {
    return json({ ok: false, error: "bad_signature" }, 400);
  }
  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }
  const type = String(event?.type || "");
  const obj = event?.data?.object || {};
  // Medium 3: an event from the other mode never touches orders.
  const expectLive = stripeKeyMode(deps.env) === "live";
  if (typeof event?.livemode === "boolean" && event.livemode !== expectLive) {
    await audit(deps, null, "stripe_event_mode_mismatch", {
      type, livemode: event.livemode,
    });
    return json({ ok: true, ignored: "mode_mismatch" });
  }
  const account = /^acct_/.test(String(event?.account || "")) ? String(event.account) : null;
  deps = { ...deps, account };

  try {
    if (type === "account.updated") {
      const seen = await rpc(deps, "cd_payout_seen", { p_account: obj.id || account, p_data: obj });
      // Apple Pay and Google Pay need the ordering page's address on every restaurant's account.
      if (seen?.newly_on) {
        const host = new URL(deps.env.PUBLIC_BASE_URL || "https://mdnurdeen.github.io").hostname;
        await stripeRequest({ ...deps, account: obj.id || account }, "POST",
          "payment_method_domains", { domain_name: host }).catch(() => null);
      }
      return json({ ok: true, known: !!seen });
    }
    if (type === "payment_intent.succeeded") {
      const pi = obj;
      const orderId = String(pi.metadata?.order_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
        return json({ ok: true, ignored: "no_order_metadata" });
      }
      const order = await getOrder(deps, orderId);
      if (!order) return json({ ok: true, ignored: "order_not_found" });
      // The order number in a payment is only text, and a restaurant can make payments on
      // its own account by hand. It may only ever pay for that restaurant's own orders.
      if (account) {
        const mine = await rest(deps, `restaurant_payouts?select=restaurant_id&account=eq.${account}`);
        if (mine.status >= 400) throw new Error("payout lookup failed");
        if (mine.data?.[0]?.restaurant_id !== order.restaurant_id) {
          await audit(deps, mine.data?.[0]?.restaurant_id || null, "payment_wrong_account", {
            order: order.order_number, payment_intent: pi.id, account });
          return json({ ok: true, ignored: "wrong_account" });
        }
      }
      const paid = pi.amount_received ?? pi.amount;
      const chargeId = typeof pi.latest_charge === "string"
        ? pi.latest_charge : pi.latest_charge?.id || null;

      // Medium 2: currency / status / amount must all match the order.
      if (pi.currency !== "cad" || pi.status !== "succeeded" ||
          paid !== order.total_cents) {
        await audit(deps, order.restaurant_id, "payment_amount_mismatch", {
          order: order.order_number, expected_cents: order.total_cents,
          paid_cents: paid, currency: pi.currency || null,
          pi_status: pi.status || null, payment_intent: pi.id,
        });
        const refund = await stripeRefund(
          deps, pi.id, paid,
          `counterdoor-autorefund-${pi.id}`,
          { order_id: order.id, reason: "amount_mismatch" },
        );
        await recordSystemRefund(
          deps, order, paid,
          "Payment did not match the order total — automatically refunded",
          refund ? "succeeded" : "failed", refund?.id || null,
        );
        await audit(deps, order.restaurant_id,
          refund ? "payment_mismatch_auto_refunded"
                 : "payment_mismatch_refund_failed", {
            order: order.order_number, paid_cents: paid,
            payment_intent: pi.id, stripe_refund: refund?.id || null,
          });
        // Refund failure: non-2xx so Stripe retries (idempotent).
        return refund
          ? json({ ok: true, refunded: "amount_mismatch" })
          : json({ ok: false, error: "auto_refund_failed" }, 500);
      }

      const payments = await orderPayments(deps, order.id);
      const thisRow = payments.find(
        (p) => p.stripe_payment_intent_id === pi.id);
      const otherSucceeded = payments.find(
        (p) => p.stripe_payment_intent_id !== pi.id &&
               ["succeeded", "partially_refunded", "refunded"]
                 .includes(p.status));
      if (thisRow?.status === "succeeded" && order.status !== "awaiting_payment") {
        return json({ ok: true, duplicate: true });
      }
      if (otherSucceeded) {
        // S6: a second succeeded intent for an already-paid order is
        // an extra charge — refund it automatically, never keep it.
        await upsertPayment(deps, order, pi.id, chargeId, paid, "succeeded");
        const refund = await stripeRefund(
          deps, pi.id, paid,
          `counterdoor-autorefund-${pi.id}`,
          { order_id: order.id, reason: "duplicate_payment" },
        );
        await recordSystemRefund(
          deps, order, paid,
          "Duplicate payment — automatically refunded",
          refund ? "succeeded" : "failed", refund?.id || null,
        );
        if (refund) {
          await upsertPayment(deps, order, pi.id, chargeId, paid, "refunded")
            .catch(() => null);
        }
        await audit(deps, order.restaurant_id,
          refund ? "duplicate_payment_auto_refunded"
                 : "duplicate_payment_refund_failed", {
            order: order.order_number, paid_cents: paid,
            payment_intent: pi.id,
            first_payment_intent: otherSucceeded.stripe_payment_intent_id,
            stripe_refund: refund?.id || null,
          });
        return refund
          ? json({ ok: true, refunded: "duplicate_payment" })
          : json({ ok: false, error: "auto_refund_failed" }, 500);
      }

      await upsertPayment(deps, order, pi.id, chargeId, paid, "succeeded");
      const tr = await rest(
        deps,
        `orders?id=eq.${order.id}&status=eq.awaiting_payment`,
        {
          method: "PATCH",
          prefer: "return=representation",
          body: { status: "new" },
        },
      );
      if (tr.status >= 400) throw new Error("order transition failed");
      const transitioned = Array.isArray(tr.data) && tr.data.length > 0;
      if (transitioned) {
        await rest(deps, "order_events", {
          method: "POST",
          body: {
            order_id: order.id, restaurant_id: order.restaurant_id,
            event: "new", actor: "system",
            detail: { note: "Payment confirmed" },
          },
        });
        await audit(deps, order.restaurant_id, "payment_succeeded", {
          order: order.order_number, amount_cents: order.total_cents,
          payment_intent: pi.id,
        });
        try {
          await processWhatsAppOutbox(deps, order.restaurant_id, 5);
        } catch { /* outbox remains the source of truth */ }
        return json({ ok: true, transitioned: true, duplicate: false });
      }

      // Not transitioned: re-read to tell duplicate from paid-but-closed.
      const fresh = await getOrder(deps, order.id);
      const status = fresh?.status || order.status;
      if (["new", "preparing", "ready", "picked_up", "delivering",
           "delivered", "handed_over"].includes(status)) {
        return json({ ok: true, transitioned: false, duplicate: true });
      }
      // S5: paid, but the order was cancelled/rejected/expired while
      // paying — refund automatically with an idempotency key.
      const refund = await stripeRefund(
        deps, pi.id, paid,
        `counterdoor-autorefund-${pi.id}`,
        { order_id: order.id, reason: "paid_but_closed" },
      );
      await recordSystemRefund(
        deps, order, paid,
        "Paid after the order closed — automatically refunded",
        refund ? "succeeded" : "failed", refund?.id || null,
      );
      if (refund) {
        await upsertPayment(deps, order, pi.id, chargeId, paid, "refunded")
          .catch(() => null);
        await rest(deps, "order_events", {
          method: "POST",
          body: {
            order_id: order.id, restaurant_id: order.restaurant_id,
            event: status, actor: "system",
            detail: { note: "Payment arrived after closing and was automatically refunded" },
          },
        }).catch(() => null);
      }
      await audit(deps, order.restaurant_id,
        refund ? "payment_succeeded_order_closed_refunded"
               : "payment_succeeded_order_closed_refund_failed", {
          order: order.order_number, order_status: status,
          amount_cents: order.total_cents, payment_intent: pi.id,
          stripe_refund: refund?.id || null,
        });
      return refund
        ? json({ ok: true, refunded: "paid_but_closed" })
        : json({ ok: false, error: "auto_refund_failed" }, 500);
    }

    if (type === "payment_intent.payment_failed" ||
        type === "payment_intent.canceled") {
      const pi = obj;
      const found = await rest(
        deps,
        `payments?select=id,order_id,restaurant_id,status&stripe_payment_intent_id=eq.${encodeURIComponent(pi.id)}`,
      );
      const row = Array.isArray(found.data) ? found.data[0] : null;
      if (!row || row.status === "succeeded" || row.status === "failed") {
        return json({ ok: true, duplicate: true });
      }
      const up = await rest(deps, `payments?id=eq.${row.id}`, {
        method: "PATCH",
        body: { status: "failed", updated_at: new Date().toISOString() },
      });
      if (up.status >= 400) throw new Error("payments update failed");
      await rest(deps, "order_events", {
        method: "POST",
        body: {
          order_id: row.order_id, restaurant_id: row.restaurant_id,
          event: "payment_failed", actor: "system",
          detail: { note: "Payment failed — order still awaiting payment" },
        },
      });
      await audit(deps, row.restaurant_id, "payment_failed", {
        payment_intent: pi.id,
        stripe_code: pi.last_payment_error?.code || null,
      });
      return json({ ok: true, failed: true });
    }

    if (type === "charge.refunded") {
      const charge = obj;
      const piId = typeof charge.payment_intent === "string"
        ? charge.payment_intent : charge.payment_intent?.id;
      if (!piId) return json({ ok: true, ignored: "no_payment_intent" });
      const found = await rest(
        deps,
        `payments?select=id,order_id,restaurant_id,amount_cents,status&stripe_payment_intent_id=eq.${encodeURIComponent(piId)}`,
      );
      const row = Array.isArray(found.data) ? found.data[0] : null;
      if (!row) return json({ ok: true, ignored: "payment_not_found" });
      const refunded = Number(charge.amount_refunded || 0);
      const status = refunded >= row.amount_cents
        ? "refunded" : "partially_refunded";
      await rest(deps, `payments?id=eq.${row.id}`, {
        method: "PATCH",
        body: { status, stripe_charge_id: charge.id,
                updated_at: new Date().toISOString() },
      });
      // Reconcile refund records: match Stripe refund ids when the
      // event carries them; record any unrecorded remainder (e.g. a
      // dashboard refund) so caps and the kitchen view stay truthful.
      const stripeRefunds = Array.isArray(charge.refunds?.data)
        ? charge.refunds.data : [];
      for (const sr of stripeRefunds) {
        await rest(
          deps,
          `refunds?stripe_refund_id=eq.${encodeURIComponent(sr.id)}`,
          { method: "PATCH",
            body: { status: sr.status === "failed" ? "failed" : "succeeded",
                    updated_at: new Date().toISOString() } },
        ).catch(() => null);
      }
      const rec = await rest(
        deps,
        `refunds?select=amount_cents,status&order_id=eq.${row.order_id}`,
      );
      const recorded = (Array.isArray(rec.data) ? rec.data : [])
        .filter((r: any) => r.status !== "failed")
        .reduce((sum: number, r: any) => sum + Number(r.amount_cents || 0), 0);
      if (refunded > recorded) {
        const order = await getOrder(deps, row.order_id);
        if (order) {
          await recordSystemRefund(
            deps, order, refunded - recorded,
            "Refunded in Stripe — recorded automatically",
            "succeeded", stripeRefunds[0]?.id || null,
          );
        }
      }
      await rest(deps, "order_events", {
        method: "POST",
        body: {
          order_id: row.order_id, restaurant_id: row.restaurant_id,
          event: "refunded", actor: "system",
          detail: { note: status === "refunded"
            ? "Payment was refunded in full — check before preparing this order"
            : "Payment was partly refunded in Stripe" },
        },
      }).catch(() => null);
      await audit(deps, row.restaurant_id, "charge_refunded", {
        payment_intent: piId, charge: charge.id,
        amount_refunded: refunded, payment_status: status,
      });
      return json({ ok: true, refunded: status });
    }

    if (type === "refund.created" || type === "refund.updated" ||
        type === "refund.failed" || type === "charge.refund.updated") {
      const refund = obj;
      if (!refund.id) return json({ ok: true, ignored: type });
      const status = refund.status === "succeeded" ? "succeeded"
        : refund.status === "failed" || refund.status === "canceled"
          ? "failed" : "pending";
      const up = await rest(
        deps,
        `refunds?stripe_refund_id=eq.${encodeURIComponent(refund.id)}`,
        { method: "PATCH",
          prefer: "return=representation",
          body: { status, updated_at: new Date().toISOString() } },
      );
      const matched = Array.isArray(up.data) && up.data.length > 0;
      await audit(deps, matched ? up.data[0].restaurant_id : null,
        "stripe_refund_event", {
          type, stripe_refund: refund.id, status,
          amount_cents: refund.amount || null, matched,
        });
      return json({ ok: true, refund_status: status, matched });
    }

    if (type === "charge.dispute.created" ||
        type === "charge.dispute.updated" ||
        type === "charge.dispute.closed") {
      const dispute = obj;
      const piId = typeof dispute.payment_intent === "string"
        ? dispute.payment_intent : dispute.payment_intent?.id;
      const chargeId = typeof dispute.charge === "string"
        ? dispute.charge : dispute.charge?.id;
      let row: any = null;
      if (piId) {
        const found = await rest(
          deps,
          `payments?select=id,order_id,restaurant_id,status&stripe_payment_intent_id=eq.${encodeURIComponent(piId)}`,
        );
        row = Array.isArray(found.data) ? found.data[0] : null;
      }
      if (!row && chargeId) {
        const found = await rest(
          deps,
          `payments?select=id,order_id,restaurant_id,status&stripe_charge_id=eq.${encodeURIComponent(chargeId)}`,
        );
        row = Array.isArray(found.data) ? found.data[0] : null;
      }
      if (!row) return json({ ok: true, ignored: "payment_not_found" });
      const disputeStatus = dispute.status === "won" ? "won"
        : dispute.status === "lost" ? "lost"
        : dispute.status === "under_review" ? "evidence_submitted"
        : "open";
      const dueBy = dispute.evidence_details?.due_by;
      await rest(deps, "disputes?on_conflict=stripe_dispute_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates",
        body: {
          order_id: row.order_id,
          restaurant_id: row.restaurant_id,
          stripe_dispute_id: dispute.id,
          amount_cents: Number(dispute.amount || 0),
          reason: dispute.reason || null,
          evidence_deadline: dueBy
            ? new Date(dueBy * 1000).toISOString() : null,
          status: disputeStatus,
        },
      });
      if (type === "charge.dispute.created") {
        await rest(deps, `payments?id=eq.${row.id}`, {
          method: "PATCH",
          body: { status: "disputed",
                  updated_at: new Date().toISOString() },
        }).catch(() => null);
        await rest(deps, "order_events", {
          method: "POST",
          body: {
            order_id: row.order_id, restaurant_id: row.restaurant_id,
            event: "disputed", actor: "system",
            detail: { note: "The customer disputed this payment with their bank" },
          },
        }).catch(() => null);
      }
      await audit(deps, row.restaurant_id, "stripe_dispute_event", {
        type, dispute: dispute.id, status: disputeStatus,
        amount_cents: dispute.amount || null,
        reason: dispute.reason || null,
      });
      return json({ ok: true, dispute_status: disputeStatus });
    }

    return json({ ok: true, ignored: type });
  } catch {
    // Non-2xx makes Stripe retry; transient DB failures should retry.
    return json({ ok: false, error: "webhook_processing_failed" }, 500);
  }
}

// ---------- member-refund ----------
// POST { order_id, amount_cents, reason } with the member's Bearer JWT.
// The DB member_refund RPC (called AS the member) enforces manager+
// membership, manager+ PIN session, cap and unpaid-order rules and
// creates the refund record; this function then executes the Stripe
// refund with an idempotency key and updates the record. Plain errors
// only — raw Stripe/DB errors never reach the client. Cash/phone
// orders with no Stripe payment are recorded as cash refunds.
//
// POST { order_id, execute_pending: true } executes refunds that are
// ALREADY recorded 'pending' for the order (reject / manager-cancel /
// customer-cancel system refunds, SQL 18 S5 follow-up). It never
// creates a refund and never takes an amount from the client:
//   - member path: Bearer JWT; the member_pending_refunds RPC (SQL 19,
//     called AS the member) enforces manager+ membership + manager PIN
//     session and returns the pending records.
//   - customer path: { order_id, tracking_token, execute_pending: true };
//     the tracking-token hash is validated server-side and only that
//     order's pending records execute.
// Execution is idempotent (Stripe key counterdoor-refund-<refund_id>),
// so re-calling is the safe retry. A Stripe/API failure leaves the
// record 'pending' (visible on the order, retryable); only a refund
// Stripe itself reports failed/canceled is marked 'failed'.
// Returns { ok, executed, failed } plainly; ok=false when failed > 0.
export const REFUND_RECORDED_NOT_SENT =
  "The refund is recorded, but it could not be sent to the customer's card yet. Open the order and tap Retry refund in a few minutes, or contact CounterDoor support.";
function publishableKey(env: Env): string {
  const raw = env.SUPABASE_PUBLISHABLE_KEYS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const v = parsed && (parsed.default || Object.values(parsed)[0]);
      if (typeof v === "string" && v) return v;
    } catch { /* fall through */ }
  }
  return env.SUPABASE_ANON_KEY || serviceKey(env);
}

async function markRefund(
  deps: Deps, refundId: string, status: string,
  stripeRefundId?: string | null,
): Promise<void> {
  await rest(deps, `refunds?id=eq.${refundId}`, {
    method: "PATCH",
    body: {
      status,
      ...(stripeRefundId ? { stripe_refund_id: stripeRefundId } : {}),
      updated_at: new Date().toISOString(),
    },
  }).catch(() => null);
}

// Payment row reflects partial vs full once refunds land.
async function syncPaymentRefundState(
  deps: Deps, orderId: string, paid: any,
): Promise<void> {
  const rec = await rest(
    deps, `refunds?select=amount_cents,status&order_id=eq.${orderId}`);
  const refundedTotal = (Array.isArray(rec.data) ? rec.data : [])
    .filter((r: any) => r.status !== "failed")
    .reduce((sum: number, r: any) => sum + Number(r.amount_cents || 0), 0);
  await rest(deps, `payments?id=eq.${paid.id}`, {
    method: "PATCH",
    body: {
      status: refundedTotal >= paid.amount_cents
        ? "refunded" : "partially_refunded",
      updated_at: new Date().toISOString(),
    },
  }).catch(() => null);
}

// Execute already-recorded pending refunds for one order. Amounts come
// from the refund records only. Cash/no-card-payment orders are marked
// 'recorded' with no Stripe call, matching the manager-refund path.
async function executePendingRefunds(
  deps: Deps,
  order: { id: string; restaurant_id: string; order_number?: string },
  pending: any[], via: "member" | "customer",
): Promise<{ executed: number; failed: number; recordedCash: number }> {
  let executed = 0, failed = 0, recordedCash = 0;
  if (!pending.length) return { executed, failed, recordedCash };

  let payments: any[] = [];
  try {
    payments = await orderPayments(deps, order.id);
  } catch { payments = []; }
  const paid = payments.find((p) =>
    ["succeeded", "partially_refunded", "refunded"].includes(p.status) &&
    p.stripe_payment_intent_id);

  if (!paid) {
    for (const rf of pending) {
      await markRefund(deps, rf.id, "recorded");
      await audit(deps, order.restaurant_id, "pending_refund_recorded_cash", {
        order: order.order_number || null, refund_id: rf.id,
        amount_cents: rf.amount_cents, via,
      });
      executed++; recordedCash++;
    }
    return { executed, failed, recordedCash };
  }

  if (!stripeReady(deps.env)) {
    for (const rf of pending) {
      await audit(deps, order.restaurant_id, "pending_refund_failed", {
        order: order.order_number || null, refund_id: rf.id,
        amount_cents: rf.amount_cents, via, reason: "payments_not_configured",
      });
      failed++;
    }
    return { executed, failed, recordedCash };
  }

  deps = { ...deps, account: paid.stripe_account || null };
  for (const rf of pending) {
    const amount = Number(rf.amount_cents);
    if (!rf.id || !Number.isInteger(amount) || amount <= 0 ||
        amount > Number(paid.amount_cents || 0)) {
      await audit(deps, order.restaurant_id, "pending_refund_failed", {
        order: order.order_number || null, refund_id: rf.id || null,
        amount_cents: rf.amount_cents ?? null, via,
        reason: "bad_recorded_amount",
      });
      failed++;
      continue;
    }
    const refund = await stripeRefund(
      deps, paid.stripe_payment_intent_id, amount,
      `counterdoor-refund-${rf.id}`,
      { order_id: order.id, refund_id: rf.id },
    );
    if (!refund) {
      // API/network failure: stays 'pending' so the idempotent retry
      // (same Stripe key) can finish it; never claim it was sent.
      await audit(deps, order.restaurant_id, "pending_refund_failed", {
        order: order.order_number || null, refund_id: rf.id,
        amount_cents: amount, via, reason: "stripe_refused",
      });
      failed++;
      continue;
    }
    const status = refund.status === "failed" || refund.status === "canceled"
      ? "failed"
      : refund.status === "pending" || refund.status === "requires_action"
        ? "pending" : "succeeded";
    await markRefund(deps, rf.id, status, refund.id || null);
    await audit(deps, order.restaurant_id,
      status === "failed" ? "pending_refund_failed" : "pending_refund_executed", {
        order: order.order_number || null, refund_id: rf.id,
        amount_cents: amount, via,
        stripe_refund: refund.id || null, status,
      });
    if (status === "failed") failed++; else executed++;
  }
  await syncPaymentRefundState(deps, order.id, paid);
  return { executed, failed, recordedCash };
}

async function handleExecutePendingRefunds(
  req: Request, deps: Deps, body: Record<string, any>, token: string,
): Promise<Response> {
  const orderId = String(body.order_id || "");
  const trackingToken = String(body.tracking_token || "");
  if (!trackingToken && !token) {
    return json({ ok: false, error: "sign_in_required", executed: 0,
      failed: 0, message: "Sign in first." }, 401);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
    return json({ ok: false, error: "bad_order", executed: 0, failed: 0,
      message: "Order not found." }, 400);
  }
  if (!supabaseReady(deps.env)) return notConfigured("payments");

  let order: { id: string; restaurant_id: string; order_number?: string };
  let pending: any[];
  let via: "member" | "customer";

  if (trackingToken) {
    // Customer-cancel path: validate the token hash server-side; only
    // this order's already-pending records can execute.
    via = "customer";
    let found: any = null;
    try {
      found = await getOrder(deps, orderId);
    } catch {
      return json({ ok: false, error: "refund_execute_failed", executed: 0,
        failed: 1, message: REFUND_RECORDED_NOT_SENT }, 502);
    }
    if (!found || !found.tracking_token_hash ||
        !timingSafeEqual(await sha256Hex(trackingToken),
                         found.tracking_token_hash)) {
      return json({ ok: false, error: "bad_token", executed: 0, failed: 0,
        message: "This tracking link is not valid. Please call the restaurant." },
        403);
    }
    order = { id: found.id, restaurant_id: found.restaurant_id,
              order_number: found.order_number };
    const r = await rest(deps,
      `refunds?select=id,amount_cents,kind,status,reason,created_at` +
      `&order_id=eq.${order.id}&status=eq.pending&order=created_at.asc`);
    if (r.status >= 400) {
      return json({ ok: false, error: "refund_execute_failed", executed: 0,
        failed: 1, message: REFUND_RECORDED_NOT_SENT }, 502);
    }
    pending = Array.isArray(r.data) ? r.data : [];
  } else {
    // Member path: manager+ membership + manager PIN session are
    // enforced by the SQL 19 RPC, called AS the member.
    via = "member";
    const who = await caller(deps, req);
    if (!who.userId) {
      return json({ ok: false, error: "sign_in_required", executed: 0,
        failed: 0, message: "Sign in first." }, 401);
    }
    const rpcRes = await deps.fetchFn(
      `${deps.env.SUPABASE_URL}/rest/v1/rpc/member_pending_refunds`,
      {
        method: "POST",
        headers: {
          apikey: publishableKey(deps.env),
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_order_id: orderId }),
      },
    ).catch(() => null);
    let rpcData: any = null;
    try { rpcData = rpcRes ? await rpcRes.json() : null; } catch { /* ignore */ }
    if (!rpcRes || rpcRes.status >= 400 || !rpcData?.order_id) {
      const msg = String(rpcData?.message || "");
      if (/PIN unlock required|manager or owner/.test(msg) && msg.length < 200) {
        return json({ ok: false, error: "refund_refused", executed: 0,
          failed: 0, message: msg }, 403);
      }
      if (/order not found/.test(msg)) {
        return json({ ok: false, error: "bad_order", executed: 0, failed: 0,
          message: "Order not found." }, 404);
      }
      return json({ ok: false, error: "refund_execute_failed", executed: 0,
        failed: 1, message: REFUND_RECORDED_NOT_SENT }, 502);
    }
    order = { id: rpcData.order_id, restaurant_id: rpcData.restaurant_id,
              order_number: rpcData.order_number };
    pending = Array.isArray(rpcData.refunds) ? rpcData.refunds : [];
  }

  const { executed, failed, recordedCash } =
    await executePendingRefunds(deps, order, pending, via);
  return json({
    ok: failed === 0,
    executed,
    failed,
    recorded_cash: recordedCash,
    message: failed > 0
      ? REFUND_RECORDED_NOT_SENT
      : executed === 0
        ? "No refund is waiting to be sent for this order."
        : recordedCash === executed
          ? "Refund recorded. This order was not paid by card online, so return the cash to the customer."
          : "Refund sent to the customer's card.",
  });
}

export async function handleMemberRefund(
  req: Request, deps: Deps,
): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const body = await readJson(req);
  if (body && body.execute_pending === true) {
    return handleExecutePendingRefunds(req, deps, body, token);
  }
  if (!token) {
    return json({ ok: false, error: "sign_in_required",
      message: "Sign in first." }, 401);
  }
  if (!supabaseReady(deps.env)) return notConfigured("payments");
  const who = await caller(deps, req);
  if (!who.userId) {
    return json({ ok: false, error: "sign_in_required",
      message: "Sign in first." }, 401);
  }
  if (!body) return json({ ok: false, error: "bad_json", message: "Bad request." }, 400);
  const orderId = String(body.order_id || "");
  const amount = body.amount_cents;
  const reason = String(body.reason || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
    return json({ ok: false, error: "bad_order", message: "Order not found." }, 400);
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    return json({ ok: false, error: "bad_amount",
      message: "Enter a refund amount above $0." }, 400);
  }
  if (!reason) {
    return json({ ok: false, error: "reason_required",
      message: "A reason is required for every refund." }, 400);
  }

  // Validate + record AS the member (PIN session + cap live in SQL).
  const rpcRes = await deps.fetchFn(
    `${deps.env.SUPABASE_URL}/rest/v1/rpc/member_refund`,
    {
      method: "POST",
      headers: {
        apikey: publishableKey(deps.env),
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_order_id: orderId,
        p_amount_cents: amount,
        p_reason: reason.slice(0, 200),
      }),
    },
  ).catch(() => null);
  let rpcData: any = null;
  try { rpcData = rpcRes ? await rpcRes.json() : null; } catch { /* ignore */ }
  if (!rpcRes || rpcRes.status >= 400 || !rpcData?.refund_id) {
    const msg = String(rpcData?.message || "");
    const plain = /PIN unlock required|manager or owner|exceeds the cap|not been paid|amount must be positive|reason is required|order not found/
      .test(msg) && msg.length < 200
      ? msg
      : "That refund could not be recorded. Refresh and try again.";
    const status = /PIN unlock|manager or owner/.test(msg) ? 403 : 400;
    return json({ ok: false, error: "refund_refused", message: plain }, status);
  }
  const refundId = rpcData.refund_id;
  const restaurantId = rpcData.restaurant_id;

  // Find the succeeded Stripe payment for this order, if any.
  let payments: any[] = [];
  try {
    payments = await orderPayments(deps, orderId);
  } catch { payments = []; }
  const paid = payments.find((p) =>
    ["succeeded", "partially_refunded"].includes(p.status) &&
    p.stripe_payment_intent_id);
  if (!paid) {
    // Cash / phone order: no card to refund; record stands as cash.
    await rest(deps, `refunds?id=eq.${refundId}`, {
      method: "PATCH",
      body: { status: "recorded", updated_at: new Date().toISOString() },
    }).catch(() => null);
    await audit(deps, restaurantId, "refund_recorded_cash", {
      order: rpcData.id, refund_id: refundId, amount_cents: amount,
    });
    return json({
      ok: true, refund_id: refundId, amount_cents: amount,
      status: "recorded", stripe_refund_id: null,
      message: "Refund recorded. This order was not paid by card online, so return the cash to the customer.",
    });
  }

  if (!stripeReady(deps.env)) {
    await rest(deps, `refunds?id=eq.${refundId}`, {
      method: "PATCH",
      body: { status: "failed", updated_at: new Date().toISOString() },
    }).catch(() => null);
    return notConfigured("payments");
  }
  const refund = await stripeRefund(
    { ...deps, account: paid.stripe_account || null }, paid.stripe_payment_intent_id, amount,
    `counterdoor-refund-${refundId}`,
    { order_id: orderId, refund_id: refundId },
  );
  if (!refund) {
    await rest(deps, `refunds?id=eq.${refundId}`, {
      method: "PATCH",
      body: { status: "failed", updated_at: new Date().toISOString() },
    }).catch(() => null);
    await audit(deps, restaurantId, "refund_stripe_failed", {
      order: rpcData.id, refund_id: refundId, amount_cents: amount,
    });
    return json({
      ok: false, error: "refund_failed",
      message: "The refund could not be sent to the customer's card. Nothing was refunded — try again in a minute.",
    }, 502);
  }
  const refundStatus = refund.status === "failed" ? "failed"
    : refund.status === "pending" ? "pending" : "succeeded";
  await rest(deps, `refunds?id=eq.${refundId}`, {
    method: "PATCH",
    body: {
      status: refundStatus,
      stripe_refund_id: refund.id || null,
      updated_at: new Date().toISOString(),
    },
  }).catch(() => null);
  await syncPaymentRefundState(deps, orderId, paid);
  await audit(deps, restaurantId, "refund_executed", {
    order: rpcData.id, refund_id: refundId, amount_cents: amount,
    stripe_refund: refund.id || null, status: refundStatus,
  });
  return json({
    ok: true, refund_id: refundId, amount_cents: amount,
    status: refundStatus, stripe_refund_id: refund.id || null,
    message: "Refund sent to the customer's card.",
  });
}

// ---------- owner-recovery ----------
// Owner forgot the owner PIN. Caller must be signed in as an owner
// member (email sign-in). The text code goes ONLY to
// restaurants.owner_phone on file — a client-supplied number is never
// used, and the number is only ever returned masked (last 4).
//   { action: "start" }                  -> text a Verify code
//   { action: "reset", code, new_pin }   -> check code, reset owner PIN
//                                            via cd_reset_owner_pin RPC
//                                            (service-role only in SQL).
async function ownerContext(
  deps: Deps, req: Request,
): Promise<{ userId: string; restaurantId: string; phone: string } | Response> {
  const who = await caller(deps, req);
  if (!who.userId) {
    return json({ ok: false, error: "sign_in_required",
      message: "Sign in with the restaurant account first, then recover the owner PIN." }, 401);
  }
  const m = await rest(deps,
    `restaurant_members?select=role,restaurant_id&user_id=eq.${who.userId}`);
  const rows = Array.isArray(m.data) ? m.data : [];
  const owner = rows.find((r: any) => r.role === "owner");
  if (!owner) {
    return json({ ok: false, error: "owner_only",
      message: "Only the owner account can recover the owner PIN." }, 403);
  }
  const r = await rest(deps,
    `restaurants?select=id,owner_phone&id=eq.${owner.restaurant_id}`);
  const rest0 = Array.isArray(r.data) ? r.data[0] : null;
  const phone = normalizePhone(rest0?.owner_phone || "");
  if (!phone) {
    return json({ ok: false, error: "no_owner_phone",
      message: "No owner recovery phone is on file yet. Sign in as Owner and add it in Settings, or contact CounterDoor support." }, 409);
  }
  return { userId: who.userId, restaurantId: owner.restaurant_id, phone };
}

export async function handleOwnerRecovery(req: Request, deps: Deps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!twilioVerifyReady(deps.env) || !supabaseReady(deps.env)) {
    return notConfigured("owner_recovery");
  }
  const body = await readJson(req);
  if (!body) return json({ ok: false, error: "bad_json", message: "Bad request." }, 400);
  const ctx = await ownerContext(deps, req);
  if (ctx instanceof Response) return ctx;
  const masked = "••• " + ctx.phone.slice(-4);

  if (body.action === "start") {
    let sent: number;
    try {
      sent = await countSms(deps, { phone: ctx.phone, kind: "owner_recovery",
        status: "sent", sinceIso: hourAgo() });
    } catch { return notConfigured("owner_recovery"); }
    if (sent >= RATE_LIMITS.verifyCodePerPhoneHour) {
      await logSms(deps, { restaurant_id: ctx.restaurantId, kind: "owner_recovery",
        to_phone: ctx.phone, status: "rate_limited" });
      return json({ ok: false, error: "rate_limited",
        message: "Too many recovery codes requested. Wait a bit and try again." }, 429);
    }
    const r = await twilioPost(deps,
      `https://verify.twilio.com/v2/Services/${deps.env.TWILIO_VERIFY_SERVICE_SID}/Verifications`,
      { To: ctx.phone, Channel: "sms" });
    if (r.status >= 400) {
      await logSms(deps, { restaurant_id: ctx.restaurantId, kind: "owner_recovery",
        to_phone: ctx.phone, status: "failed", error: twilioErrorText(r.data) });
      return json({ ok: false, error: "sms_failed",
        message: "The recovery code could not be sent. Try again in a minute." }, 502);
    }
    try {
      await logSms(deps, { restaurant_id: ctx.restaurantId, kind: "owner_recovery",
        to_phone: ctx.phone, status: "sent", provider_id: r.data?.sid || null }, true);
    } catch { return notConfigured("owner_recovery"); }
    return json({ ok: true, phone_masked: masked });
  }

  if (body.action === "reset") {
    const code = String(body.code || "").trim();
    const newPin = String(body.new_pin || "").trim();
    if (!/^[0-9]{4,10}$/.test(code)) {
      return json({ ok: false, error: "bad_code",
        message: "Enter the code from the text message." }, 400);
    }
    if (!/^[0-9]{6}$/.test(newPin)) {
      return json({ ok: false, error: "bad_pin",
        message: "The new owner PIN must be exactly 6 digits." }, 400);
    }
    let recent: number, checks: number;
    try {
      recent = await countSms(deps, { phone: ctx.phone, kind: "owner_recovery",
        status: "sent", sinceIso: new Date(Date.now() - 15 * 60_000).toISOString() });
      checks = await countSms(deps, { phone: ctx.phone, kind: "owner_recovery",
        status: "check", sinceIso: hourAgo() });
    } catch { return notConfigured("owner_recovery"); }
    if (recent === 0) {
      return json({ ok: false, error: "code_not_requested",
        message: "Request a recovery code first." }, 400);
    }
    if (checks >= RATE_LIMITS.verifyCheckPerPhoneHour) {
      return json({ ok: false, error: "rate_limited",
        message: "Too many code attempts. Wait a bit and request a new code." }, 429);
    }
    const r = await twilioPost(deps,
      `https://verify.twilio.com/v2/Services/${deps.env.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`,
      { To: ctx.phone, Code: code });
    const approved = r.status < 400 && r.data?.status === "approved";
    try {
      await logSms(deps, { restaurant_id: ctx.restaurantId, kind: "owner_recovery",
        to_phone: ctx.phone, status: "check", provider_id: r.data?.sid || null,
        error: approved ? "approved" : "not_approved" }, true);
    } catch { return notConfigured("owner_recovery"); }
    if (!approved) {
      return json({ ok: false, error: "code_mismatch",
        message: "That code did not match or has expired. Request a new code and try again." });
    }
    const rpc = await rest(deps, "rpc/cd_reset_owner_pin", {
      method: "POST",
      body: { p_restaurant_id: ctx.restaurantId, p_pin: newPin,
              p_actor: ctx.userId },
    });
    if (rpc.status >= 400) {
      const msg = String(rpc.data?.message || "");
      return json({ ok: false, error: "pin_rejected",
        message: msg && msg.length < 200 ? msg
          : "That PIN was refused. Pick a different 6-digit PIN." }, 400);
    }
    return json({ ok: true, role: "owner",
      code_version: rpc.data?.code_version ?? null, phone_masked: masked });
  }

  return json({ ok: false, error: "bad_action", message: "Unknown recovery step." }, 400);
}

// ---------- WhatsApp verification + customer updates ----------
// Reverse verification: checkout asks this function for a one-time
// challenge, opens wa.me with the code prefilled, and polls with a
// private poll token. The customer must tap Send in WhatsApp. Meta's
// signed webhook then binds sender phone + restaurant + challenge in
// Postgres; place_order consumes that proof server-side.
//
// Outbound updates are claimed from whatsapp_outbox. Free-form text is
// used only inside Meta's 24-hour customer-service window. Outside it,
// an approved utility template is required; without one the row fails
// plainly instead of pretending Meta accepted it.

export function whatsappEnvReady(env: Env): boolean {
  return !!(
    env.WHATSAPP_ACCESS_TOKEN &&
    env.WHATSAPP_APP_SECRET &&
    env.WHATSAPP_VERIFY_TOKEN &&
    env.WHATSAPP_GRAPH_VERSION
  );
}

function whatsappRandomCode(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `CD-${chars.slice(0, 5).join("")}-${chars.slice(5).join("")}`;
}

function whatsappRandomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function whatsappRpcError(e: unknown): Response {
  const msg = String((e as any)?.message || e || "");
  if (/whatsapp_not_connected/.test(msg)) return notConfigured("whatsapp");
  if (/whatsapp_rate_limited/.test(msg)) {
    return json({
      ok: false,
      error: "rate_limited",
      message: "Too many WhatsApp verification tries. Wait a bit and try again, or call the restaurant.",
    }, 429);
  }
  if (/whatsapp_self_number/.test(msg)) {
    return json({
      ok: false,
      error: "whatsapp_self_number",
      message: "That is the CounterDoor WhatsApp number itself, so it cannot verify itself by sending a message to itself. Use a separate owner or customer mobile number.",
    }, 400);
  }
  if (/whatsapp_consent_required/.test(msg)) {
    return json({
      ok: false,
      error: "consent_required",
      message: "Please agree to essential WhatsApp order updates first.",
    }, 400);
  }
  if (/challenge_not_found/.test(msg)) {
    return json({
      ok: false,
      error: "challenge_not_found",
      message: "That WhatsApp verification link expired. Start again.",
    }, 404);
  }
  if (/restaurant is not taking orders|restaurant not found/.test(msg)) {
    return json({
      ok: false,
      error: "restaurant_unavailable",
      message: "This restaurant is not taking online orders right now. Please call the restaurant.",
    }, 409);
  }
  return json({
    ok: false,
    error: "whatsapp_failed",
    message: "WhatsApp verification could not start. Check the number and try again, or call the restaurant.",
  }, 502);
}

// POST { action:"start", slug, phone, consent:true }
// POST { action:"status", challenge_id, poll_token }
export async function handleWhatsAppVerify(
  req: Request, deps: Deps,
): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!whatsappEnvReady(deps.env) || !supabaseReady(deps.env)) {
    return notConfigured("whatsapp");
  }
  const body = await readJson(req);
  if (!body) return json({ ok: false, error: "bad_json", message: "Bad request." }, 400);

  if (body.action === "start") {
    const slug = String(body.slug || "").trim();
    const phone = normalizePhone(body.phone);
    if (!/^[a-z0-9-]{2,80}$/.test(slug)) {
      return json({ ok: false, error: "bad_restaurant", message: "Restaurant not found." }, 400);
    }
    if (!phone) {
      return json({ ok: false, error: "bad_phone", message: "Enter a valid mobile number." }, 400);
    }
    if (body.consent !== true) {
      return json({
        ok: false,
        error: "consent_required",
        message: "Please agree to essential WhatsApp order updates first.",
      }, 400);
    }
    const code = whatsappRandomCode();
    const pollToken = whatsappRandomToken();
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    let created: any;
    try {
      created = await rpc(deps, "cd_whatsapp_create_challenge", {
        p_slug: slug,
        p_phone: phone,
        p_code_hash: await sha256Hex(code),
        p_poll_token_hash: await sha256Hex(pollToken),
        p_expires_at: expiresAt,
        p_consent: true,
      });
    } catch (e) {
      return whatsappRpcError(e);
    }
    const restaurantName = String(created.restaurant_name || "the restaurant");
    const senderScope = created.sender_scope === "restaurant"
      ? "restaurant" : "platform";
    const message = senderScope === "restaurant"
      ? `Verify my ${restaurantName} order: ${code}. ` +
        `I agree to essential WhatsApp order updates from ${restaurantName}. ` +
        "Reply STOP to opt out."
      : `Verify my ${restaurantName} order via CounterDoor: ${code}. ` +
        `I agree to essential WhatsApp order updates from CounterDoor for ${restaurantName}. ` +
        "Reply STOP to opt out.";
    const displayDigits = String(created.display_phone_number || "")
      .replace(/[^0-9]/g, "");
    return json({
      ok: true,
      challenge_id: created.challenge_id,
      poll_token: pollToken,
      expires_at: created.expires_at,
      display_phone_number: created.display_phone_number,
      sender_scope: senderScope,
      phone_last4: created.phone_last4,
      whatsapp_url:
        `https://wa.me/${displayDigits}?text=${encodeURIComponent(message)}`,
      message,
      status: "pending",
    });
  }

  if (body.action === "status") {
    const challengeId = String(body.challenge_id || "");
    const pollToken = String(body.poll_token || "");
    if (!/^[0-9a-f-]{36}$/i.test(challengeId) || pollToken.length < 32) {
      return json({
        ok: false,
        error: "challenge_not_found",
        message: "That WhatsApp verification link expired. Start again.",
      }, 404);
    }
    try {
      const status = await rpc(deps, "cd_whatsapp_poll_challenge", {
        p_challenge_id: challengeId,
        p_poll_token_hash: await sha256Hex(pollToken),
      });
      return json(status);
    } catch (e) {
      return whatsappRpcError(e);
    }
  }

  return json({ ok: false, error: "bad_action", message: "Unknown WhatsApp step." }, 400);
}

export function whatsappIntent(text: unknown): {
  intent: "verify" | "stop" | "start" | "message" | "other";
  code: string | null;
} {
  const raw = String(text || "").trim();
  if (!raw) return { intent: "other", code: null };
  const codeMatch = raw.toUpperCase().match(/\bCD-[A-Z0-9]{5}-[A-Z0-9]{5}\b/);
  if (codeMatch) return { intent: "verify", code: codeMatch[0] };
  const normalized = raw.toUpperCase().replace(/[^A-Z ]+/g, " ")
    .replace(/\s+/g, " ").trim();
  if (
    ["STOP", "UNSUBSCRIBE", "END", "QUIT", "STOP MESSAGING ME",
     "STOP SENDING MESSAGES", "UNSUBSCRIBE ME"].includes(normalized) ||
    normalized.startsWith("STOP ")
  ) {
    return { intent: "stop", code: null };
  }
  if (["START", "UNSTOP", "START MESSAGES"].includes(normalized)) {
    return { intent: "start", code: null };
  }
  return { intent: "message", code: null };
}

function whatsappMessageText(message: any): string {
  return String(
    message?.text?.body ||
    message?.button?.text ||
    message?.interactive?.button_reply?.title ||
    message?.interactive?.list_reply?.title ||
    "",
  );
}

function whatsappEventIso(timestamp: unknown): string {
  const sec = Number(timestamp);
  return Number.isFinite(sec) && sec > 0
    ? new Date(sec * 1000).toISOString()
    : new Date().toISOString();
}

// Meta webhook: GET challenge + POST signed events. Deploy with
// --no-verify-jwt; Meta's verify token (GET) and app-secret HMAC over
// the raw body (POST) are the authentication.
export async function handleWhatsAppWebhook(
  req: Request, deps: Deps,
): Promise<Response> {
  if (req.method === "GET") {
    if (!deps.env.WHATSAPP_VERIFY_TOKEN) return notConfigured("whatsapp");
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode") || "";
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    if (
      mode === "subscribe" && challenge &&
      timingSafeEqual(token, deps.env.WHATSAPP_VERIFY_TOKEN)
    ) {
      return new Response(challenge, {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }
    return json({ ok: false, error: "bad_verify_token" }, 403);
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }
  if (!deps.env.WHATSAPP_APP_SECRET || !supabaseReady(deps.env)) {
    return notConfigured("whatsapp");
  }

  const raw = await readRawCapped(req);
  if (raw === null) {
    return json({ ok: false, error: "body_too_large" }, 400);
  }
  const signature = req.headers.get("x-hub-signature-256") || "";
  const supplied = signature.replace(/^sha256=/i, "").trim().toLowerCase();
  const expected = await hmacSha256Hex(deps.env.WHATSAPP_APP_SECRET, raw);
  if (!supplied || !timingSafeEqual(supplied, expected)) {
    return json({ ok: false, error: "bad_signature" }, 401);
  }

  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }
  if (payload?.object !== "whatsapp_business_account") {
    return json({ ok: true, ignored: payload?.object || "unknown" });
  }

  const restaurantIds = new Set<string>();
  let processed = 0;
  let duplicates = 0;
  try {
    for (const entry of (payload.entry || []).slice(0, 20)) {
      for (const change of (entry?.changes || []).slice(0, 20)) {
        if (change?.field !== "messages") continue;
        const value = change.value || {};
        const phoneNumberId = String(value.metadata?.phone_number_id || "");
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];

        for (const message of (value.messages || []).slice(0, 50)) {
          const text = whatsappMessageText(message);
          const { intent, code } = whatsappIntent(text);
          const contact = contacts.find((c: any) =>
            c?.wa_id === message?.from || c?.user_id === message?.from_user_id);
          const result = await rpc(deps, "cd_whatsapp_record_inbound", {
            p_provider_message_id: String(message.id || ""),
            p_phone_number_id: phoneNumberId,
            p_from_phone: message.from ? `+${String(message.from).replace(/[^0-9]/g, "")}` : null,
            p_whatsapp_user_id: message.from_user_id || contact?.user_id || null,
            p_message_type: String(message.type || "unknown"),
            p_intent: intent,
            p_code_hash: code ? await sha256Hex(code) : null,
            p_body_hash: text ? await sha256Hex(text) : null,
            // Ordinary customer replies belong on the order thread.
            // Verification codes and STOP/START bodies are not stored.
            p_body: intent === "message" ? text.slice(0, 500) : null,
            p_event_at: whatsappEventIso(message.timestamp),
          });
          processed++;
          if (result?.duplicate) duplicates++;
          if (result?.restaurant_id) restaurantIds.add(result.restaurant_id);
        }

        for (const status of (value.statuses || []).slice(0, 50)) {
          const err = Array.isArray(status.errors) ? status.errors[0] : null;
          const result = await rpc(deps, "cd_whatsapp_record_status", {
            p_provider_message_id: String(status.id || ""),
            p_phone_number_id: phoneNumberId,
            p_recipient_phone: status.recipient_id
              ? `+${String(status.recipient_id).replace(/[^0-9]/g, "")}` : null,
            p_status: String(status.status || ""),
            p_error_code: err?.code ? String(err.code) : null,
            p_error_detail: err?.title || err?.message || null,
            p_event_at: whatsappEventIso(status.timestamp),
          });
          processed++;
          if (result?.duplicate) duplicates++;
          if (result?.restaurant_id) restaurantIds.add(result.restaurant_id);
        }
      }
    }
  } catch {
    // Non-2xx makes Meta retry. Provider-message idempotency in Postgres
    // makes a retry safe after a partial batch.
    return json({ ok: false, error: "webhook_processing_failed" }, 500);
  }

  // Verification-success and any due update can go out immediately.
  // A send failure leaves the durable outbox row queued/failed; the
  // webhook itself was processed, so Meta should not retry it.
  for (const restaurantId of restaurantIds) {
    try {
      await processWhatsAppOutbox(deps, restaurantId, 20);
    } catch { /* outbox remains visible for retry */ }
  }
  return json({ ok: true, processed, duplicates });
}

function whatsappRowOrder(row: any): any {
  const payload = row.payload || {};
  return {
    order_number: row.order_number || payload.order_number || "",
    fulfilment: row.fulfilment || payload.fulfilment || "",
    total_cents: row.total_cents ?? payload.total_cents ?? 0,
    proof_photo_url: row.proof_photo_url || payload.proof_photo_url || null,
  };
}

function whatsappTemplateParams(row: any): string[] {
  const payload = row.payload || {};
  const restaurantName = String(row.restaurant_name || payload.restaurant_name || "the restaurant");
  const restaurant = row.sender_scope === "restaurant"
    ? restaurantName : `CounterDoor for ${restaurantName}`;
  const order = whatsappRowOrder(row);
  const url = String(payload.url || "");
  if (row.kind === "payment_link") {
    return [restaurant, money(order.total_cents), String(order.order_number), url];
  }
  const phrase =
    row.kind === "verification_success" ? "phone verified"
    : row.kind === "placed_tracking" ? "received"
    : row.kind === "ready_or_nearby"
      ? (order.fulfilment === "pickup" ? "ready for pickup" : "on its way")
    : row.kind === "delivered_proof" ? "delivered"
    : "updated";
  return [
    restaurant,
    String(order.order_number || "verification"),
    phrase,
    url || "Reply here if you need help.",
  ];
}

async function sendWhatsAppRow(
  deps: Deps, row: any,
): Promise<{ success: boolean; providerId?: string; error?: string; retryable?: boolean }> {
  const payload = row.payload || {};
  const order = whatsappRowOrder(row);
  const restaurant = {
    name: row.restaurant_name || payload.restaurant_name,
    sender_scope: row.sender_scope,
  };
  const inWindow = row.service_window_expires_at &&
    new Date(row.service_window_expires_at).getTime() > Date.now();

  let message: Record<string, unknown>;
  if (inWindow) {
    message = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: row.to_phone,
      type: "text",
      text: {
        preview_url: false,
        body: whatsappUpdateBody(row.kind, order, restaurant, payload.url || ""),
      },
    };
  } else {
    const templateName = row.kind === "payment_link"
      ? row.payment_link_template_name
      : row.order_update_template_name;
    if (!templateName) {
      return {
        success: false,
        error: "whatsapp_template_not_configured",
        retryable: false,
      };
    }
    message = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: row.to_phone,
      type: "template",
      template: {
        name: templateName,
        language: { code: row.template_language || "en_CA" },
        components: [{
          type: "body",
          parameters: whatsappTemplateParams(row).map((text) => ({
            type: "text",
            text,
          })),
        }],
      },
    };
  }

  const version = encodeURIComponent(deps.env.WHATSAPP_GRAPH_VERSION || "");
  const phoneNumberId = encodeURIComponent(String(row.phone_number_id || ""));
  let res: any;
  try {
    res = await deps.fetchFn(
      `https://graph.facebook.com/${version}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${deps.env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(message),
      },
    );
  } catch {
    return { success: false, error: "whatsapp_network_error", retryable: true };
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* ignore */ }
  const providerId = data?.messages?.[0]?.id;
  if (res.status < 400 && providerId) {
    return { success: true, providerId: String(providerId) };
  }
  const code = data?.error?.code ? String(data.error.code) : "";
  const retryable =
    res.status === 429 || res.status >= 500 ||
    ["130429", "131056", "131000", "133004"].includes(code);
  return {
    success: false,
    error: code === "131050"
      ? "whatsapp_opted_out"
      : code ? `whatsapp_${code}` : `whatsapp_http_${res.status}`,
    retryable,
  };
}

export async function processWhatsAppOutbox(
  deps: Deps,
  restaurantId: string | null = null,
  limit = 20,
): Promise<Record<string, any>> {
  if (!whatsappEnvReady(deps.env) || !supabaseReady(deps.env)) {
    return { ok: false, status: "not_connected", processed: 0, results: [] };
  }
  const claimed = await rpc(deps, "cd_whatsapp_claim_outbox", {
    p_restaurant_id: restaurantId,
    p_limit: limit,
  });
  const rows = Array.isArray(claimed?.rows) ? claimed.rows : [];
  const results: any[] = [];
  for (const row of rows) {
    const sent = await sendWhatsAppRow(deps, row);
    const finished = await rpc(deps, "cd_whatsapp_finish_outbox", {
      p_outbox_id: row.outbox_id,
      p_success: sent.success,
      p_provider_message_id: sent.providerId || null,
      p_error: sent.error || null,
      p_retryable: !!sent.retryable,
      p_next_attempt_at: null,
    });
    results.push({
      outbox_id: row.outbox_id,
      order_id: row.order_id,
      kind: row.kind,
      status: finished.status,
      error: sent.error || null,
    });
  }
  return {
    ok: true,
    processed: results.length,
    sent: results.filter((r) => r.status === "sent").length,
    queued: results.filter((r) => r.status === "queued").length,
    failed: results.filter((r) => ["failed", "opted_out"].includes(r.status)).length,
    results,
  };
}

async function memberRestaurantIds(
  deps: Deps, userId: string,
): Promise<string[]> {
  const r = await rest(
    deps,
    `restaurant_members?select=restaurant_id&user_id=eq.${userId}`,
  );
  return r.status < 400 && Array.isArray(r.data)
    ? r.data.map((row: any) => row.restaurant_id).filter(Boolean)
    : [];
}

function validPublicUrl(deps: Deps, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const base = (deps.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  if (!base) return false;
  try {
    return parsed.host === new URL(base).host;
  } catch {
    return false;
  }
}

// POST actions:
//   process { restaurant_id? }                 service/member
//   enqueue_order_update { order_id, kind, tracking_token? }
//                                              service/member; customer
//                                              token only for placed
//   payment_link { order_id, url, consent }    service/member
export async function handleWhatsAppUpdates(
  req: Request, deps: Deps,
): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!whatsappEnvReady(deps.env) || !supabaseReady(deps.env)) {
    return notConfigured("whatsapp");
  }
  const body = await readJson(req);
  if (!body) return json({ ok: false, error: "bad_json", message: "Bad request." }, 400);
  const who = await caller(deps, req);

  if (body.action === "process") {
    let restaurantId = typeof body.restaurant_id === "string"
      ? body.restaurant_id : null;
    if (!who.service) {
      if (!who.userId) {
        return json({ ok: false, error: "not_authorized", message: "Sign in as the restaurant first." }, 401);
      }
      const ids = await memberRestaurantIds(deps, who.userId);
      if (!ids.length || (restaurantId && !ids.includes(restaurantId))) {
        return json({ ok: false, error: "not_authorized", message: "Sign in as the restaurant first." }, 401);
      }
      restaurantId = restaurantId || ids[0];
    }
    try {
      return json(await processWhatsAppOutbox(deps, restaurantId, 20));
    } catch {
      return json({
        ok: false,
        error: "whatsapp_failed",
        message: "WhatsApp updates could not be sent right now. They stay queued for retry.",
      }, 502);
    }
  }

  if (body.action !== "enqueue_order_update" && body.action !== "payment_link") {
    return json({ ok: false, error: "bad_action", message: "Unknown WhatsApp update." }, 400);
  }
  const kind = body.action === "payment_link"
    ? "payment_link" : String(body.kind || "");
  if (!(WHATSAPP_KINDS as readonly string[]).includes(kind) ||
      kind === "verification_success") {
    return json({ ok: false, error: "bad_kind", message: "Unknown WhatsApp update." }, 400);
  }
  const orderId = String(body.order_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) {
    return json({ ok: false, error: "bad_order", message: "Order not found." }, 400);
  }
  let order: any;
  try {
    order = await getOrder(deps, orderId);
  } catch {
    return notConfigured("whatsapp");
  }
  if (!order) {
    return json({ ok: false, error: "order_not_found", message: "Order not found." }, 404);
  }

  let authorized = who.service;
  if (!authorized && who.userId) {
    authorized = await isMember(deps, who.userId, order.restaurant_id);
  }
  const trackingToken = typeof body.tracking_token === "string"
    ? body.tracking_token : "";
  let tokenValid = false;
  if (trackingToken && order.tracking_token_hash) {
    tokenValid = timingSafeEqual(
      await sha256Hex(trackingToken), order.tracking_token_hash,
    );
  }
  if (!authorized && kind === "placed_tracking" && tokenValid) {
    authorized = true;
  }
  if (!authorized) {
    return json({
      ok: false,
      error: "not_authorized",
      message: "Sign in as the restaurant to send WhatsApp updates.",
    }, 401);
  }

  let url: string | null = null;
  let consent = false;
  if (kind === "payment_link") {
    if (order.status !== "awaiting_payment") {
      return json({
        ok: false,
        error: "order_not_awaiting_payment",
        message: "This order is no longer waiting for payment.",
      }, 409);
    }
    if (body.consent !== true) {
      return json({
        ok: false,
        error: "consent_required",
        message: "Ask the customer for permission to send the WhatsApp payment link first.",
      }, 400);
    }
    consent = true;
    url = String(body.url || "");
    if (!validPublicUrl(deps, url)) {
      return json({
        ok: false,
        error: "bad_url",
        message: "Payment link must be on the restaurant's own site.",
      }, 400);
    }
  } else if (kind === "placed_tracking" && tokenValid) {
    const base = (deps.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
    url = base ? `${base}/?track=${encodeURIComponent(trackingToken)}` : null;
  }

  let enqueued: any;
  try {
    enqueued = await rpc(deps, "cd_whatsapp_enqueue_order_update", {
      p_order_id: order.id,
      p_kind: kind,
      p_url: url,
      p_consent: consent,
      p_consent_source: consent ? "staff_phone_order_whatsapp_consent" : null,
    });
  } catch {
    return json({
      ok: false,
      error: "whatsapp_failed",
      message: "The WhatsApp update could not be queued. Try again, or call the customer.",
    }, 502);
  }
  if (!enqueued?.ok) {
    return json({
      ok: false,
      error: enqueued?.status || "whatsapp_not_connected",
      message: enqueued?.message || "WhatsApp updates are not connected yet.",
      queued: false,
    }, enqueued?.status === "no_consent" ? 409 : 503);
  }

  let processed: Record<string, any>;
  try {
    processed = await processWhatsAppOutbox(deps, order.restaurant_id, 20);
  } catch {
    return json({
      ok: true,
      queued: true,
      status: "queued",
      message: "WhatsApp update queued. It will retry automatically.",
      outbox_id: enqueued.outbox_id,
    });
  }
  const mine = (processed.results || [])
    .find((r: any) => r.outbox_id === enqueued.outbox_id);
  const status = mine?.status || enqueued.status || "queued";
  if (status === "failed" || status === "opted_out") {
    return json({
      ok: false,
      error: mine?.error || "whatsapp_failed",
      message: status === "opted_out" || mine?.error === "whatsapp_opted_out"
        ? "This customer opted out of WhatsApp updates. Call them instead."
        : kind === "payment_link"
          ? "The WhatsApp payment link did not send. Copy the link and send it another way, or call the customer."
          : "The WhatsApp update did not send. Call the customer if it is urgent.",
      queued: false,
      status,
      outbox_id: enqueued.outbox_id,
    }, 502);
  }
  return json({
    ok: true,
    queued: status === "queued",
    duplicate: !!enqueued.duplicate,
    status,
    outbox_id: enqueued.outbox_id,
    message: status === "sent"
      ? "WhatsApp update sent."
      : "WhatsApp update queued. It will retry automatically.",
  });
}
