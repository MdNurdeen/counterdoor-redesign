// Finds the logo on the restaurant's own website by reading the page. No AI. Only the restaurant's own site, or the image hosts website builders use.
const HOSTS = ["squarespace-cdn.com", "squarespace.com", "wixstatic.com", "wp.com", "cdn.shopify.com", "cloudinary.com", "imgix.net", "website-files.com", "wsimg.com", "editmysite.com"];
const PRIVATE = /(^|\.)(localhost|local|internal|lan|home|corp|arpa)$/;
export const baseHost = (h: string) => { const p = h.toLowerCase().split("."); const two = /^(co|com|net|org|on|bc|ns|ab|qc|nb|mb|sk|pe|nl)$/.test(p[p.length - 2] || "") && p.length > 2; return p.slice(two ? -3 : -2).join("."); };
export function mayFetch(u: string, site: string, image: boolean) {
  let x: URL; try { x = new URL(u); } catch { return false; }
  const h = x.hostname.toLowerCase();
  if (x.protocol !== "https:" || x.port || x.username || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) || PRIVATE.test(h)) return false;
  const own = baseHost(site); return h === own || h.endsWith("." + own) || (image && HOSTS.some((d) => h === d || h.endsWith("." + d)));
}
async function get(u: string, site: string, image: boolean, max: number, f: typeof fetch) {
  for (let hop = 0; hop < 4; hop++) {
    if (!mayFetch(u, site, image)) return null;
    const r = await f(u, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0 (compatible; PlateBy menu setup)", accept: image ? "image/webp,image/jpeg,image/png,image/svg+xml" : "text/html" } });
    if (r.status >= 300 && r.status < 400) { await r.body?.cancel(); const to = r.headers.get("location"); if (!to) return null; u = new URL(to, u).href; continue; }
    if (!r.ok || !r.body) { await r.body?.cancel(); return null; }
    const parts: Uint8Array[] = []; let n = 0; const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { await rd.cancel(); return null; } parts.push(value); }
    const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    return { type: (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(), bytes: all, url: u };
  }
  return null;
}
/* The restaurant's logo on its own website: what the page itself calls its logo, best guess first. The owner says yes before it is used. */
export function logosIn(html: string, page: string, site: string): string[] {
  const found = new Map<string, number>(), name = baseHost(site).split(".")[0];
  const add = (src: string, score: number, words = "") => {
    let url: string; try { url = new URL(src.replace(/&amp;/g, "&").trim(), page).href.replace(/^http:/, "https:"); } catch { return; }
    if (!mayFetch(url, site, true) || /\.(gif|ico)(\?|$)/i.test(url)) return;
    if (/uber|doordash|skip-?the|grubhub|facebook|instagram|tiktok|google|visa|mastercard|amex|apple-?pay|paypal|tripadvisor|yelp|wordpress|woocommerce|wix|squarespace|placeholder|sprite/i.test(new URL(url).pathname.replace(name, "") + " " + words)) return;
    found.set(url, Math.max(found.get(url) || 0, score));
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) for (const l of m[1].matchAll(/"logo"\s*:\s*(?:"([^"]+)"|\{[^{}]*?"(?:url|contentUrl)"\s*:\s*"([^"]+)")/g)) add((l[1] || l[2] || "").replace(/\\\//g, "/"), 6);
  const head = html.search(/<header\b/i), end = html.search(/<\/header>/i), foot = html.search(/<footer\b/i); let n = 0;
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    if (n++ > 200) break;
    const attr = (k: string) => { const x = m[0].match(new RegExp(`\\s${k}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i")); return x ? (x[2] ?? x[3] ?? "").trim() : ""; };
    const set = (attr("data-srcset") || attr("srcset")).split(/,\s+/).map((q) => q.trim().split(/\s+/)).filter((q) => /^\d+w$/.test(q[1] || "") && parseInt(q[1]) <= 1600).sort((a, b) => parseInt(b[1]) - parseInt(a[1]));
    const src = (set[0] && set[0][0]) || attr("data-src") || attr("data-lazy-src") || attr("src"); if (!src || src.startsWith("data:")) continue;
    const words = [attr("class"), attr("id"), attr("alt")].join(" "), inHead = head >= 0 && m.index! > head && m.index! < end;
    const around = html.slice(Math.max(0, m.index! - 260), m.index!), called = /logo/i.test(words) || /class\s*=\s*["'][^"']*logo[^"']*["'][^<>]*>(\s*<(a|span|picture|source)\b[^>]*>)*\s*$/i.test(around) || /logo/i.test(src);
    if (!called && !inHead) continue;
    add(src, (called ? 3 : 0) + (inHead ? 2 : 0) + (/custom-logo|site-logo|navbar-brand|header-logo/i.test(words) ? 2 : 0) - (foot >= 0 && m.index! > foot ? 2 : 0), words);
  }
  for (const m of html.matchAll(/<link\b[^>]*rel\s*=\s*["']apple-touch-icon[^"']*["'][^>]*>/gi)) { const h = m[0].match(/href\s*=\s*["']([^"']+)["']/i); if (h) add(h[1], 1); }
  return [...found].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}
export async function siteLogos(start: string, f: typeof fetch): Promise<string[]> {
  const site = new URL(start).hostname, first = new URL(start).href.replace(/^http:/, "https:"), out: string[] = [];
  for (const u of new Set([first, new URL("/", first).href])) {
    const r = await get(u, site, false, 3_000_000, f).catch(() => null); if (!r || r.type !== "text/html") continue;
    for (const l of logosIn(new TextDecoder().decode(r.bytes), r.url, site)) if (!out.includes(l)) out.push(l);
    if (out.length) break;
  }
  return out.slice(0, 4);
}
export async function copyPicture(url: string, site: string, f: typeof fetch) {
  const r = await get(url, site, true, 8_000_000, f).catch(() => null);
  return r && ["image/jpeg", "image/png", "image/webp", "image/svg+xml"].includes(r.type) ? r : null;
}
