// PlateBy close-account: removes restaurants and accounts whose owner asked for it and whose 14 days are over. Deployed with --no-verify-jwt.
// The database calls it every hour when something is due. It takes no names or ids from outside, so calling it early does nothing.
type Env = Record<string, string | undefined>;
type Deps = { env: Env; fetchFn: typeof fetch };
function serviceKey(env: Env): string {
  try { const p = JSON.parse(env.SUPABASE_SECRET_KEYS || ""); const v = p.default || Object.values(p)[0]; if (v) return String(v); } catch { /* older key */ }
  return env.SUPABASE_SERVICE_ROLE_KEY || "";
}
async function call({ env, fetchFn }: Deps, path: string, method: string, body?: unknown) {
  const k = serviceKey(env);
  const r = await fetchFn(`${env.SUPABASE_URL}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: k, ...(k.startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {}), "Content-Type": "application/json" } });
  const data = await r.json().catch(() => null);
  if (!r.ok && !(method === "DELETE" && r.status === 404)) throw new Error(`${path} ${r.status} ${String(data?.message || data?.msg || "").slice(0, 120)}`);
  return data;
}
export async function handle(req: Request, d: Deps): Promise<Response> {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  if (req.method !== "POST" || !serviceKey(d.env)) return json({ ok: false }, 405);
  let done = 0, failed = 0;
  try {
    for (const c of await call(d, "/rest/v1/rpc/cd_close_due", "POST", {}) as any[]) {
      try {
        // The restaurant was removed earlier but the login was not: only the login is left.
        if (c.login_only) { await call(d, `/auth/v1/admin/users/${c.user_id}`, "DELETE"); done++; continue; }
        // Pictures first: once the restaurant is gone nothing says whose they were.
        for (let i = 0; i < c.files.length; i += 100) await call(d, "/storage/v1/object/counterdoor-images", "DELETE", { prefixes: c.files.slice(i, i + 100) });
        const r = await call(d, "/rest/v1/rpc/cd_close_purge", "POST", { p_restaurant: c.restaurant_id });
        if (r?.delete_user) await call(d, `/auth/v1/admin/users/${c.user_id}`, "DELETE");
        if (r?.ok) done++;
      } catch (e) { failed++; console.error("close-account", String((e as Error).message || e).slice(0, 300)); }
    }
  } catch (e) { console.error("close-account", String((e as Error).message || e).slice(0, 300)); return json({ ok: false }, 502); }
  return json({ ok: !failed, done });
}
const D = (globalThis as any).Deno;
if (D?.serve) D.serve((req: Request) => handle(req, { env: D.env.toObject(), fetchFn: fetch }));
