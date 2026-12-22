/* Never run inside another site's page: a page that frames this one could
   trick a tap. Show a link to open it properly instead. */
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location.replace(window.self.location.href); } catch (e) { /* blocked: stay hidden */ }
}
/* Runs before the first paint: light or dark, from this device's setting
   (Settings, This device) or from the phone itself. Also tells the engine this
   is the restaurant app, which must happen before the engine loads. */
window.CounterDoorConfig = { restaurantApp: true };
(function () {
  var mq = matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    var pick = "auto";
    try { pick = localStorage.getItem("cd-v2-look") || "auto"; } catch (e) {}
    var dark = pick === "dark" || (pick === "auto" && mq.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = dark ? "#151715" : "#ffffff";
  }
  apply();
  mq.addEventListener("change", apply);
  addEventListener("cd-look", apply);
})();
