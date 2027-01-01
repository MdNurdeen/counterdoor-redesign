// CounterDoor order-alert: phone notifications for the restaurant app. Deployed with --no-verify-jwt.
//  send {}: alerts for paid orders nobody has accepted (the database calls this). Returns no order data; calling it early does nothing.
//           and waiting notes for the PlateBy admin, a restaurant or a customer who turned notifications on
//  key  {}: the public key a device needs to turn alerts on
//  test {endpoint}: one test alert to a device that already has alerts on
// The notification never holds the customer's name, phone or address: it can show on a locked screen.
import { newKeys, push, type Keys } from "./push.ts";
type Env = Record<string, string | undefined>;
type Deps = { env: Env; fetchFn: typeof fetch };
const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"], CONTACT = "https://plateby.com/";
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
async function keys(d: Deps): Promise<Keys> {
  const read = async () => (await db(d, "push_keys?select=public_key,private_key&id=eq.1"))[0] as Keys | undefined;
  const have = await read(); if (have) return have;
  await db(d, "push_keys?on_conflict=id", "POST", { id: 1, ...await newKeys() }, "resolution=ignore-duplicates,return=minimal");
  return (await read())!; // the one that was saved first, if two devices asked at once
}
const TABLE: Record<string, string> = { admin: "admin_devices", restaurant: "push_devices", customer: "customer_devices" };
const money = (c: number) => "$" + (c / 100).toFixed(2);
export async function handle(req: Request, d: Deps): Promise<Response> {
  const origin = req.headers.get("origin") || "";
  const json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json", vary: "Origin",
    ...(ORIGINS.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" } : {}) } });
  if (req.method === "OPTIONS") return json(null, 204);
  if (req.method !== "POST" || !serviceKey(d.env)) return json({ ok: false }, 405);
  const b = await req.json().catch(() => ({})) as any;
  const after = async (id: string, r: string, t = "push_devices") => {
    if (r === "gone") await db(d, `${t}?id=eq.${id}`, "DELETE", undefined, "return=minimal").catch(() => null);
    if (r === "sent") await db(d, `${t}?id=eq.${id}`, "PATCH", { last_ok_at: new Date().toISOString() }, "return=minimal").catch(() => null);
  };
  try {
    if (b.action === "key") return json({ ok: true, key: (await keys(d)).public_key });
    if (b.action === "test") {
      const e = String(b.endpoint || "").slice(0, 1000), ago = new Date(Date.now() - 10_000).toISOString();
      const [x] = await db(d, `push_devices?endpoint=eq.${encodeURIComponent(e)}&or=(tested_at.is.null,tested_at.lt.${ago})`, "PATCH", { tested_at: new Date().toISOString() }, "return=representation");
      if (!x) return json({ ok: false, message: "Wait a few seconds, then try again." }, 409);
      const r = await push(x, JSON.stringify({ title: "Alerts are on", body: "New orders will show here when the app is closed.", tag: "test" }), await keys(d), CONTACT, d.fetchFn);
      await after(x.id, r); return json({ ok: r === "sent" });
    }
    if (b.action !== "send") return json({ ok: false }, 400);
    const due = await db(d, "rpc/cd_alert_claim", "POST", {}) as any[], notes = await db(d, "rpc/cd_note_claim", "POST", {}).catch(() => []) as any[];
    if (!due.length && !notes.length) return json({ ok: true });
    const k = await keys(d);
    await Promise.all(due.flatMap((o) => (o.devices || []).map(async (x: any) => {
      const text = JSON.stringify({ title: o.n > 1 ? `Order still waiting: ${o.number}` : `New order ${o.number}`, tag: "order-" + o.order,
        body: `${money(o.total)}, ${o.fulfilment === "delivery" ? "delivery" : "pickup"}${o.later ? ", for later" : ""}. Tap to accept.` });
      await after(x.id, await push(x, text, k, CONTACT, d.fetchFn));
    })));
    await Promise.all(notes.flatMap((n) => (n.devices || []).map(async (x: any) =>
      after(x.id, await push(x, JSON.stringify({ title: n.title, body: n.body, tag: n.tag, kind: n.audience }), k, CONTACT, d.fetchFn, 3600), TABLE[n.audience]))));
    return json({ ok: true });
  } catch (e) { console.error("order-alert", String((e as Error).message || e).slice(0, 300)); return json({ ok: false }, 502); }
}
const D = (globalThis as any).Deno;
if (D?.serve) D.serve((req: Request) => handle(req, { env: D.env.toObject(), fetchFn: fetch }));
