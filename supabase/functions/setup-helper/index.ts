// CounterDoor — setup-helper. Helps an owner sign up: finds the restaurant, reads its menu.
// It only suggests. Nothing is saved here: the owner checks everything in the app, and the app saves it.
// The AI key comes only from the Edge Function secret ANTHROPIC_API_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";
import { ask, checkBody, plainError } from "./core.ts";
import { onePhoto } from "./photos.ts";

const ORIGINS = ["https://order.plateby.com", "https://mdnurdeen.github.io"];
Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "";
  const h = { "access-control-allow-origin": ORIGINS.includes(o) ? o : ORIGINS[0], "access-control-allow-headers": "authorization, apikey, content-type, x-plateby-restaurant",
    "access-control-allow-methods": "POST, OPTIONS", vary: "origin" };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...h, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth)) return json({ error: "Sign in again." }, 401);
  if (Number(req.headers.get("content-length") || 0) > 9_000_000) return json({ error: "That file is too large. Send fewer pages at a time." }, 413);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ error: "The sign-up helper is not switched on yet. You can type everything in for now." }, 503);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const c = checkBody(body);
  if ("error" in c) return json({ error: c.error }, 400);
  const place = (req.headers.get("x-plateby-restaurant") || "").match(/^[0-9a-f-]{36}$/i)?.[0];
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth, ...(place ? { "x-plateby-restaurant": place } : {}) } }, auth: { persistSession: false, autoRefreshToken: false } });
  if (c.kind === "image") { /* a copy of one photo from the owner's own website; no AI, so it does not count as a scan */
    const { data: own } = await asUser.from("restaurant_members").select("role").eq("role", "owner").limit(1);
    if (!own?.length) return json({ error: "Sign in again." }, 403);
    const p = await onePhoto(c.url, c.site, fetch);
    return p ? new Response(p.bytes, { headers: { ...h, "content-type": p.type, "x-content-type-options": "nosniff" } }) : json({ error: "That photo could not be copied." }, 502);
  }
  const { error } = await asUser.rpc("member_ai_begin", { p_kind: c.kind === "match" || c.kind === "webmatch" ? "photo" : c.kind });
  if (error) return json({ error: error.message }, 403);
  /* The app asks for a job: the answer is kept on the server, so a phone that closes the connection can pick it up later. */
  if ((body as any)?.job === true && c.kind !== "find") {
    const { data: job, error: no } = await asUser.rpc("member_ai_job_start", { p_kind: c.kind === "webmatch" ? "match" : c.kind });
    if (no || !job) return json({ error: no?.message || "Try again." }, 403);
    const work = (async () => {
      let result: unknown;
      try { result = { ok: true, data: await ask(c, key, fetch) }; }
      catch (e) { console.error("setup-helper", c.kind, String((e as Error).message || e).slice(0, 300)); result = { error: plainError(e) }; }
      const { error: lost } = await asUser.rpc("member_ai_job_finish", { p_id: job, p_result: result });
      if (lost) console.error("setup-helper finish", String(lost.message).slice(0, 200));
    })();
    (globalThis as any).EdgeRuntime?.waitUntil(work);
    return json({ ok: true, job });
  }
  try { return json({ ok: true, data: await ask(c, key, fetch) }); }
  catch (e) { console.error("setup-helper", c.kind, String((e as Error).message || e).slice(0, 300)); return json({ error: plainError(e) }, 502); }
});
