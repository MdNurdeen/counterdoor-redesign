// Dish photos: from the restaurant's own website, or photos the owner picks. The owner sees every match before it is saved.
// Pages and photos are fetched only from the restaurant's own site, or the image hosts that website builders use.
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
    const r = await f(u, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0 (compatible; CounterDoor menu setup)", accept: image ? "image/webp,image/jpeg,image/png" : "text/html" } });
    if (r.status >= 300 && r.status < 400) { await r.body?.cancel(); const to = r.headers.get("location"); if (!to) return null; u = new URL(to, u).href; continue; }
    if (!r.ok || !r.body) { await r.body?.cancel(); return null; }
    const parts: Uint8Array[] = []; let n = 0; const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { await rd.cancel(); return null; } parts.push(value); }
    const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    return { type: (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(), bytes: all, url: u };
  }
  return null;
}
const plain = (h: string) => h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
export type Photo = { url: string; alt: string; near: string };
export function photosIn(html: string, page: string, site: string): Photo[] {
  const out: Photo[] = [], re = /<img\b[^>]*>/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 80) {
    const attr = (n: string) => { const x = m![0].match(new RegExp(`\\s${n}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i")); return x ? (x[2] ?? x[3] ?? "").replace(/&amp;/g, "&").trim() : ""; };
    const set = (attr("data-srcset") || attr("srcset")).split(/,\s+/).map((s) => s.trim().split(/\s+/)).filter((s) => /^\d+w$/.test(s[1] || "")).map((s) => [s[0], parseInt(s[1])] as [string, number]).filter((s) => s[1] <= 1600).sort((a, b) => b[1] - a[1]);
    const src = (set[0] && set[0][1] >= 400 && set[0][0]) || attr("data-src") || attr("data-lazy-src") || attr("src"); if (!src || src.startsWith("data:")) continue;
    let url: string; try { url = new URL(src, page).href.replace(/^http:/, "https:"); } catch { continue; }
    const alt = plain(attr("alt")).slice(0, 140), w = parseInt(attr("width")) || 999;
    if (!mayFetch(url, site, true) || w < 200 || /\.(svg|gif|ico)(\?|$)/i.test(url) || /logo|favicon|icon|avatar|gift-?card|sprite|wordmark/i.test(url + " " + alt) || out.some((p) => p.url === url)) continue;
    const end = m.index + m[0].length;
    out.push({ url, alt, near: (plain(html.slice(Math.max(0, m.index - 500), m.index)).slice(-80) + " [photo] " + plain(html.slice(end, end + 900)).slice(0, 140)).trim() });
  }
  return out;
}
/* The page given, the home page, and up to two menu pages it links to. A site that cannot be read gives no photos, never an error. */
export async function sitePhotos(start: string, f: typeof fetch): Promise<Photo[]> {
  const site = new URL(start).hostname, first = new URL(start).href.replace(/^http:/, "https:"), pages = [first, new URL("/", first).href], done = new Set<string>(), all: Photo[] = [];
  for (let i = 0; i < pages.length && done.size < 4; i++) {
    const key = pages[i].replace(/[#?].*$/, "").replace(/\/$/, ""); if (done.has(key)) continue; done.add(key);
    try {
      const r = await get(pages[i], site, false, 3_000_000, f); if (!r || r.type !== "text/html") continue;
      const html = new TextDecoder().decode(r.bytes);
      for (const p of photosIn(html, r.url, site)) if (!all.some((x) => x.url === p.url)) all.push(p);
      if (pages.length < 4) for (const l of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) { let u = ""; try { u = new URL(l[1], r.url).href.replace(/^http:/, "https:"); } catch { continue; }
        if (/menu|food/i.test(new URL(u).pathname) && !/\.(pdf|jpe?g|png|webp)$/i.test(u) && mayFetch(u, site, false) && !pages.includes(u) && pages.length < 4) pages.push(u); }
    } catch { /* no photos from this page */ }
  }
  return all.slice(0, 80);
}
export async function onePhoto(url: string, site: string, f: typeof fetch) {
  const r = await get(url, site, true, 8_000_000, f).catch(() => null);
  return r && ["image/jpeg", "image/png", "image/webp"].includes(r.type) ? r : null;
}
