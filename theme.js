/* Theme — priority order (Noor, Dec 17 2026):
   1. Host restaurant website theme, when passed. The ordering page is
      embedded in the restaurant's own site, so it must never show light
      while the restaurant site around it is dark (or vice versa).
      Host passes it two ways:
        - on load:  ?theme=dark  or  ?theme=light  in the ordering URL
        - live:     parent window postMessage
                    { type: "counterdoor-theme", theme: "dark" | "light" | "auto" }
                    ("auto" = host stops declaring; fall through below)
      Live messages are accepted ONLY from the host origin declared in
      the ordering URL (&host_origin=https://restaurant-site.example)
      or from this page's own origin. Any other frame is ignored, so a
      random embedding page cannot flip a customer's theme.
   2. Customer's explicit Auto / Light / Dark choice on this page
      (remembered on device; matters standalone or when host is silent).
   3. Phone setting (prefers-color-scheme) — the Auto fallback.
   Runs in <head> before first paint: no white flash for dark users.
   <html data-theme="dark|light"> is the single source of truth. */
(function () {
  var KEY = "counterdoor-theme";
  var mq = window.matchMedia("(prefers-color-scheme: dark)");
  var valid = function (v) { return v === "dark" || v === "light" ? v : null; };
  var hostTheme = null;
  try {
    hostTheme = valid(new URLSearchParams(location.search).get("theme"));
  } catch (e) { /* no host signal */ }
  function stored() { try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; } }
  function apply() {
    var pref = stored();
    var dark = hostTheme ? hostTheme === "dark"
      : pref === "dark" ? true
      : pref === "light" ? false
      : mq.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.dataset.themePref = pref;
    document.documentElement.dataset.themeSource =
      hostTheme ? "host" : pref !== "auto" ? "manual" : "phone";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#131311" : "#ffffff");
    document.querySelectorAll("[data-theme-choice]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.themeChoice === pref));
    });
  }
  apply();
  if (mq.addEventListener) mq.addEventListener("change", apply);
  var hostOrigin = null;
  try {
    var declared = new URLSearchParams(location.search).get("host_origin");
    if (declared) hostOrigin = new URL(declared).origin;
  } catch (e) { hostOrigin = null; }
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin && e.origin !== hostOrigin) return;
    var d = e && e.data;
    if (!d || typeof d !== "object" || d.type !== "counterdoor-theme") return;
    if (d.theme === "auto") hostTheme = null;
    else if (valid(d.theme)) hostTheme = d.theme;
    else return; /* invalid values ignored, theme unchanged */
    apply();
  });
  /* "Not you?" / sign-out clears every CounterDoor key incl. theme:
     fall back to Auto immediately instead of keeping a stale choice. */
  window.addEventListener("counterdoor-device-cleared", apply);
  document.addEventListener("DOMContentLoaded", function () {
    apply();
    document.querySelectorAll("[data-theme-choice]").forEach(function (b) {
      b.addEventListener("click", function () {
        try { localStorage.setItem(KEY, b.dataset.themeChoice); } catch (e) {}
        apply();
      });
    });
  });
})();

/* 3. Unknown restaurant link (Muse, Dec 22). The engine asks for the restaurant before app.js
   loads, and only says "something went wrong". Read the server's own answer to that first call
   here, so app.js can say "We can't find this restaurant" at once instead of after a retry.
   Only the restaurant lookup is read; nothing is changed. */
(function () {
  if (!window.fetch) return;
  const early = window.fetch.bind(window);
  window.__cdUnknownRestaurant = false;
  window.fetch = async function (input, init) {
    const res = await early(input, init);
    try {
      if (!res.ok && /\/rpc\/get_(public|preview)_shelf(\?|$)/.test(String((input && input.url) || input))) {
        const d = await res.clone().json();
        if (/not available|not found/i.test(String((d && d.message) || ""))) {
          window.__cdUnknownRestaurant = true;
          if (typeof window.__cdShowUnknownRestaurant === "function") window.__cdShowUnknownRestaurant();
        }
      }
    } catch (e) { /* reading the reason is optional */ }
    return res;
  };
})();
