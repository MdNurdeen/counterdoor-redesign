// PlateBy: site-logo. {url}: pictures that look like the logo on that website. {image, site}: a copy of one of them, for the owner's browser to fit and save.
// For signed-in owners only. Nothing is saved here. Deployed with --no-verify-jwt; the sign-in is checked below.
import { copyPicture, mayFetch, siteLogos } from "./find.ts";
const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"];
Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "";
  const h = { "access-control-allow-origin": ORIGINS.includes(o) ? o : ORIGINS[0], "access-control-allow-headers": "authorization, apikey, content-type, x-plateby-restaurant", "access-control-allow-methods": "POST, OPTIONS", vary: "origin" };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...h, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  const auth = req.headers.get("authorization") || "";
  if (req.method !== "POST" || !/^Bearer\s+\S+/.test(auth)) return json({ error: "Sign in again." }, 401);
  const own = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/restaurant_members?select=role&role=eq.owner&limit=1", { headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: auth } }).then((r) => r.ok ? r.json() : []).catch(() => []);
  if (!Array.isArray(own) || !own.length) return json({ error: "Sign in again." }, 403);
  const b = await req.json().catch(() => null) as any;
  try {
    if (typeof b?.url === "string") {
      const u = new URL(b.url.slice(0, 250)); u.protocol = "https:"; if (!mayFetch(u.href, u.hostname, false)) return json({ error: "That website link does not look right." }, 400);
      return json({ ok: true, logos: await siteLogos(u.href, fetch) });
    }
    const site = new URL(String(b?.site || "")).hostname, url = String(b?.image || "").slice(0, 1000);
    const p = mayFetch(url, site, true) ? await copyPicture(url, site, fetch) : null;
    return p ? new Response(p.bytes, { headers: { ...h, "content-type": p.type, "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'" } }) : json({ error: "That picture could not be copied." }, 502);
  } catch { return json({ error: "That website did not answer." }, 502); }
});
