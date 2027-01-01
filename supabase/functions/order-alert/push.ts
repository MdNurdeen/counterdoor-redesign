// Web push (RFC 8291 and RFC 8292) with the built-in crypto only, so it can be tested anywhere.
const te = new TextEncoder();
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const EC = { name: "ECDH", namedCurve: "P-256" } as const, SIGN = { name: "ECDSA", namedCurve: "P-256" } as const;
export type Keys = { public_key: string; private_key: JsonWebKey };
export type Device = { endpoint: string; p256dh: string; auth: string };
export async function newKeys(): Promise<Keys> {
  const k = await crypto.subtle.generateKey(SIGN, true, ["sign", "verify"]) as CryptoKeyPair;
  return { public_key: b64(await crypto.subtle.exportKey("raw", k.publicKey)), private_key: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const k = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource }, k, len * 8));
}
export async function encrypt(d: Device, text: string) {
  const theirs = un64(d.p256dh), me = await crypto.subtle.generateKey(EC, true, ["deriveBits"]) as CryptoKeyPair, mine = new Uint8Array(await crypto.subtle.exportKey("raw", me.publicKey));
  const pub = await crypto.subtle.importKey("raw", theirs as BufferSource, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, me.privateKey, 256)), salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(un64(d.auth), shared, join(te.encode("WebPush: info\0"), theirs, mine), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, key, join(te.encode(text), new Uint8Array([2])) as BufferSource));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
export async function pass(endpoint: string, k: Keys, contact: string) {
  const part = (o: unknown) => b64(te.encode(JSON.stringify(o)));
  const head = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: contact });
  const key = await crypto.subtle.importKey("jwk", k.private_key, SIGN, false, ["sign"]);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(head)))}, k=${k.public_key}`;
}
const OK = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;
/* "sent", "gone" (the device turned alerts off or was reset) or "failed". */
export async function push(d: Device, text: string, k: Keys, contact: string, f: typeof fetch, ttl = 120): Promise<"sent" | "gone" | "failed"> {
  if (!OK.test(d.endpoint)) return "gone";
  try {
    const r = await f(d.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000), body: await encrypt(d, text) as BodyInit,
      headers: { authorization: await pass(d.endpoint, k, contact), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(ttl), urgency: "high" } });
    await r.body?.cancel();
    if (r.status === 404 || r.status === 410) return "gone";
    if (!r.ok) console.error("order-alert", new URL(d.endpoint).hostname, r.status);
    return r.ok ? "sent" : "failed";
  } catch (e) { console.error("order-alert", String((e as Error).message || e).slice(0, 200)); return "failed"; }
}
