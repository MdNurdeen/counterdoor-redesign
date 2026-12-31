/* Where the driver is, for the customer. driver-chat.js asks the server every few seconds and hands the answer over.
   The server gives a position only while the driver has this order's food. The map kit is the restaurant app's own copy
   and is loaded only when there is something to show. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const STALE = 120; /* seconds: the driver's phone reports about every 12 */
  let kit = null, M = null; /* the map on screen: { key, map, up, marks, points, hands, road, asked, asking } */

  function loadKit() {
    return kit = kit || new Promise((yes, no) => {
      const css = document.createElement("link"), js = document.createElement("script"), base = "restaurant/maplibre/";
      css.rel = "stylesheet"; css.href = base + "maplibre-gl.css"; js.src = base + "maplibre-gl-csp.js";
      js.onload = () => { if (!window.maplibregl) return js.onerror(); maplibregl.setWorkerUrl(new URL(base + "maplibre-gl-csp-worker.js", location.href).href); yes(); };
      js.onerror = () => { kit = null; js.remove(); css.remove(); no(new Error("map")); };
      document.head.append(css, js);
    });
  }
  function hide() {
    if (M && M.map) try { M.map.remove(); } catch (e) {}
    M = null;
    const box = $("driverMap"); if (box.hidden) return;
    box.hidden = true; $("driverMapIn").innerHTML = ""; $("driverMapOff").hidden = true; box.classList.remove("is-big"); $("driverMapBig").textContent = "Bigger";
  }
  const metres = (a, b) => { const x = (b[0] - a[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), y = (b[1] - a[1]) * 111320; return Math.hypot(x, y); };
  /* The nearest place on the route: how far off it is, which piece of the line, and the point itself. */
  function onRoad(at, line) {
    let best = { off: Infinity, i: 0, p: line[0] }; const c = Math.cos(at[1] * Math.PI / 180);
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1], vx = (b[0] - a[0]) * c, vy = b[1] - a[1], n = vx * vx + vy * vy;
      const t = n ? Math.max(0, Math.min(1, ((at[0] - a[0]) * c * vx + (at[1] - a[1]) * vy) / n)) : 0;
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], off = metres(at, p);
      if (off < best.off) best = { off, i, p };
    }
    return best;
  }
  const long = (line) => line.reduce((m, p, i) => i ? m + metres(line[i - 1], p) : 0, 0);

  function words() {
    if (!M) return;
    const t = M.track, age = t.at.age + (Date.now() - M.got) / 1000, old = age > STALE, r = M.road, el = $("driverMapText");
    let s;
    if (old) s = `Last seen ${Math.round(age / 60)} min ago. The map moves again when the driver's phone is back.`;
    else if (t.to && metres(M.at, [t.to.lng, t.to.lat]) < 120) s = "Almost at your door";
    else if (r && r.left) { const mins = Math.max(1, Math.round(r.secs * long(r.left) / (r.metres || 1) / 60)); s = `About ${mins} min away`; }
    else s = "On the way to you";
    if (el.textContent !== s) el.textContent = s;
    $("driverMap").classList.toggle("is-old", old);
  }
  function mark(kind, at, html) {
    let m = M.marks[kind];
    if (!m) { const el = document.createElement("div"); el.className = "map-pin is-" + kind; m = M.marks[kind] = { el, at, pin: new maplibregl.Marker({ element: el }).setLngLat(at).addTo(M.map) }; }
    if (m.html !== html) { m.el.innerHTML = html; m.html = html; }
    if (m.at[0] === at[0] && m.at[1] === at[1]) return;
    /* Glides to the new place instead of jumping. */
    const from = m.shown || m.at, t0 = performance.now(); m.at = at; cancelAnimationFrame(m.raf);
    if (still()) { m.shown = at; m.pin.setLngLat(at); return; }
    const go = (t) => { if (!M || M.marks[kind] !== m) return; const k = Math.min(1, Math.max(0, (t - t0) / 1500)), e = k * (2 - k);
      m.shown = [from[0] + (at[0] - from[0]) * e, from[1] + (at[1] - from[1]) * e]; m.pin.setLngLat(m.shown); if (k < 1) m.raf = requestAnimationFrame(go); };
    m.raf = requestAnimationFrame(go);
  }
  /* Keeps the driver and the door in view, unless the customer moved the map. */
  function fit(now) {
    if (!M || !M.map || M.hands && !now) return;
    const p = [M.at].concat(M.to ? [M.to] : [], M.road ? M.road.left : []);
    M.map.fitBounds(p.reduce((b, x) => b.extend(x), new maplibregl.LngLatBounds(p[0], p[0])), { padding: { top: 60, bottom: 44, left: 52, right: 52 }, maxZoom: 15, duration: now || still() ? 0 : 900 });
  }
  function drawRoad() {
    if (!M || !M.up) return;
    const m = M.map, data = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: M.road ? M.road.left : [] } }, src = m.getSource("road");
    if (src) return void src.setData(data);
    const label = (m.getStyle().layers.find((l) => l.type === "symbol") || {}).id, layout = { "line-cap": "round", "line-join": "round" };
    m.addSource("road", { type: "geojson", data });
    m.addLayer({ id: "road-edge", type: "line", source: "road", layout, paint: { "line-color": "#ffffff", "line-width": 7 } }, label);
    m.addLayer({ id: "road", type: "line", source: "road", layout, paint: { "line-color": "#16181a", "line-width": 4 } }, label);
  }
  async function follow() {
    const me = M; if (!me.to) return;
    let hit = me.road && onRoad(me.at, me.road.line);
    if ((!hit || hit.off > 120) && !me.asking && Date.now() - (me.asked || 0) > 15000) {
      me.asking = true; me.asked = Date.now();
      try {
        const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${me.at.join(",")};${me.to.join(",")}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
        const r = (await res.json()).routes[0]; me.road = { line: r.geometry.coordinates, left: r.geometry.coordinates, secs: r.duration, metres: r.distance }; me.first = true;
      } catch (e) { if (hit) me.road = null; /* off the old line and no new one: show no line rather than a wrong one */ }
      me.asking = false; if (M !== me) return;
      hit = me.road && onRoad(me.at, me.road.line);
    }
    if (hit && me.road) me.road.left = [hit.p].concat(me.road.line.slice(hit.i + 1));
    drawRoad(); words(); fit(me.first && !me.hands); me.first = false;
  }
  function place() {
    if (!M || !M.map) return;
    if (M.to) mark("home", M.to, '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/></svg>');
    mark("driver", M.at, esc(M.track.name || "Driver"));
    if (!M.fitted) { M.fitted = true; fit(true); }
    follow();
  }
  /* track: { name, at: { lat, lng, age }, to } from the server, or null. key: the order. */
  function show(track, key) {
    const at = track && track.at && isFinite(track.at.lat) && isFinite(track.at.lng) ? [+track.at.lng, +track.at.lat] : null;
    if (!at) return hide();
    if (M && M.key !== key) hide();
    if (!M) M = { key, marks: {} };
    const me = M, box = $("driverMap");
    Object.assign(me, { track, at, got: Date.now(), to: track.to ? [+track.to.lng, +track.to.lat] : null });
    box.hidden = false; words();
    loadKit().then(() => {
      if (M !== me) return;
      if (!me.map) {
        const off = $("driverMapOff"), m = me.map = new maplibregl.Map({ container: $("driverMapIn"), style: "https://tiles.openfreemap.org/styles/positron", center: at, zoom: 13,
          attributionControl: { compact: false }, dragRotate: false, pitchWithRotate: false, cooperativeGestures: false });
        me.marks = {}; me.fitted = false; m.touchZoomRotate.disableRotation();
        m.on("style.load", () => { if (M !== me) return; me.up = true; off.hidden = true; drawRoad(); });
        /* No map pictures: say so, drop this try, and the next position tries again. */
        m.on("error", () => { if (me.up || me.map !== m) return; off.hidden = false; me.map = null; me.marks = {}; setTimeout(() => { try { m.remove(); } catch (e) {} }, 0); });
        ["dragstart", "wheel", "touchstart"].forEach((ev) => m.on(ev, () => { me.hands = true; }));
      }
      place();
    }).catch(() => { if (M === me) $("driverMapOff").hidden = false; });
  }
  $("driverMapBig").addEventListener("click", () => {
    const on = $("driverMap").classList.toggle("is-big"); $("driverMapBig").textContent = on ? "Smaller" : "Bigger";
    if (M && M.map) { M.map.resize(); M.hands = false; fit(true); }
    if (on) $("driverMap").scrollIntoView({ block: "nearest" });
  });
  setInterval(words, 15000);
  window.CounterDoorDriverMap = { show, hide };
})();
