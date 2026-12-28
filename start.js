/* Home screen app keeps the restaurant (Noor, Dec 22: the ordering link worked in the browser
   but the app added to the home screen opened with no restaurant). The plain manifest starts at
   "./", which drops ?restaurant=, so this page gives the phone a manifest for this restaurant's link,
   and remembers the restaurant for an app that still opens without it. */
(function () {
  var KEY = "cd-last-restaurant";
  var q = new URLSearchParams(location.search), slug = q.get("restaurant");
  /* The manifest link is made here, never written in the page: an iPhone reads a manifest the moment
     its link appears, so a plain one in the page sent the home screen app to "./" with no restaurant.
     iPhone and iPad get no manifest on a restaurant link, so the home screen saves the link as it is. */
  var ios = "standalone" in navigator;
  var addManifest = function (href) {
    var l = document.createElement("link"); l.rel = "manifest"; l.href = href; document.head.appendChild(l);
  };
  var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  if (!slug) {
    if (standalone && !q.get("pay") && !q.get("paid")) {
      try { var s = localStorage.getItem(KEY); if (s) { location.replace("./?restaurant=" + encodeURIComponent(s)); return; } } catch (e) {}
    }
    addManifest("manifest.webmanifest");
    return;
  }
  if (q.get("preview")) return;
  try { localStorage.setItem(KEY, slug); } catch (e) {}
  var abs = function (p) { return new URL(p, location.href).href; };
  var start = abs("./?restaurant=" + encodeURIComponent(slug));
  var m = { name: "Order", short_name: "Order", id: start, start_url: start, scope: abs("./"), display: "standalone",
    background_color: "#ffffff", theme_color: "#ffffff",
    icons: [{ src: abs("icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: abs("icon-512.png"), sizes: "512x512", type: "image/png" },
      { src: abs("icon-maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" }] };
  if (ios) return;
  try { addManifest(URL.createObjectURL(new Blob([JSON.stringify(m)], { type: "application/manifest+json" }))); } catch (e) {}
})();
