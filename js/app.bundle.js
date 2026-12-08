(() => {
  // js/engine.js
  var SOURCES = {
    overpass: [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.private.coffee/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
    ],
    osrm: "https://router.project-osrm.org"
  };
  var WALK_SPEED = 1.25;
  var CATS = {
    grocery: "\u0628\u0642\u0627\u0644\u0629 \u0648\u0633\u0648\u0628\u0631\u0645\u0627\u0631\u0643\u062A",
    food: "\u0645\u0637\u0627\u0639\u0645 \u0648\u0645\u0642\u0627\u0647\u064D",
    bakery: "\u0645\u062E\u0627\u0628\u0632",
    pharmacy: "\u0635\u064A\u062F\u0644\u064A\u0627\u062A",
    laundry: "\u0645\u063A\u0627\u0633\u0644",
    barber: "\u062D\u0644\u0627\u0642\u0648\u0646",
    other: "\u0645\u062D\u0644\u0627\u062A \u0623\u062E\u0631\u0649"
  };
  var R = 6371008;
  var rad = (d) => d * Math.PI / 180;
  function dist(a, b, c, d) {
    const p = rad(c - a), q = rad(d - b);
    const h = Math.sin(p / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(q / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  var Grid = class {
    constructor(cell = 5e-3) {
      this.c = cell;
      this.m = /* @__PURE__ */ new Map();
    }
    key(la, lo) {
      return Math.floor(la / this.c) + ":" + Math.floor(lo / this.c);
    }
    add(o) {
      const k = this.key(o.lat, o.lon);
      (this.m.get(k) || this.m.set(k, []).get(k)).push(o);
    }
    near(la, lo, r) {
      const n = Math.ceil(r / (this.c * 1e5)) + 1, i0 = Math.floor(la / this.c), j0 = Math.floor(lo / this.c), out = [];
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        const a = this.m.get(i0 + i + ":" + (j0 + j));
        if (!a) continue;
        for (const o of a) {
          const d = dist(la, lo, o.lat, o.lon);
          if (d <= r) out.push([o, d]);
        }
      }
      return out;
    }
  };
  function segDist(p, a, b) {
    const k = Math.cos(rad(p[0])) * 111320, m = 110540;
    const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * m, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * m;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? -(ax * dx + ay * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(ax + t * dx, ay + t * dy);
  }
  function nearLine(pt, line, tol) {
    for (let i = 1; i < line.length; i++) if (segDist(pt, line[i - 1], line[i]) <= tol) return true;
    return false;
  }
  function hull(pts2) {
    if (pts2.length < 3) return pts2.slice();
    const p = pts2.map((x) => [x[1], x[0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) {
      while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
      lo.push(q);
    }
    for (const q of p.reverse()) {
      while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
      up.push(q);
    }
    return lo.slice(0, -1).concat(up.slice(0, -1)).map((x) => [x[1], x[0]]);
  }
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function getJSON(url, opt = {}, tries = 2) {
    let err;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(url, opt);
        if (r.status === 429 || r.status === 504) {
          err = new Error("HTTP " + r.status);
          await sleep(4e3 * (i + 1));
          continue;
        }
        if (!r.ok) {
          const t = await r.text().catch(() => "");
          throw Object.assign(new Error("HTTP " + r.status + " " + t.slice(0, 160)), { status: r.status });
        }
        return await r.json();
      } catch (e) {
        err = e;
        if (e.status && e.status < 500 && e.status !== 429) break;
        await sleep(1500);
      }
    }
    throw err;
  }
  var opIdx = 0;
  async function overpass(q, onProgress) {
    let last;
    for (let n = 0; n < SOURCES.overpass.length; n++) {
      const url = SOURCES.overpass[(opIdx + n) % SOURCES.overpass.length];
      try {
        const r = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
        if (!r.ok) throw new Error("Overpass HTTP " + r.status);
        if (onProgress && r.body) {
          const rd = r.body.getReader(), parts = [];
          let got = 0;
          for (; ; ) {
            const { done, value } = await rd.read();
            if (done) break;
            parts.push(value);
            got += value.length;
            onProgress(got);
          }
          const buf = new Uint8Array(got);
          let o = 0;
          for (const p of parts) {
            buf.set(p, o);
            o += p.length;
          }
          opIdx = (opIdx + n) % SOURCES.overpass.length;
          return JSON.parse(new TextDecoder().decode(buf));
        }
        opIdx = (opIdx + n) % SOURCES.overpass.length;
        return await r.json();
      } catch (e) {
        last = e;
        await sleep(1200);
      }
    }
    throw last || new Error("Overpass \u063A\u064A\u0631 \u0645\u062A\u0627\u062D");
  }
  function poiCat(t) {
    const s = t.shop, a = t.amenity, c = t.craft;
    if (a === "pharmacy" || s === "chemist" || t.healthcare === "pharmacy") return "pharmacy";
    if (s === "bakery" || s === "pastry" || s === "confectionery" || c === "bakery") return "bakery";
    if (s === "laundry" || s === "dry_cleaning" || a === "laundry") return "laundry";
    if (s === "hairdresser" || s === "barber" || c === "hairdresser") return "barber";
    if (/^(supermarket|convenience|grocery|greengrocer|general|butcher|seafood|frozen_food|dairy|department_store|wholesale)$/.test(s || "")) return "grocery";
    if (/^(restaurant|cafe|fast_food|food_court|ice_cream)$/.test(a || "") || s === "coffee") return "food";
    if (s || /^(bank|atm|clinic|post_office|fuel)$/.test(a || "")) return "other";
    return null;
  }
  var nm = (t) => t["name:ar"] || t.name || t["name:en"] || "";
  async function fetchArea(gate, radiusKm, onProgress) {
    const A = `(around:${Math.round(radiusKm * 1e3)},${gate.lat},${gate.lon})(area.m)`;
    const q = `[out:json][timeout:180][maxsize:536870912];
area["ISO3166-2"="OM-MA"]->.m;
(
 nwr["amenity"="place_of_worship"]["religion"="muslim"]${A};
 nwr["shop"]${A};
 nwr["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream|pharmacy|laundry|bank|atm|clinic)$"]${A};
 nwr["craft"~"^(bakery|hairdresser)$"]${A};
 nwr["leisure"~"^(park|playground|garden)$"]${A};
 way["highway"~"^(residential|living_street)$"]${A};
 node["place"~"^(suburb|neighbourhood|quarter|village|town|hamlet)$"]${A};
 node["highway"="traffic_signals"]${A};
 way["junction"="roundabout"]${A};
);
out center tags qt;`;
    const j = await overpass(q, onProgress);
    const D = { mosques: [], pois: [], parks: [], res: [], places: [], signals: [], rabouts: [], fetchedAt: (/* @__PURE__ */ new Date()).toISOString(), osmBase: j.osm3s?.timestamp_osm_base || null, gate, radiusKm };
    for (const e of j.elements) {
      const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, t = e.tags || {};
      if (lat == null) continue;
      const o = { id: e.type[0] + e.id, lat, lon };
      if (t.amenity === "place_of_worship") D.mosques.push({ ...o, name: nm(t) || "\u0645\u0633\u062C\u062F \u0628\u0644\u0627 \u0627\u0633\u0645 \u0641\u064A \u0627\u0644\u062E\u0631\u064A\u0637\u0629" });
      else if (t.highway === "traffic_signals") D.signals.push(o);
      else if (t.junction === "roundabout") D.rabouts.push(o);
      else if (/^(residential|living_street)$/.test(t.highway || "")) D.res.push({ ...o, name: nm(t) });
      else if (t.place) D.places.push({ ...o, name: nm(t), kind: t.place });
      else if (t.leisure) D.parks.push({ ...o, name: nm(t), kind: t.leisure });
      else {
        const c = poiCat(t);
        if (c) D.pois.push({ ...o, cat: c, name: nm(t) });
      }
    }
    return D;
  }
  async function locateWorkplace(near) {
    const q = `[out:json][timeout:40];
nwr["name"~"Petroleum Development Oman|\u062A\u0646\u0645\u064A\u0629 \u0646\u0641\u0637 \u0639\u0645\u0627\u0646|\u062A\u0646\u0645\u064A\u0629 \u0646\u0641\u0637 \u0639\u064F\u0645\u0627\u0646|^PDO",i](around:8000,${near.lat},${near.lon});
out center tags 30;`;
    const j = await overpass(q);
    return j.elements.map((e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, name: nm(e.tags || {}), kind: Object.entries(e.tags || {}).filter(([k]) => /^(office|building|amenity|landuse|barrier|entrance|man_made)$/.test(k)).map((x) => x.join("=")).join(" ") || e.type, id: e.type[0] + e.id })).filter((x) => x.lat);
  }
  function indexArea(D) {
    const I = {};
    for (const k of ["mosques", "pois", "parks", "res", "places", "signals", "rabouts"]) {
      const g = new Grid();
      for (const o of D[k]) g.add(o);
      I[k] = g;
    }
    return I;
  }
  function placeName(I, lat, lon) {
    const c = I.places.near(lat, lon, 4e3).filter(([o]) => o.name).sort((a, b) => a[1] - b[1]);
    const pref = c.find(([o]) => /suburb|neighbourhood|quarter/.test(o.kind) && o.name) || c[0];
    return pref ? pref[0].name : "";
  }
  function preCandidates(D, I) {
    const out = [];
    for (const m of D.mosques) {
      const res = I.res.near(m.lat, m.lon, 250).length;
      const pois = I.pois.near(m.lat, m.lon, 450);
      const cats = new Set(pois.map(([p]) => p.cat));
      out.push({
        id: "m" + m.id.slice(1) + m.id[0],
        kind: "pocket",
        mosque: m,
        lat: m.lat,
        lon: m.lon,
        pre: { res, svc: pois.length, cats: cats.size, crow: dist(m.lat, m.lon, D.gate.lat, D.gate.lon) },
        nonRes: res < 3
      });
    }
    return out;
  }
  async function osrmTable(points, gate, dir = "to") {
    const out = new Array(points.length).fill(null), B = 80;
    for (let s = 0; s < points.length; s += B) {
      const chunk = points.slice(s, s + B);
      const coords = chunk.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).concat(`${gate.lon.toFixed(6)},${gate.lat.toFixed(6)}`).join(";");
      const idx = chunk.map((_, i) => i).join(";"), g = chunk.length;
      const qs = dir === "to" ? `sources=${idx}&destinations=${g}` : `sources=${g}&destinations=${idx}`;
      const j = await getJSON(`${SOURCES.osrm}/table/v1/driving/${coords}?${qs}&annotations=duration,distance`);
      chunk.forEach((_, i) => {
        const t = dir === "to" ? j.durations[i][0] : j.durations[0][i];
        const d = dir === "to" ? j.distances?.[i]?.[0] : j.distances?.[0]?.[i];
        out[s + i] = t == null ? null : { t, d };
      });
      await sleep(350);
    }
    return out;
  }
  async function osrmRoute(a, b) {
    const j = await getJSON(`${SOURCES.osrm}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&alternatives=3&steps=false`);
    return (j.routes || []).map((r) => ({ t: r.duration, d: r.distance, line: r.geometry.coordinates.map((c) => [c[1], c[0]]) }));
  }
  function nextWorkday(now = /* @__PURE__ */ new Date()) {
    const m = new Date(now.getTime() + 4 * 36e5);
    for (let i = 1; i <= 7; i++) {
      const d = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), m.getUTCDate() + i));
      if (d.getUTCDay() <= 4) return d.toISOString().slice(0, 10);
    }
  }
  function ttBase(tt) {
    if (tt.mode === "proxy") return { base: tt.proxy.replace(/\/$/, "") + "/tomtom", k: "" };
    return { base: "https://api.tomtom.com", k: "&key=" + encodeURIComponent(tt.key) };
  }
  function ttReady(tt) {
    return tt && (tt.mode === "proxy" && tt.proxy || tt.mode === "key" && tt.key);
  }
  function ttTileUrl(tt) {
    if (!ttReady(tt)) return null;
    const { base, k } = ttBase(tt);
    return `${base}/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=256${k}`;
  }
  async function ttRoute(tt, a, b, when, extra = "") {
    const { base, k } = ttBase(tt);
    const url = `${base}/routing/1/calculateRoute/${a.lat},${a.lon}:${b.lat},${b.lon}/json?traffic=true&travelMode=car&routeType=fastest&computeTravelTimeFor=all&${when}${extra}${k}`;
    return getJSON(url, {}, 2);
  }
  var pts = (r) => r.legs.flatMap((l) => l.points.map((p) => [p.latitude, p.longitude]));
  async function tomtomCommute(tt, home, gate, f) {
    const day = nextWorkday(), tz = "%2B04:00";
    const at = (hm) => `${day}T${hm}:00${tz}`;
    const add = (hm, min) => {
      const [h, m] = hm.split(":").map(Number), x = h * 60 + m + min;
      return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0");
    };
    let arr;
    try {
      arr = await ttRoute(tt, home, gate, "arriveAt=" + at(f.arriveBy), "&maxAlternatives=2");
    } catch {
      arr = await ttRoute(tt, home, gate, "arriveAt=" + at(f.arriveBy));
    }
    const mA = await ttRoute(tt, home, gate, "departAt=" + at(f.amStart), "&routeRepresentation=summaryOnly");
    const mB = await ttRoute(tt, home, gate, "departAt=" + at(add(f.amStart, 30)), "&routeRepresentation=summaryOnly");
    const eA = await ttRoute(tt, gate, home, "departAt=" + at(f.pmStart), "&maxAlternatives=2");
    const eB = await ttRoute(tt, gate, home, "departAt=" + at(add(f.pmStart, 30)), "&routeRepresentation=summaryOnly");
    const S = (x) => x.routes[0].summary;
    const am = [S(arr), S(mA), S(mB)], pm = [S(eA), S(eB)];
    const tv = (s) => s.travelTimeInSeconds, nt = (s) => s.noTrafficTravelTimeInSeconds ?? null;
    const best = (r) => r.routes.map((x) => ({ t: x.summary.travelTimeInSeconds, d: x.summary.lengthInMeters, line: pts(x) }));
    const amT = am.map(tv), pmT = pm.map(tv);
    const ntAM = nt(am[0]), ntPM = nt(pm[0]);
    return {
      day,
      src: "TomTom",
      kind: "predictive",
      amTypical: tv(am[0]),
      amWorst: Math.max(...amT),
      amFree: ntAM,
      pmTypical: tv(pm[0]),
      pmWorst: Math.max(...pmT),
      pmFree: ntPM,
      depart: arr.routes[0].summary.departureTime,
      arrive: arr.routes[0].summary.arrivalTime,
      ratio: Math.max(ntAM ? Math.max(...amT) / ntAM : 1, ntPM ? Math.max(...pmT) / ntPM : 1),
      spread: Math.max((Math.max(...amT) - Math.min(...amT)) / Math.min(...amT), (Math.max(...pmT) - Math.min(...pmT)) / Math.min(...pmT)),
      amRoutes: best(arr),
      pmRoutes: best(eA)
    };
  }
  var NOWALK = /^(motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|bus_guideway|abandoned|platform|corridor)$/;
  var BAR = /^(motorway|trunk)$/;
  var PRIM = /^(primary)$/;
  var LOCAL = /^(residential|living_street|unclassified|service)$/;
  var COLLECT = /^(tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|trunk_link|motorway_link)$/;
  async function fetchGraph(lat, lon, r = 900) {
    const j = await overpass(`[out:json][timeout:60];way["highway"](around:${r},${lat},${lon});out body qt;>;out qt;`);
    const N = /* @__PURE__ */ new Map(), W = [];
    for (const e of j.elements) if (e.type === "node") N.set(e.id, { lat: e.lat, lon: e.lon, t: e.tags || {}, adj: [], bar: false, prim: false, local: false, coll: false, res: false, wn: [] });
    for (const e of j.elements) if (e.type === "way") W.push(e);
    for (const w of W) {
      const h = w.tags?.highway || "", t = w.tags || {};
      const walk2 = !NOWALK.test(h) && t.foot !== "no" && t.access !== "no";
      const isPrim = PRIM.test(h);
      for (let i = 0; i < w.nodes.length; i++) {
        const n = N.get(w.nodes[i]);
        if (!n) continue;
        if (BAR.test(h)) n.bar = true;
        if (isPrim) n.prim = true;
        if (LOCAL.test(h)) n.local = true;
        if (COLLECT.test(h)) n.coll = true;
        if (/^(residential|living_street)$/.test(h)) {
          n.res = true;
          if (t.name || t["name:ar"]) n.wn.push(nm(t));
        }
        if (walk2 && i > 0) {
          const a = N.get(w.nodes[i - 1]);
          if (!a) continue;
          const d = dist(a.lat, a.lon, n.lat, n.lon);
          a.adj.push([w.nodes[i], d, isPrim]);
          n.adj.push([w.nodes[i - 1], d, isPrim]);
        }
      }
    }
    return { N, center: { lat, lon }, r, at: (/* @__PURE__ */ new Date()).toISOString(), osmBase: j.osm3s?.timestamp_osm_base || null };
  }
  function snap(G, lat, lon, max = 120) {
    let best = null, bd = max;
    for (const [id, n] of G.N) {
      if (!n.adj.length || n.bar) continue;
      const d = dist(lat, lon, n.lat, n.lon);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best == null ? null : { id: best, d: bd };
  }
  function walk(G, src, maxCost) {
    const cost = /* @__PURE__ */ new Map([[src, 0]]), len = /* @__PURE__ */ new Map([[src, 0]]), cross = /* @__PURE__ */ new Map([[src, 0]]), viaPrim = /* @__PURE__ */ new Map([[src, false]]);
    const heap = [[0, src]], done = /* @__PURE__ */ new Set();
    const push = (x) => {
      heap.push(x);
      let i = heap.length - 1;
      while (i) {
        const p = i - 1 >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (; ; ) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [c, u] = pop();
      if (done.has(u)) continue;
      done.add(u);
      const nu = G.N.get(u);
      for (const [v, d, ePrim] of nu.adj) {
        const nv = G.N.get(v);
        if (!nv) continue;
        let pen = 0, x = 0;
        if (nv.bar && !(nv.t.highway === "crossing" || nv.t.crossing)) continue;
        if (nv.bar) {
          pen += 40;
          x = 1;
        }
        if (u !== src && nu.prim && !ePrim && !viaPrim.get(u)) {
          pen += nu.t.highway === "crossing" || nu.t.crossing || nu.t.highway === "traffic_signals" ? 25 : 60;
          x = 1;
        }
        const nc = c + d + pen;
        if (nc > maxCost) continue;
        if (nc < (cost.get(v) ?? Infinity)) {
          cost.set(v, nc);
          len.set(v, len.get(u) + d);
          cross.set(v, cross.get(u) + x);
          viaPrim.set(v, ePrim);
          push([nc, v]);
        }
      }
    }
    return { cost, len, cross };
  }
  async function analyzeHome(home, ctx, opts = {}) {
    const { D, I, f, tt, gate } = ctx;
    const G = opts.G || await fetchGraph(home.lat, home.lon, 900);
    const s = snap(G, home.lat, home.lon, 150);
    const A = { lat: home.lat, lon: home.lon, at: (/* @__PURE__ */ new Date()).toISOString(), osmBase: G.osmBase, warn: [] };
    if (!s) {
      A.warn.push("\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0628\u0643\u0629 \u0645\u0634\u064A \u0645\u0639\u0631\u0648\u0641\u0629 \u0642\u0631\u0628 \u0627\u0644\u0645\u0648\u0642\u0639");
      return A;
    }
    const W = walk(G, s.id, 1100);
    const netD = (lat, lon) => {
      const k = snap(G, lat, lon, 90);
      if (!k || !W.len.has(k.id)) return null;
      return { d: W.len.get(k.id) + k.d + s.d, c: W.cost.get(k.id) + k.d + s.d, x: W.cross.get(k.id) };
    };
    let mos = null;
    for (const [m] of I.mosques.near(home.lat, home.lon, 600)) {
      const r = netD(m.lat, m.lon);
      if (!r) continue;
      if (!mos || r.c < mos.c) mos = { ...r, name: m.name, lat: m.lat, lon: m.lon, id: m.id };
    }
    A.mosque = mos ? { name: mos.name, lat: mos.lat, lon: mos.lon, d: Math.round(mos.d), min: Math.max(1, Math.round(mos.d / WALK_SPEED / 60)), cross: mos.x } : null;
    const svc = [];
    for (const [p] of I.pois.near(home.lat, home.lon, 950)) {
      const r = netD(p.lat, p.lon);
      if (!r || r.d > 800) continue;
      svc.push({ cat: p.cat, name: p.name, d: Math.round(r.d), lat: p.lat, lon: p.lon });
    }
    A.svcAll = svc.sort((a, b) => a.d - b.d);
    A.parks = I.parks.near(home.lat, home.lon, 600).length;
    let inter = 0;
    for (const [id, n] of G.N) if (n.adj.length >= 3 && W.len.has(id) && W.len.get(id) <= 400) inter++;
    A.walkInter = inter;
    const ent = [];
    for (const n of G.N.values()) if (n.local && n.coll && dist(home.lat, home.lon, n.lat, n.lon) <= 700) {
      if (!ent.some((e) => dist(e.lat, e.lon, n.lat, n.lon) < 90)) ent.push({ lat: n.lat, lon: n.lon });
    }
    A.entries = ent.length;
    A.entryPts = ent;
    const names = {};
    for (const [id, n] of G.N) if (n.res && W.len.get(id) <= 120) for (const x of n.wn) names[x] = (names[x] || 0) + 1;
    A.street = (Object.entries(names).sort((a, b) => b[1] - a[1])[0] || [])[0] || "";
    A.area = placeName(I, home.lat, home.lon);
    try {
      const [go, back] = [await osrmRoute(home, gate), await osrmRoute(gate, home)];
      A.osrm = { go, back, at: (/* @__PURE__ */ new Date()).toISOString() };
    } catch (e) {
      A.warn.push("\u062A\u0639\u0630\u0651\u0631 \u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u0633\u0627\u0631 \u0639\u0628\u0631 OSRM: " + e.message);
    }
    if (ttReady(tt)) {
      try {
        A.tt = await tomtomCommute(tt, home, gate, f);
      } catch (e) {
        A.warn.push("\u062A\u0639\u0630\u0651\u0631 \u062C\u0644\u0628 \u062A\u0648\u0642\u0639\u0627\u062A TomTom: " + e.message);
      }
    }
    const mainLine = A.tt?.amRoutes?.[0]?.line || A.osrm?.go?.[0]?.line;
    if (mainLine) {
      const box = mainLine.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [90, 180, -90, -180]);
      const inBox = (o) => o.lat >= box[0] - 1e-3 && o.lat <= box[2] + 1e-3 && o.lon >= box[1] - 1e-3 && o.lon <= box[3] + 1e-3;
      A.signals = D.signals.filter(inBox).filter((o) => nearLine([o.lat, o.lon], mainLine, 25)).length;
      A.rabouts = D.rabouts.filter(inBox).filter((o) => nearLine([o.lat, o.lon], mainLine, 45)).length;
    }
    return A;
  }
  async function analyzePocket(c, ctx) {
    const { f } = ctx, m = c.mosque;
    const G = await fetchGraph(m.lat, m.lon, 1e3);
    const s = snap(G, m.lat, m.lon, 150);
    if (!s) return { warn: ["\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0628\u0643\u0629 \u0645\u0634\u064A \u0645\u0639\u0631\u0648\u0641\u0629 \u062D\u0648\u0644 \u0627\u0644\u0645\u0633\u062C\u062F"], at: (/* @__PURE__ */ new Date()).toISOString() };
    const W = walk(G, s.id, 400);
    const resNodes = [];
    for (const [id, n] of G.N) if (n.res && W.len.has(id)) resNodes.push({ id, lat: n.lat, lon: n.lon, d: W.len.get(id) + s.d });
    const inLim = resNodes.filter((x) => x.d <= f.mosqueMax);
    const ring = inLim.length ? inLim : resNodes;
    if (!ring.length) return { warn: ["\u0644\u0627 \u062A\u0648\u062C\u062F \u0634\u0648\u0627\u0631\u0639 \u0633\u0643\u0646\u064A\u0629 \u0636\u0645\u0646 \u0645\u0633\u0627\u0641\u0629 \u0645\u0634\u064A \u0645\u0639\u0642\u0648\u0644\u0629 \u0645\u0646 \u0627\u0644\u0645\u0633\u062C\u062F"], noRes: true, at: (/* @__PURE__ */ new Date()).toISOString() };
    const cy = ring.reduce((a, x) => a + x.lat, 0) / ring.length, cx = ring.reduce((a, x) => a + x.lon, 0) / ring.length;
    const target = ring.filter((x) => x.d >= Math.min(...ring.map((r) => r.d)) + 20);
    const pool = target.length ? target : ring;
    const rep = pool.sort((a, b) => dist(a.lat, a.lon, cy, cx) - dist(b.lat, b.lon, cy, cx))[0];
    let frontage = 0;
    for (const [id, n] of G.N) if (n.res && (W.len.get(id) ?? 1e9) + s.d <= f.mosqueMax) {
      for (const [v, d] of n.adj) if (G.N.get(v)?.res && (W.len.get(v) ?? 1e9) + s.d <= f.mosqueMax) frontage += d / 2;
    }
    const A = await analyzeHome({ lat: rep.lat, lon: rep.lon }, ctx, { G });
    A.pocket = { poly: hull(inLim.map((x) => [x.lat, x.lon])), frontage: Math.round(frontage), homes: inLim.length };
    return A;
  }
  var svcIn = (A, f) => (A.svcAll || []).filter((x) => x.d <= f.svcR);
  var clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  function components(c, f) {
    const A = c.A, out = { mosque: null, commute: null, traffic: null, svc: null, vib: null }, val = {};
    if (A) {
      if (A.mosque) {
        val.walk = A.mosque.d;
        out.mosque = A.mosque.d <= f.mosqueMax ? clamp(100 - 40 * A.mosque.d / Math.max(f.mosqueMax, 1) - (A.mosque.cross ? 15 : 0)) : 0;
      } else if (A.mosque === null) out.mosque = 0;
      const am = A.tt?.amTypical ?? A.osrm?.go?.[0]?.t, pm = A.tt?.pmTypical ?? A.osrm?.back?.[0]?.t;
      const alts = A.tt ? (A.tt.amRoutes || []).filter((r) => r.t <= A.tt.amRoutes[0].t * 1.25).length - 1 : (A.osrm?.go || []).filter((r) => r.t <= A.osrm.go[0].t * 1.25).length - 1;
      val.am = am;
      val.pm = pm;
      val.alts = Math.max(0, alts);
      if (am != null) {
        const sc = (t, max) => clamp(100 * (1 - (t / 60 - 6) / (max * 1.35 - 6)));
        out.commute = 0.45 * sc(am, f.maxAM) + 0.35 * sc(pm ?? am, f.maxPM) + 0.2 * [35, 75, 100][Math.min(2, val.alts)];
        if (A.entries != null) out.commute = clamp(out.commute + (A.entries >= 3 ? 4 : A.entries <= 1 ? -6 : 0));
      }
      if (A.tt) {
        val.ratio = A.tt.ratio;
        val.spread = A.tt.spread;
        out.traffic = clamp(100 - (A.tt.ratio - 1) * 160 - A.tt.spread * 100 - (A.signals || 0) * 0.8);
      }
      if (A.svcAll) {
        const it = svcIn(A, f);
        val.svc = it.length;
        val.cats = new Set(it.map((x) => x.cat).filter((k) => k !== "other")).size;
        out.svc = clamp(55 * Math.min(1, val.svc / Math.max(f.minSvc * 2, 6)) + 45 * val.cats / 6);
      }
      if (A.svcAll && A.walkInter != null) {
        out.vib = clamp(35 * Math.min(1, svcIn(A, { svcR: 500 }).length / 25) + 20 * Math.min(1, A.walkInter / 25) + 20 * Math.min(1, (A.parks || 0) / 2) + 25 * Math.min(1, (A.entries || 0) / 4));
      }
    } else if (c.pre) {
      const am = c.free?.t;
      val.am = am;
      if (am != null) out.commute = clamp(100 * (1 - (am / 60 - 6) / (f.maxAM * 1.35 - 6)));
      out.svc = clamp(55 * Math.min(1, c.pre.svc / Math.max(f.minSvc * 2, 6)) + 45 * Math.min(6, c.pre.cats) / 6);
    }
    return { s: out, v: val };
  }
  function score(c, f) {
    const { s, v } = components(c, f);
    const w = { mosque: f.wM, commute: f.wC, traffic: f.wT, svc: f.wS, vib: f.wV };
    let tw = 0, acc = 0, have = 0;
    for (const k in w) if (s[k] != null) {
      acc += s[k] * w[k];
      tw += w[k];
      have += w[k];
    }
    const total = tw ? Math.round(acc / tw) : null;
    const all = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    const fails = [], n = (x) => Number(x).toLocaleString("ar-OM");
    if (c.A) {
      if (!c.A.mosque) fails.push("\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u062C\u062F \u0636\u0645\u0646 \u0645\u0633\u0627\u0641\u0629 \u0645\u0634\u064A \u0645\u0639\u0631\u0648\u0641\u0629");
      else if (c.A.mosque.d > f.mosqueMax) fails.push(`\u0627\u0644\u0645\u0633\u062C\u062F \u0639\u0644\u0649 \u0628\u0639\u062F ${n(c.A.mosque.d)} \u0645 (> ${n(f.mosqueMax)} \u0645)`);
      if (v.am != null && v.am / 60 > f.maxAM) fails.push(`\u0627\u0644\u0630\u0647\u0627\u0628 ${n(Math.round(v.am / 60))} \u062F (> ${n(f.maxAM)})`);
      if (v.pm != null && v.pm / 60 > f.maxPM) fails.push(`\u0627\u0644\u0639\u0648\u062F\u0629 ${n(Math.round(v.pm / 60))} \u062F (> ${n(f.maxPM)})`);
      if (v.ratio != null && v.ratio > f.maxRatio) fails.push(`\u0645\u0624\u0634\u0631 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \xD7${v.ratio.toFixed(2)} (> \xD7${f.maxRatio})`);
      if (v.svc != null && v.svc < f.minSvc) fails.push(`${n(v.svc)} \u062E\u062F\u0645\u0627\u062A \u0641\u0642\u0637 \u0636\u0645\u0646 ${n(f.svcR)} \u0645`);
    }
    const conf = !c.A ? "\u0645\u0646\u062E\u0641\u0636\u0629" : c.A.tt ? "\u0639\u0627\u0644\u064A\u0629" : "\u0645\u062A\u0648\u0633\u0637\u0629";
    const state = !c.A ? "pending" : fails.length ? "fail" : "ok";
    return { total, s, v, fails, conf, state, coverage: have / all };
  }
  function grade(sc) {
    if (!sc || sc.state === "pending" || sc.total == null) return { k: "na", t: "\u0628\u064A\u0627\u0646\u0627\u062A \u063A\u064A\u0631 \u0643\u0627\u0641\u064A\u0629", c: "#9aa0a6" };
    if (sc.state === "fail" && sc.fails.some((x) => x.includes("\u0645\u0633\u062C\u062F") || x.includes("\u0627\u0644\u0645\u0633\u062C\u062F"))) return { k: "bad", t: "\u063A\u064A\u0631 \u0645\u0646\u0627\u0633\u0628", c: "#d93b30" };
    const t = sc.total - (sc.state === "fail" ? 20 : 0);
    if (t >= 82) return { k: "ex", t: "\u0645\u0645\u062A\u0627\u0632", c: "#0b6b3a" };
    if (t >= 70) return { k: "vg", t: "\u062C\u064A\u062F \u062C\u062F\u064B\u0627", c: "#2fa84f" };
    if (t >= 56) return { k: "av", t: "\u0645\u062A\u0648\u0633\u0637", c: "#e8c42a" };
    if (t >= 42) return { k: "wk", t: "\u0636\u0639\u064A\u0641", c: "#ee8a2c" };
    return { k: "bad", t: "\u063A\u064A\u0631 \u0645\u0646\u0627\u0633\u0628", c: "#d93b30" };
  }
  function parseGmaps(s) {
    s = decodeURIComponent((s || "").trim());
    const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|destination|ll|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^(-?\d+\.\d+)\s*[, ]\s*(-?\d+\.\d+)$/];
    for (const p of pats) {
      const m = s.match(p);
      if (m) {
        const lat = +m[1], lon = +m[2];
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
      }
    }
    if (/goo\.gl|maps\.app/.test(s)) return { short: true };
    return null;
  }

  // js/app.js
  {
    let applyTheme = function() {
      if (S.theme === "auto") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = S.theme;
      setBase();
    }, setBase = function() {
      if (base) map.removeLayer(base);
      base = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "basemap", attribution: '\xA9 <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
      base.bringToBack();
    }, renderLayBox = function() {
      $("#layBox").innerHTML = Object.entries(LAY).map(([k, [t]]) => `<label><input type="checkbox" data-l="${k}" ${layOn[k] ? "checked" : ""}>${t}</label>`).join("") + `<div class="legend">${[["#0b6b3a", "\u0645\u0645\u062A\u0627\u0632"], ["#2fa84f", "\u062C\u064A\u062F \u062C\u062F\u064B\u0627"], ["#e8c42a", "\u0645\u062A\u0648\u0633\u0637"], ["#ee8a2c", "\u0636\u0639\u064A\u0641"], ["#d93b30", "\u063A\u064A\u0631 \u0645\u0646\u0627\u0633\u0628"], ["#9aa0a6", "\u0628\u064A\u0627\u0646\u0627\u062A \u063A\u064A\u0631 \u0643\u0627\u0641\u064A\u0629"]].map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}</div>`;
    }, syncLayers = function() {
      for (const k in lay) {
        if (layOn[k] && !map.hasLayer(lay[k])) lay[k].addTo(map);
        if (!layOn[k] && map.hasLayer(lay[k])) map.removeLayer(lay[k]);
      }
      if (layOn.traffic) drawTraffic();
      if (layOn.roads) drawRoads();
      if (layOn.mosques) drawMosques();
      if (layOn.shops) drawShops();
      if (st.sel) drawSel(st.sel);
    }, status = function(t, p) {
      const s = $("#status");
      clearTimeout(stT);
      if (t) {
        s.textContent = t;
        s.classList.add("on");
      } else s.classList.remove("on");
      $("#prog i").style.width = p == null ? "0" : Math.round(p * 100) + "%";
      if (t && p == null) stT = setTimeout(() => s.classList.remove("on"), 6e3);
    }, drawGate = function() {
      lay.work.clearLayers();
      gateM = L.marker([S.gate.lat, S.gate.lon], { icon: pinIcon("PDO", "#0b6b3a"), draggable: true, title: "\u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062F\u062E\u0648\u0644 \u0625\u0644\u0649 \u0645\u0642\u0631 PDO" }).addTo(lay.work).bindPopup(`<b>\u0645\u0642\u0631 PDO \u2014 \u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062F\u062E\u0648\u0644</b><br>${esc(S.gate.src)}<br><span class="num">${S.gate.lat.toFixed(5)}, ${S.gate.lon.toFixed(5)}</span><br>\u0627\u0633\u062D\u0628 \u0627\u0644\u0639\u0644\u0627\u0645\u0629 \u0644\u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u0628\u0648\u0627\u0628\u0629.`);
      gateM.on("dragend", () => {
        const p = gateM.getLatLng();
        setGate(p.lat, p.lng, "\u0645\u0639\u062F\u0651\u0644 \u064A\u062F\u0648\u064A\u064B\u0627 \u0639\u0644\u0649 \u0627\u0644\u062E\u0631\u064A\u0637\u0629");
      });
    }, setGate = function(lat, lon, src) {
      S.gate = { lat, lon, src, ok: true };
      save();
      drawGate();
      status("\u062A\u0645 \u062A\u062D\u062F\u064A\u062B \u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u0639\u0645\u0644 \u2014 \u0633\u062A\u064F\u0639\u0627\u062F \u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0642\u064A\u0627\u062F\u0629");
      for (const c of st.cands) {
        c.free = null;
        c.A = null;
      }
      idb.set("an", {});
      idb.set("free", null);
      run(true);
    }, buildCands = function() {
      const pre = preCandidates(st.D, st.I).filter((c) => !c.nonRes);
      const R2 = S.radiusKm * 1e3;
      for (const c of pre) c.pr = 0.6 * (1 - Math.min(1, c.pre.crow / R2)) + 0.25 * Math.min(1, c.pre.svc / 20) + 0.15 * Math.min(1, c.pre.cats / 6);
      pre.sort((a, b) => b.pr - a.pr);
      const custom = Object.values(anStore).filter((x) => x.kind === "point");
      st.cands = pre.concat(custom.map((x) => ({ id: x.id, kind: "point", lat: x.lat, lon: x.lon, label: x.label, A: x.A })));
      st.by = new Map(st.cands.map((c) => [c.id, c]));
      for (const c of pre) if (anStore[c.id]) c.A = anStore[c.id].A;
    }, rescore = function() {
      for (const c of st.cands) {
        c.sc = score(c, S.f);
        c.g = grade(c.sc);
      }
    }, fitView = function() {
      const r = ranked().slice(0, 10);
      if (r.length) map.fitBounds(L.latLngBounds(r.map((c) => [c.lat, c.lon]).concat([[S.gate.lat, S.gate.lon]])).pad(0.15), { paddingBottomRight: [0, innerWidth < 900 ? innerHeight * 0.46 : 0] });
    }, drawHeat = function() {
      lay.heat.clearLayers();
      const cell = 45e-4, cells = /* @__PURE__ */ new Map();
      for (const c of st.cands) {
        if (c.kind !== "pocket" && !c.A) continue;
        const k = Math.floor(c.lat / cell) + ":" + Math.floor(c.lon / cell), x = cells.get(k);
        const v = c.A ? c.sc.state === "ok" ? c.sc.total : -1 : -2;
        if (!x || v > x.v) cells.set(k, { v, c });
      }
      for (const [k, { c }] of cells) {
        const [i, j] = k.split(":").map(Number);
        if (!c.A) {
          L.rectangle([[i * cell, j * cell], [(i + 1) * cell, (j + 1) * cell]], { renderer: cv, stroke: false, fillColor: c.g.c, fillOpacity: 0.12, interactive: false }).addTo(lay.heat);
          continue;
        }
        L.circleMarker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { renderer: cv, radius: haloPx(), color: c.g.c, weight: 2, opacity: 0.9, fillColor: c.g.c, fillOpacity: c.sc.state === "ok" ? 0.45 : 0.25 }).on("click", () => select(c)).addTo(lay.heat);
      }
    }, drawCands = function() {
      lay.cands.clearLayers();
      lay.walk.clearLayers();
      const top = ranked().slice(0, 10);
      for (const c of st.cands) {
        if (!c.A) {
          if (c.kind === "pocket" && c.free) L.circleMarker([c.lat, c.lon], { renderer: cv, radius: 3, color: "#9aa0a6", weight: 1, fillOpacity: 0.6 }).on("click", () => select(c)).addTo(lay.cands);
          continue;
        }
        const r = top.indexOf(c);
        if (c.A.pocket?.poly?.length > 2) L.polygon(c.A.pocket.poly, { renderer: cv, color: c.g.c, weight: 2.5, fillOpacity: 0.45 }).on("click", () => select(c)).addTo(lay.walk);
        if (r >= 0) L.marker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { icon: L.divIcon({ className: "", html: `<div class="rank" style="background:${c.g.c}">${ar(r + 1)}</div>`, iconSize: [30, 30] }), zIndexOffset: 500 - r }).on("click", () => select(c)).addTo(lay.cands);
        else L.circleMarker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { renderer: cv, radius: 9, color: "#fff", weight: 2.5, fillColor: c.g.c, fillOpacity: 1 }).on("click", () => select(c)).addTo(lay.cands);
      }
    }, drawMosques = function() {
      if (mosDone || !st.D) return;
      mosDone = true;
      for (const m of st.D.mosques) L.circleMarker([m.lat, m.lon], { renderer: cv, radius: 4, color: "#0b6b3a", weight: 1, fillColor: "#fff", fillOpacity: 1 }).bindTooltip(esc(m.name)).addTo(lay.mosques);
    }, drawShops = function() {
      if (shopDone || !st.D) return;
      shopDone = true;
      for (const p of st.D.pois) L.circleMarker([p.lat, p.lon], { renderer: cv, radius: 2.5, stroke: false, fillColor: CATC[p.cat], fillOpacity: 0.85 }).bindTooltip(esc(`${CATS[p.cat]}${p.name ? " \xB7 " + p.name : ""}`)).addTo(lay.shops);
    }, drawTraffic = function() {
      const u = ttTileUrl(S.tt);
      if (!u) {
        if (layOn.traffic) status("\u0637\u0628\u0642\u0629 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u062A\u062D\u062A\u0627\u062C \u0625\u0639\u062F\u0627\u062F TomTom (\u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A)");
        return;
      }
      if (trafDone === u) return;
      trafDone = u;
      lay.traffic.clearLayers();
      L.tileLayer(u, { maxZoom: 18, opacity: 0.8, attribution: "\u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \xA9 TomTom" }).addTo(lay.traffic);
    }, drawSel = function(c) {
      selG.clearLayers();
      if (!c?.A) return;
      const A = c.A, h = [A.lat, A.lon];
      const routes = A.tt?.amRoutes || A.osrm?.go || [];
      routes.slice(1).forEach((r) => layOn.alts && L.polyline(r.line, { color: "#7a8a85", weight: 4, dashArray: "6 8", opacity: 0.9 }).bindTooltip(`\u0645\u0633\u0627\u0631 \u0628\u062F\u064A\u0644 \xB7 ${mins(r.t)}`).addTo(selG));
      if (routes[0]) L.polyline(routes[0].line, { color: "#0b6b3a", weight: 6, opacity: 0.9 }).bindTooltip(`\u0627\u0644\u0645\u0633\u0627\u0631 \u0627\u0644\u0631\u0626\u064A\u0633\u064A \xB7 ${mins(routes[0].t)}`).addTo(selG);
      if (A.pocket?.poly?.length > 2) L.polygon(A.pocket.poly, { color: "#0b6b3a", weight: 3, fillOpacity: 0.12 }).addTo(selG);
      for (const s of svcIn(A, S.f)) L.circleMarker([s.lat, s.lon], { radius: 4, stroke: false, fillColor: CATC[s.cat], fillOpacity: 1 }).bindTooltip(esc(`${CATS[s.cat]}${s.name ? " \xB7 " + s.name : ""} \xB7 ${s.d} \u0645`)).addTo(selG);
      for (const e of A.entryPts || []) L.circleMarker([e.lat, e.lon], { radius: 5, color: "#14201c", weight: 2, fillColor: "#c99a2e", fillOpacity: 1 }).bindTooltip("\u0645\u062F\u062E\u0644/\u0645\u062E\u0631\u062C \u0625\u0644\u0649 \u0637\u0631\u064A\u0642 \u062A\u062C\u0645\u064A\u0639\u064A").addTo(selG);
      if (A.mosque) {
        L.polyline([h, [A.mosque.lat, A.mosque.lon]], { color: "#0b6b3a", weight: 2, dashArray: "2 5" }).addTo(selG);
        L.marker([A.mosque.lat, A.mosque.lon], { icon: pinIcon("\u0645", "#0b6b3a") }).bindTooltip(esc(A.mosque.name)).addTo(selG);
      }
      L.marker(h, { icon: pinIcon("\u2302", c.g.c), zIndexOffset: 1e3 }).addTo(selG);
    }, median = function(a) {
      const s = a.filter((x) => x != null).sort((x, y) => x - y);
      return s.length ? s[Math.floor(s.length / 2)] : null;
    }, prosCons = function(c) {
      const A = c.A, v = c.sc.v, p = [], n = [];
      if (!A) return { p, n };
      if (A.mosque) (A.mosque.d <= S.f.mosqueMax ? p : n).push(`\u0645\u0633\u062C\u062F \xAB${A.mosque.name}\xBB \u0639\u0644\u0649 \u0628\u0639\u062F ${ar(A.mosque.d)} \u0645 \u0645\u0634\u064A\u064B\u0627 (${ar(A.mosque.min)} \u062F)`);
      if (A.mosque?.cross) n.push("\u0627\u0644\u0637\u0631\u064A\u0642 \u0625\u0644\u0649 \u0627\u0644\u0645\u0633\u062C\u062F \u064A\u0639\u0628\u0631 \u0637\u0631\u064A\u0642\u064B\u0627 \u0631\u0626\u064A\u0633\u064A\u064B\u0627");
      if (v.am != null) (v.am / 60 <= S.f.maxAM * 0.7 ? p : v.am / 60 > S.f.maxAM ? n : []).push(`\u0627\u0644\u0630\u0647\u0627\u0628 \u0644\u0644\u0639\u0645\u0644 ${mins(v.am)}`);
      if (A.tt) {
        if (A.tt.ratio <= 1.2) p.push(`\u0627\u0632\u062F\u062D\u0627\u0645 \u062E\u0641\u064A\u0641 \u0648\u0642\u062A \u0627\u0644\u0630\u0631\u0648\u0629 (\xD7${A.tt.ratio.toFixed(2)})`);
        else if (A.tt.ratio >= 1.45) n.push(`\u0627\u0632\u062F\u062D\u0627\u0645 \u0645\u0644\u062D\u0648\u0638 \u0648\u0642\u062A \u0627\u0644\u0630\u0631\u0648\u0629 (\xD7${A.tt.ratio.toFixed(2)} \u0645\u0646 \u0627\u0644\u0632\u0645\u0646 \u0627\u0644\u062D\u0631)`);
        if (A.tt.spread > 0.2) n.push("\u0632\u0645\u0646 \u0627\u0644\u0631\u062D\u0644\u0629 \u064A\u062A\u063A\u064A\u0631 \u0643\u062B\u064A\u0631\u064B\u0627 \u062D\u0633\u0628 \u0648\u0642\u062A \u0627\u0644\u062E\u0631\u0648\u062C");
      }
      if (v.alts >= 2) p.push(`${ar(v.alts)} \u0645\u0633\u0627\u0631\u0627\u062A \u0628\u062F\u064A\u0644\u0629 \u0639\u0645\u0644\u064A\u0629 \u0644\u0644\u0639\u0645\u0644`);
      else if (v.alts === 0) n.push("\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u0627\u0631 \u0628\u062F\u064A\u0644 \u0642\u0631\u064A\u0628 \u0641\u064A \u0627\u0644\u0632\u0645\u0646");
      if (v.svc != null) (v.svc >= Math.max(10, S.f.minSvc * 2) ? p : v.svc < S.f.minSvc ? n : []).push(`${ar(v.svc)} \u062E\u062F\u0645\u0629 \u062A\u062C\u0627\u0631\u064A\u0629 \u0636\u0645\u0646 ${ar(S.f.svcR)} \u0645 \u0645\u0634\u064A\u064B\u0627`);
      if (A.entries >= 3) p.push(`${ar(A.entries)} \u0645\u062F\u0627\u062E\u0644/\u0645\u062E\u0627\u0631\u062C \u0644\u0644\u062D\u064A`);
      else if (A.entries != null && A.entries <= 1) n.push("\u0645\u062F\u062E\u0644 \u0648\u0627\u062D\u062F \u0641\u0642\u0637 \u0623\u0648 \u0623\u0642\u0644 \u0644\u0644\u062D\u064A");
      if (A.parks) p.push(`${ar(A.parks)} \u062D\u062F\u064A\u0642\u0629/\u0645\u0644\u0639\u0628 \u0636\u0645\u0646 \u0666\u0660\u0660 \u0645`);
      if (A.signals >= 6) n.push(`${ar(A.signals)} \u0625\u0634\u0627\u0631\u0627\u062A \u0636\u0648\u0626\u064A\u0629 \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u0627\u0631`);
      return { p, n };
    }, why = function(c, pool) {
      const K = { mosque: "\u0642\u0631\u0628 \u0627\u0644\u0645\u0633\u062C\u062F", commute: "\u0633\u0647\u0648\u0644\u0629 \u0627\u0644\u0648\u0635\u0648\u0644 \u0644\u0644\u0639\u0645\u0644", traffic: "\u0627\u0646\u062E\u0641\u0627\u0636 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645", svc: "\u0648\u0641\u0631\u0629 \u0627\u0644\u062E\u062F\u0645\u0627\u062A", vib: "\u062D\u064A\u0648\u064A\u0629 \u0627\u0644\u062D\u064A" };
      const md = {};
      for (const k in K) md[k] = median(pool.map((x) => x.sc.s[k]));
      const d = Object.keys(K).filter((k) => c.sc.s[k] != null && md[k] != null).map((k) => [k, c.sc.s[k] - md[k]]).sort((a, b) => b[1] - a[1]);
      const good = d.filter((x) => x[1] > 3).slice(0, 2).map((x) => K[x[0]]);
      return good.length ? `\u064A\u062A\u0641\u0648\u0651\u0642 \u0641\u064A ${good.join(" \u0648")} \u0645\u0642\u0627\u0631\u0646\u0629\u064B \u0628\u0648\u0633\u064A\u0637 \u0627\u0644\u0645\u0648\u0627\u0642\u0639 \u0627\u0644\u0645\u0624\u0647\u0644\u0629` : "\u0645\u062A\u0648\u0627\u0632\u0646 \u0641\u064A \u062C\u0645\u064A\u0639 \u0627\u0644\u0645\u0639\u0627\u064A\u064A\u0631 \u062F\u0648\u0646 \u062A\u0641\u0648\u0651\u0642 \u0648\u0627\u0636\u062D";
    }, setTab = function(t) {
      if (pState() === 0) setP(1);
      st.tab = t;
      st.sel = null;
      selG.clearLayers();
      for (const b of $("#tabs").children) b.setAttribute("aria-selected", b.dataset.t === t);
      render();
    }, render = function() {
      $("#cmpN").textContent = ar(cmp.length);
      if (!st.D) return;
      drawHeat();
      drawCands();
      if (st.sel) return renderCard(st.sel);
      ({ sum: renderSum, list: renderList, flt: renderFlt, fav: renderFav, src: renderSrc })[st.tab]();
    }, bindItems = function() {
      for (const el of document.querySelectorAll(".it[data-id],a[data-id],.hero[data-id]")) {
        el.onclick = () => select(st.by.get(el.dataset.id));
        el.onkeydown = (e) => {
          if (e.key === "Enter") el.click();
        };
      }
    }, renderSum = function() {
      const Q = ranked(), done = st.cands.filter((c) => c.kind === "pocket" && c.A).length;
      if (!Q.length) {
        $("#body").innerHTML = `<h2>\u062C\u0627\u0631\u064D \u0627\u0644\u0628\u062D\u062B \u0639\u0646 \u0623\u0641\u0636\u0644 \u0627\u0644\u062C\u064A\u0648\u0628 \u0627\u0644\u0633\u0643\u0646\u064A\u0629</h2><p class="mut">\u062A\u0645 \u062A\u062D\u0644\u064A\u0644 ${ar(done)} \u0645\u0646 ${ar(S.deepN)} \u0645\u0648\u0642\u0639\u064B\u0627 \u0628\u0639\u0645\u0642. \u062A\u0638\u0647\u0631 \u0627\u0644\u0646\u062A\u0627\u0626\u062C \u0647\u0646\u0627 \u062A\u0628\u0627\u0639\u064B\u0627.</p>${ttNote()}`;
        return;
      }
      const best = Q[0], link = (c) => `<a data-id="${esc(c.id)}">${esc(label(c))}</a>`;
      const ms = [...Q].sort((a, b) => b.sc.s.mosque + b.sc.s.svc - (a.sc.s.mosque + a.sc.s.svc))[0];
      const fast = [...Q].filter((c) => dayHrs(c) != null).sort((a, b) => dayHrs(a) - dayHrs(b))[0];
      const medH = median(Q.map(dayHrs));
      const saveY = fast && medH ? (medH - dayHrs(fast)) * S.workdays : null;
      const calm = Q.filter((c) => c.sc.s.traffic != null).sort((a, b) => b.sc.s.traffic - a.sc.s.traffic)[0];
      $("#body").innerHTML = `
  <div class="hero" data-id="${esc(best.id)}"><div class="big num">${ar(best.sc.total)}</div><div><div class="mut sm">\u0623\u0641\u0636\u0644 \u0645\u0643\u0627\u0646 \u0644\u0644\u0633\u0643\u0646 \u0627\u0644\u0622\u0646</div><b>${esc(label(best))}</b><div class="sm">${esc(why(best, Q))}</div></div></div>
  <div class="q"><h4>\u0627\u0644\u0623\u0642\u0631\u0628 \u0644\u0644\u0645\u0633\u0627\u062C\u062F \u0648\u0627\u0644\u062E\u062F\u0645\u0627\u062A</h4><p>${link(ms)} \u2014 \u0645\u0633\u062C\u062F \u0639\u0644\u0649 ${ar(ms.A.mosque?.d)} \u0645 \u0648${ar(ms.sc.v.svc)} \u062E\u062F\u0645\u0629 \u0636\u0645\u0646 ${ar(S.f.svcR)} \u0645.</p></div>
  <div class="q"><h4>\u064A\u0648\u0641\u0651\u0631 \u0639\u0644\u064A\u0643 \u0648\u0642\u062A \u0627\u0644\u0642\u064A\u0627\u062F\u0629</h4><p>${fast ? `${link(fast)} \u2014 ${mins(fast.sc.v.am)} \u0630\u0647\u0627\u0628\u064B\u0627 \u0648${mins(fast.sc.v.pm)} \u0639\u0648\u062F\u0629${saveY > 1 ? `\u060C \u0623\u064A \u0646\u062D\u0648 <b>${hrs(saveY)}</b> \u0623\u0642\u0644 \u0633\u0646\u0648\u064A\u064B\u0627 \u0645\u0646 \u0627\u0644\u0645\u0648\u0642\u0639 \u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0628\u064A\u0646 \u0627\u0644\u0645\u0624\u0647\u0644\u0629` : ""}.` : "\u2014"}</p></div>
  <div class="q"><h4>\u0644\u062A\u062C\u0646\u0651\u0628 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u0645\u062A\u0643\u0631\u0631</h4><p>${calm ? `${link(calm)} \u2014 \u0632\u0645\u0646 \u0627\u0644\u0630\u0631\u0648\u0629 \xD7${calm.A.tt.ratio.toFixed(2)} \u0641\u0642\u0637 \u0645\u0646 \u0632\u0645\u0646 \u0627\u0644\u0637\u0631\u064A\u0642 \u0627\u0644\u0641\u0627\u0631\u063A\u060C \u0648\u062A\u0628\u0627\u064A\u0646 ${ar(Math.round(calm.A.tt.spread * 100))}\u066A \u0628\u064A\u0646 \u0623\u0648\u0642\u0627\u062A \u0627\u0644\u062E\u0631\u0648\u062C.` : "\u064A\u062A\u0637\u0644\u0628 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0632\u062F\u062D\u0627\u0645 \u062A\u0646\u0628\u0624\u064A\u0629 \u0645\u0646 TomTom. \u0627\u0644\u0623\u0632\u0645\u0646\u0629 \u0627\u0644\u0645\u0639\u0631\u0648\u0636\u0629 \u062D\u0627\u0644\u064A\u064B\u0627 \u0623\u0632\u0645\u0646\u0629 \u0637\u0631\u064A\u0642 \u0641\u0627\u0631\u063A \u0645\u0646 OSRM."}</p></div>
  ${ttNote()}
  <h3>\u0623\u0641\u0636\u0644 ${ar(Math.min(10, Q.length))} \u062A\u062C\u0645\u0639\u0627\u062A \u0633\u0643\u0646\u064A\u0629 \u0648\u0644\u0645\u0627\u0630\u0627</h3>
  ${Q.slice(0, 10).map((c, i) => item(c, i) + `<div class="sm mut" style="padding:0 58px 8px 4px">${esc(why(c, Q))}</div>`).join("")}
  <p class="sm mut">\u062D\u064F\u0644\u0651\u0644 ${ar(done)} \u062C\u064A\u0628\u064B\u0627 \u0633\u0643\u0646\u064A\u064B\u0627 \u0628\u0639\u0645\u0642 \u0645\u0646 \u0623\u0635\u0644 ${ar(st.cands.filter((c) => c.kind === "pocket").length)} \u0645\u0633\u062C\u062F\u064B\u0627 \u0641\u064A \u0646\u0637\u0627\u0642 ${ar(S.radiusKm)} \u0643\u0645. ${st.busy ? "\u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0645\u0633\u062A\u0645\u0631\u2026" : ""}</p>`;
      bindItems();
    }, renderList = function() {
      const Q = ranked(), F = st.cands.filter((c) => c.A && c.sc.state === "fail"), P = st.cands.filter((c) => c.kind === "pocket" && !c.A && c.free);
      $("#body").innerHTML = `<h2>\u0627\u0644\u0645\u0648\u0627\u0642\u0639 \u0627\u0644\u0645\u0624\u0647\u0644\u0629 (${ar(Q.length)})</h2>${Q.map(item).join("") || '<p class="empty">\u0644\u0627 \u062A\u0648\u062C\u062F \u0645\u0648\u0627\u0642\u0639 \u0645\u0624\u0647\u0644\u0629 \u0628\u0639\u062F \u0628\u0647\u0630\u0647 \u0627\u0644\u0645\u0639\u0627\u064A\u064A\u0631.</p>'}
  <div class="row" style="margin:14px 0"><button class="btn p" id="more" ${st.busy ? "disabled" : ""}>\u062D\u0644\u0651\u0644 \u0662\u0660 \u0645\u0648\u0642\u0639\u064B\u0627 \u0625\u0636\u0627\u0641\u064A\u064B\u0627</button><span class="sm mut">${ar(P.length)} \u0645\u0648\u0642\u0639\u064B\u0627 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u062A\u062D\u0644\u064A\u0644</span></div>
  <details><summary class="mut" style="min-height:44px;display:flex;align-items:center">\u063A\u064A\u0631 \u0645\u0624\u0647\u0644\u0629 (${ar(F.length)})</summary>${F.map((c) => item(c) + `<div class="fails" style="padding:0 58px 8px 4px">${c.sc.fails.map(esc).join(" \xB7 ")}</div>`).join("")}</details>`;
      $("#more").onclick = () => {
        S.deepN += 20;
        save();
        deepRun();
        renderList();
      };
      bindItems();
    }, renderFlt = function() {
      const f = S.f;
      $("#body").innerHTML = `<div class="fl"><h2>\u0645\u0639\u0627\u064A\u064A\u0631 \u0627\u0644\u0628\u062D\u062B</h2><p class="sm mut">\u062A\u062A\u062D\u062F\u0651\u062B \u0627\u0644\u0646\u062A\u0627\u0626\u062C \u0648\u0627\u0644\u062E\u0631\u064A\u0637\u0629 \u0641\u0648\u0631\u064B\u0627.</p>
  ${SL.map(([k, t, a, b, s, u]) => `<label for="f_${k}">${t}<output id="o_${k}">${ar(f[k])} ${u}</output></label><input type="range" id="f_${k}" data-k="${k}" min="${a}" max="${b}" step="${s}" value="${f[k]}">`).join("")}
  <h3>\u0627\u0644\u0623\u0647\u0645\u064A\u0629 \u0627\u0644\u0646\u0633\u0628\u064A\u0629 \u0644\u0643\u0644 \u0645\u0639\u064A\u0627\u0631</h3>
  ${WL.map(([k, t]) => `<label for="f_${k}">${t}<output id="o_${k}">${ar(f[k])}\u066A</output></label><input type="range" id="f_${k}" data-k="${k}" min="0" max="50" step="1" value="${f[k]}">`).join("")}
  <p class="sm mut" id="wsum"></p>
  <h3>\u0623\u0648\u0642\u0627\u062A \u0627\u0644\u0630\u0647\u0627\u0628 \u0648\u0627\u0644\u0639\u0648\u062F\u0629</h3>
  <div class="two"><div><label for="f_arriveBy">\u0627\u0644\u0648\u0635\u0648\u0644 \u0642\u0628\u0644</label><input type="time" id="f_arriveBy" data-k="arriveBy" value="${f.arriveBy}"></div><div><label for="f_amStart">\u0628\u062F\u0627\u064A\u0629 \u0630\u0631\u0648\u0629 \u0627\u0644\u0635\u0628\u0627\u062D</label><input type="time" id="f_amStart" data-k="amStart" value="${f.amStart}"></div></div>
  <label for="f_pmStart">\u0627\u0644\u062E\u0631\u0648\u062C \u0645\u0646 \u0627\u0644\u0639\u0645\u0644</label><input type="time" id="f_pmStart" data-k="pmStart" value="${f.pmStart}">
  <div class="note">\u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0623\u0648\u0642\u0627\u062A \u064A\u062A\u0637\u0644\u0628 \u0625\u0639\u0627\u062F\u0629 \u062C\u0644\u0628 \u062A\u0648\u0642\u0639\u0627\u062A \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645. <button class="btn" id="reTT" style="min-height:34px" ${ttReady(S.tt) ? "" : "disabled"}>\u0623\u0639\u062F \u062D\u0633\u0627\u0628 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0644\u0644\u0646\u062A\u0627\u0626\u062C</button></div>
  <button class="btn" id="reset">\u0627\u0633\u062A\u0639\u0627\u062F\u0629 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A\u0629</button></div>`;
      const ws = () => {
        const t = WL.reduce((a, [k]) => a + +f[k], 0);
        $("#wsum").textContent = `\u0627\u0644\u0645\u062C\u0645\u0648\u0639 ${ar(t)}\u066A \u2014 \u062A\u064F\u0637\u0628\u064E\u0651\u0639 \u0627\u0644\u0623\u0648\u0632\u0627\u0646 \u062A\u0644\u0642\u0627\u0626\u064A\u064B\u0627.`;
      };
      ws();
      $("#body").oninput = (e) => {
        const k = e.target.dataset.k;
        if (!k) return;
        f[k] = e.target.type === "range" ? +e.target.value : e.target.value;
        const o = $("#o_" + k);
        if (o) {
          const sl = SL.find((x) => x[0] === k);
          o.textContent = sl ? `${ar(f[k])} ${sl[5]}` : `${ar(f[k])}\u066A`;
        }
        ws();
        save();
        rescore();
        drawHeat();
        drawCands();
      };
      $("#reTT").onclick = refreshTraffic;
      $("#reset").onclick = () => {
        S.f = { ...DEF.f };
        save();
        rescore();
        render();
      };
    }, renderFav = function() {
      const F = favs.map((id) => st.by.get(id)).filter(Boolean);
      $("#body").innerHTML = `<h2>\u0627\u0644\u0645\u0641\u0636\u0644\u0629 (${ar(F.length)})</h2>${F.map((c) => item(c)).join("") || '<p class="empty">\u0627\u062D\u0641\u0638 \u0627\u0644\u0645\u0648\u0627\u0642\u0639 \u0645\u0646 \u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u062A\u0642\u064A\u064A\u0645 \u0623\u0648 \u0642\u064A\u0651\u0645 \u0639\u0642\u0627\u0631\u064B\u0627 \u0645\u062D\u062F\u062F\u064B\u0627.</p>'}
  <div class="row" style="margin-top:12px"><button class="btn p" id="evalF">\u062A\u0642\u064A\u064A\u0645 \u0639\u0642\u0627\u0631 \u0645\u062D\u062F\u062F</button>${F.length > 1 ? '<button class="btn" id="cmpF">\u0642\u0627\u0631\u0646 \u0627\u0644\u0645\u0641\u0636\u0644\u0629</button>' : ""}</div>`;
      $("#evalF").onclick = openEval;
      if ($("#cmpF")) $("#cmpF").onclick = () => {
        cmp = favs.filter((id) => st.by.get(id)?.A).slice(0, 5);
        LS.set("cmp", cmp);
        openCmp();
      };
      bindItems();
    }, renderSrc = function() {
      const D = st.D, an = st.cands.filter((c) => c.A), withTT = an.filter((c) => c.A.tt);
      $("#body").innerHTML = `<h2>\u0645\u0635\u0627\u062F\u0631 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0648\u0645\u0648\u062B\u0648\u0642\u064A\u062A\u0647\u0627</h2>
  <table class="sm"><tbody>
  <tr><th>OpenStreetMap \u0639\u0628\u0631 Overpass</th><td>\u0627\u0644\u0645\u0633\u0627\u062C\u062F (${ar(D.mosques.length)})\u060C \u0627\u0644\u0645\u062D\u0644\u0627\u062A \u0648\u0627\u0644\u062E\u062F\u0645\u0627\u062A (${ar(D.pois.length)})\u060C \u0627\u0644\u062D\u062F\u0627\u0626\u0642 (${ar(D.parks.length)})\u060C \u0627\u0644\u0634\u0648\u0627\u0631\u0639 \u0627\u0644\u0633\u0643\u0646\u064A\u0629\u060C \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u062F\u0648\u0651\u0627\u0631\u0627\u062A\u060C \u0648\u0634\u0628\u0643\u0629 \u0627\u0644\u0645\u0634\u064A \u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A\u0629.<br>\u0644\u0642\u0637\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A: ${fmtDate(D.osmBase || D.fetchedAt)} \xB7 \u062C\u064F\u0644\u0628\u062A: ${fmtDate(D.fetchedAt)}<br><span class="mut">\u0645\u0648\u062B\u0648\u0642\u064A\u0629 \u062C\u064A\u062F\u0629 \u0644\u0644\u0645\u0648\u0627\u0642\u0639\u061B \u0642\u062F \u062A\u0646\u0642\u0635 \u0628\u0639\u0636 \u0627\u0644\u0645\u062D\u0644\u0627\u062A \u0627\u0644\u0635\u063A\u064A\u0631\u0629 \u0623\u0648 \u0627\u0644\u0645\u0633\u0627\u062C\u062F \u063A\u064A\u0631 \u0627\u0644\u0645\u0631\u0633\u0648\u0645\u0629. \u062A\u0631\u062E\u064A\u0635 ODbL.</span></td></tr>
  <tr><th>OSRM (router.project-osrm.org)</th><td>\u0623\u0632\u0645\u0646\u0629 \u0627\u0644\u0642\u064A\u0627\u062F\u0629 \u0648\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A \u0627\u0644\u0628\u062F\u064A\u0644\u0629 \u0639\u0644\u0649 \u0634\u0628\u0643\u0629 OSM <b>\u0628\u0644\u0627 \u062D\u0631\u0643\u0629 \u0645\u0631\u0648\u0631</b> (\u0632\u0645\u0646 \u0637\u0631\u064A\u0642 \u0641\u0627\u0631\u063A). \u062A\u064F\u0633\u062A\u062E\u062F\u0645 \u0639\u0646\u062F \u063A\u064A\u0627\u0628 TomTom.<br><span class="mut">\u062E\u0627\u062F\u0645 \u062A\u062C\u0631\u064A\u0628\u064A \u0639\u0627\u0645 \u0645\u062C\u0627\u0646\u064A\u060C \u0628\u0644\u0627 \u0636\u0645\u0627\u0646 \u062A\u0648\u0641\u0631.</span></td></tr>
  <tr><th>TomTom Routing</th><td>${ttReady(S.tt) ? `\u0645\u0641\u0639\u0651\u0644 (${S.tt.mode === "proxy" ? "\u0639\u0628\u0631 \u0648\u0633\u064A\u0637 \u0622\u0645\u0646" : "\u0645\u0641\u062A\u0627\u062D \u0645\u062D\u0644\u064A \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632"}). \u0623\u0632\u0645\u0646\u0629 <b>\u062A\u0646\u0628\u0624\u064A\u0629</b> \u0644\u064A\u0648\u0645 \u0627\u0644\u0639\u0645\u0644 \u0627\u0644\u0642\u0627\u062F\u0645 (${nextWorkday()}) \u0645\u0628\u0646\u064A\u0629 \u0639\u0644\u0649 \u0623\u0646\u0645\u0627\u0637 \u0627\u0644\u0633\u0631\u0639\u0629 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A\u0629 \u0644\u0643\u0644 \u0648\u0642\u062A\u060C \u0644\u0627 \u0628\u064A\u0627\u0646\u0627\u062A \u0644\u062D\u0638\u064A\u0629. \u062D\u064F\u0644\u0651\u0644 \u0628\u0647\u0627 ${ar(withTT.length)} \u0645\u0648\u0642\u0639\u064B\u0627.` : "\u063A\u064A\u0631 \u0645\u0641\u0639\u0651\u0644 \u2014 \u0645\u0639\u064A\u0627\u0631 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0645\u0633\u062A\u0628\u0639\u062F."}<br><span class="mut">\u062A\u063A\u0637\u064A\u0629 \u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0641\u064A \u0639\u064F\u0645\u0627\u0646 \u0645\u062F\u0639\u0648\u0645\u0629 \u0644\u062F\u0649 TomTom. \u0627\u0644\u0628\u0627\u0642\u0629 \u0627\u0644\u0645\u062C\u0627\u0646\u064A\u0629 \u062A\u0643\u0641\u064A \u0644\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0627\u0644\u0634\u062E\u0635\u064A.</span></td></tr>
  <tr><th>\u0627\u0644\u062E\u0631\u064A\u0637\u0629 \u0627\u0644\u0623\u0633\u0627\u0633\u064A\u0629</th><td>\u062E\u0631\u0627\u0626\u0637 OpenStreetMap \u0627\u0644\u0631\u0633\u0645\u064A\u0629 (\u0628\u0644\u0627 \u0645\u0641\u062A\u0627\u062D). \u0641\u064A \u0627\u0644\u0648\u0636\u0639 \u0627\u0644\u0644\u064A\u0644\u064A \u062A\u064F\u0639\u0643\u0633 \u0623\u0644\u0648\u0627\u0646\u0647\u0627 \u062F\u0627\u062E\u0644 \u0627\u0644\u062A\u0637\u0628\u064A\u0642.</td></tr>
  </tbody></table>
  <h3>\u0645\u0627 \u0644\u0627 \u064A\u062A\u0648\u0641\u0631</h3><p class="sm">\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0645\u062C\u0627\u0646\u064B\u0627 \u0628\u064A\u0627\u0646\u0627\u062A \u062A\u0627\u0631\u064A\u062E\u064A\u0629 \u0645\u0641\u0635\u0651\u0644\u0629 \u0644\u0646\u0642\u0627\u0637 \u0627\u0644\u0627\u062E\u062A\u0646\u0627\u0642 \u0641\u064A \u0645\u0633\u0642\u0637 (\u0645\u0646\u062A\u062C TomTom Traffic Stats \u0645\u062F\u0641\u0648\u0639)\u060C \u0644\u0630\u0627 \u062A\u064F\u0642\u0627\u0633 \u0646\u0642\u0627\u0637 \u0627\u0644\u062A\u0623\u062B\u064A\u0631 \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u0627\u0631 \u0628\u0639\u062F\u062F \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u062F\u0648\u0651\u0627\u0631\u0627\u062A \u0645\u0646 OSM\u060C \u0648\u064A\u064F\u0639\u0631\u0636 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u062D\u0627\u0644\u064A \u0643\u0637\u0628\u0642\u0629 \u0645\u0631\u0626\u064A\u0629 \u0645\u0646 TomTom. \u0644\u0627 \u064A\u064F\u0639\u0631\u0636 \u0623\u064A \u0631\u0642\u0645 \u063A\u064A\u0631 \u0645\u0633\u062A\u0645\u062F \u0645\u0646 \u0647\u0630\u0647 \u0627\u0644\u0645\u0635\u0627\u062F\u0631.</p>
  <h3>\u0645\u0646\u0647\u062C\u064A\u0629 \u0627\u0644\u062A\u0642\u064A\u064A\u0645</h3><p class="sm">\u0645\u0633\u0627\u0641\u0629 \u0627\u0644\u0645\u0633\u062C\u062F \u0645\u062D\u0633\u0648\u0628\u0629 \u0639\u0644\u0649 \u0645\u0633\u0627\u0631\u0627\u062A \u0627\u0644\u0645\u0634\u064A \u0627\u0644\u0641\u0639\u0644\u064A\u0629 (Dijkstra \u0639\u0644\u0649 \u0634\u0628\u0643\u0629 OSM) \u0645\u0639 \u0645\u0646\u0639 \u0639\u0628\u0648\u0631 \u0627\u0644\u0637\u0631\u0642 \u0627\u0644\u0633\u0631\u064A\u0639\u0629 \u0625\u0644\u0627 \u0639\u0646\u062F \u0645\u0639\u0628\u0631\u060C \u0648\u0639\u0642\u0648\u0628\u0629 \u0644\u0639\u0628\u0648\u0631 \u0627\u0644\u0637\u0631\u0642 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629. \u0627\u0644\u062E\u062F\u0645\u0627\u062A \u062A\u064F\u0639\u062F \u0636\u0645\u0646 \u0646\u0637\u0627\u0642 \u0645\u0634\u064A \u0641\u0639\u0644\u064A. \u0627\u0644\u0645\u0648\u0642\u0639 \u0627\u0644\u0630\u064A \u0644\u0627 \u064A\u062D\u0642\u0642 \u0634\u0631\u0637 \u0627\u0644\u0645\u0633\u062C\u062F \u064A\u064F\u0633\u062A\u0628\u0639\u062F \u0645\u0646 \u0627\u0644\u0645\u0624\u0647\u0644\u0629. \u0627\u0644\u062F\u0631\u062C\u0629 = \u0645\u062A\u0648\u0633\u0637 \u0645\u0631\u062C\u0651\u062D \u0644\u0644\u0645\u0639\u0627\u064A\u064A\u0631 \u0627\u0644\u0645\u062A\u0648\u0641\u0631\u0629 \u0641\u0642\u0637\u060C \u0648\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u062B\u0642\u0629 \u064A\u0646\u062E\u0641\u0636 \u0639\u0646\u062F \u063A\u064A\u0627\u0628 \u0623\u064A \u0645\u0635\u062F\u0631.</p>
  <div class="row"><button class="btn" id="refresh">\u062A\u062D\u062F\u064A\u062B \u0628\u064A\u0627\u0646\u0627\u062A OSM</button><button class="btn" id="clr">\u0645\u0633\u062D \u0627\u0644\u0630\u0627\u0643\u0631\u0629 \u0627\u0644\u0645\u0624\u0642\u062A\u0629</button></div>`;
      $("#refresh").onclick = () => {
        mosDone = shopDone = false;
        lay.mosques.clearLayers();
        lay.shops.clearLayers();
        run("area");
      };
      $("#clr").onclick = async () => {
        await idb.clear();
        location.reload();
      };
    }, renderCard = function(c) {
      const A = c.A, sc = c.sc, v = sc.v, g = c.g;
      drawSel(c);
      const head = `<button class="back" id="back">\u2192 \u0631\u062C\u0648\u0639</button>`;
      if (!A) {
        $("#body").innerHTML = `${head}<div class="card"><h2>${esc(label(c))}</h2><p class="mut">${c.err ? "\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u062A\u062D\u0644\u064A\u0644: " + esc(c.err) : "\u062C\u0627\u0631\u064D \u062A\u062D\u0644\u064A\u0644 \u0634\u0628\u0643\u0629 \u0627\u0644\u0645\u0634\u064A \u0648\u0627\u0644\u0645\u0633\u062C\u062F \u0648\u0627\u0644\u062E\u062F\u0645\u0627\u062A \u0648\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A\u2026"}</p></div>`;
        $("#back").onclick = () => {
          st.sel = null;
          selG.clearLayers();
          render();
        };
        return;
      }
      const { p, n } = prosCons(c), Q = ranked();
      const bars = [["mosque", "\u0627\u0644\u0645\u0633\u062C\u062F", S.f.wM], ["commute", "\u0627\u0644\u0648\u0635\u0648\u0644 \u0644\u0644\u0639\u0645\u0644", S.f.wC], ["traffic", "\u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645", S.f.wT], ["svc", "\u0627\u0644\u062E\u062F\u0645\u0627\u062A", S.f.wS], ["vib", "\u0627\u0644\u062D\u064A\u0648\u064A\u0629", S.f.wV]];
      const vib = sc.s.vib == null ? "\u2014" : sc.s.vib >= 70 ? "\u0639\u0627\u0644\u064A\u0629" : sc.s.vib >= 45 ? "\u0645\u062A\u0648\u0633\u0637\u0629" : "\u0645\u0646\u062E\u0641\u0636\u0629";
      const routes = A.tt?.amRoutes || A.osrm?.go || [];
      const gm = `https://www.google.com/maps/search/?api=1&query=${A.lat},${A.lon}`;
      const gr = `https://www.google.com/maps/dir/?api=1&origin=${A.lat},${A.lon}&destination=${S.gate.lat},${S.gate.lon}&travelmode=driving`;
      const isFav = favs.includes(c.id), inCmp = cmp.includes(c.id);
      const typ = A.tt ? `\u062A\u0646\u0628\u0624\u064A TomTom \u0644\u064A\u0648\u0645 ${A.tt.day}` : "\u0632\u0645\u0646 \u0637\u0631\u064A\u0642 \u0641\u0627\u0631\u063A (OSRM)";
      $("#body").innerHTML = `${head}<div class="card">
  <div class="row" style="justify-content:space-between;align-items:flex-start"><div style="flex:1"><h2>${esc(label(c))}</h2><div class="mut sm">${c.kind === "pocket" ? `\u062C\u064A\u0628 \u0633\u0643\u0646\u064A \u062D\u0648\u0644 \u0645\u0633\u062C\u062F \xAB${esc(c.mosque.name)}\xBB${A.pocket ? ` \xB7 ${ar(A.pocket.frontage)} \u0645 \u0645\u0646 \u0627\u0644\u0634\u0648\u0627\u0631\u0639 \u0627\u0644\u0633\u0643\u0646\u064A\u0629 \u0636\u0645\u0646 ${ar(S.f.mosqueMax)} \u0645` : ""}` : "\u0639\u0642\u0627\u0631 \u0645\u062D\u062F\u062F"}</div></div>
  <div class="sc" style="background:${g.c};width:64px;height:64px;font-size:24px;border-radius:16px">${sc.total == null ? "\u061F" : ar(sc.total)}</div></div>
  <div class="row sm" style="margin-top:6px"><span class="tag" style="background:${g.c};color:#fff">${g.t}</span><span class="tag">\u0627\u0644\u062B\u0642\u0629: ${sc.conf}</span><span class="tag">${typ}</span></div>
  ${sc.fails.length ? `<p class="fails">\u063A\u064A\u0631 \u0645\u0624\u0647\u0644: ${sc.fails.map(esc).join(" \xB7 ")}</p>` : ""}
  <div class="kpis">
   <div class="kpi"><small>\u0623\u0642\u0631\u0628 \u0645\u0633\u062C\u062F \u0645\u0634\u064A\u064B\u0627</small><b class="num">${A.mosque ? `${ar(A.mosque.d)} \u0645 \xB7 ${ar(A.mosque.min)} \u062F` : "\u0644\u0627 \u064A\u0648\u062C\u062F"}</b><div class="sm">${esc(A.mosque?.name || "")}${A.mosque?.cross ? " \xB7 \u064A\u0639\u0628\u0631 \u0637\u0631\u064A\u0642\u064B\u0627 \u0631\u0626\u064A\u0633\u064A\u064B\u0627" : ""}</div></div>
   <div class="kpi"><small>\u0627\u0644\u0630\u0647\u0627\u0628 \u0635\u0628\u0627\u062D\u064B\u0627</small><b class="num">${mins(v.am)}</b><div class="sm mut">${A.tt ? `\u0623\u0633\u0648\u0623 \u062D\u0627\u0644\u0629 ${mins(A.tt.amWorst)} \xB7 \u0641\u0627\u0631\u063A ${mins(A.tt.amFree)}` : "\u0628\u0644\u0627 \u062D\u0631\u0643\u0629 \u0645\u0631\u0648\u0631"}</div></div>
   <div class="kpi"><small>\u0627\u0644\u0639\u0648\u062F\u0629 \u0639\u0635\u0631\u064B\u0627</small><b class="num">${mins(v.pm)}</b><div class="sm mut">${A.tt ? `\u0623\u0633\u0648\u0623 \u062D\u0627\u0644\u0629 ${mins(A.tt.pmWorst)}` : "\u0628\u0644\u0627 \u062D\u0631\u0643\u0629 \u0645\u0631\u0648\u0631"}</div></div>
   <div class="kpi"><small>\u0623\u0641\u0636\u0644 \u0648\u0642\u062A \u0644\u0644\u062E\u0631\u0648\u062C</small><b class="num">${A.tt ? clock(A.tt.depart) : "\u2014"}</b><div class="sm mut">${A.tt ? `\u0644\u0644\u0648\u0635\u0648\u0644 ${clock(A.tt.arrive)} \u0642\u0628\u0644 ${esc(S.f.arriveBy)}` : "\u064A\u062A\u0637\u0644\u0628 TomTom"}</div></div>
   <div class="kpi"><small>\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A \u0627\u0644\u0628\u062F\u064A\u0644\u0629</small><b class="num">${ar(v.alts)}</b><div class="sm mut">\u0636\u0645\u0646 \u0662\u0665\u066A \u0645\u0646 \u0632\u0645\u0646 \u0627\u0644\u0623\u0641\u0636\u0644</div></div>
   <div class="kpi"><small>\u062E\u062F\u0645\u0627\u062A \u0636\u0645\u0646 ${ar(S.f.svcR)} \u0645 \u0645\u0634\u064A\u064B\u0627</small><b class="num">${ar(v.svc)}</b><div class="sm mut">${ar(v.cats)} \u0645\u0646 \u0666 \u0641\u0626\u0627\u062A</div></div>
   <div class="kpi"><small>\u062D\u064A\u0648\u064A\u0629 \u0627\u0644\u0645\u0646\u0637\u0642\u0629</small><b>${vib}</b><div class="sm mut">${ar(A.parks)} \u062D\u062F\u0627\u0626\u0642 \xB7 ${ar(A.walkInter)} \u062A\u0642\u0627\u0637\u0639 \u0645\u0634\u064A</div></div>
   <div class="kpi"><small>\u0645\u062F\u0627\u062E\u0644 \u0648\u0645\u062E\u0627\u0631\u062C \u0627\u0644\u062D\u064A</small><b class="num">${ar(A.entries)}</b><div class="sm mut">${A.signals != null ? `${ar(A.signals)} \u0625\u0634\u0627\u0631\u0627\u062A \xB7 ${ar(A.rabouts)} \u062F\u0648\u0651\u0627\u0631\u0627\u062A \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u0627\u0631` : ""}</div></div>
  </div>
  <div class="bars">${bars.map(([k, t, w]) => `<div class="br"><span>${t} <span class="mut">${ar(w)}\u066A</span></span><div class="tr"><i style="width:${sc.s[k] ?? 0}%;background:${sc.s[k] == null ? "transparent" : sc.s[k] >= 70 ? "#0b6b3a" : sc.s[k] >= 45 ? "#e8c42a" : "#d93b30"}"></i></div><span class="num">${sc.s[k] == null ? "\u063A.\u0645" : ar(Math.round(sc.s[k]))}</span></div>`).join("")}</div>
  <h3>\u0633\u0628\u0628 \u0627\u0644\u062A\u0631\u0634\u064A\u062D</h3><p class="sm">${esc(Q.length ? why(c, Q) : "")}</p>
  <div class="pc"><div><h3>\u0623\u0628\u0631\u0632 \u0627\u0644\u0645\u0645\u064A\u0632\u0627\u062A</h3><ul>${p.map((x) => `<li>${esc(x)}</li>`).join("") || '<li class="mut">\u2014</li>'}</ul></div><div><h3>\u0623\u0628\u0631\u0632 \u0627\u0644\u0639\u064A\u0648\u0628</h3><ul>${n.map((x) => `<li>${esc(x)}</li>`).join("") || '<li class="mut">\u2014</li>'}</ul></div></div>
  ${routes.length ? `<h3>\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A \u0635\u0628\u0627\u062D\u064B\u0627</h3>${routes.map((r, i) => `<div class="sm">${i ? "\u0628\u062F\u064A\u0644 " + ar(i) : "\u0627\u0644\u0631\u0626\u064A\u0633\u064A"}: <span class="num">${mins(r.t)} \xB7 ${ar((r.d / 1e3).toFixed(1))} \u0643\u0645</span></div>`).join("")}` : ""}
  ${v.svc ? `<h3>\u0627\u0644\u062E\u062F\u0645\u0627\u062A \u0627\u0644\u0642\u0631\u064A\u0628\u0629</h3><div>${Object.entries(CATS).map(([k, t]) => {
        const m = svcIn(A, S.f).filter((x) => x.cat === k).length;
        return m ? `<span class="tag">${t}: ${ar(m)}</span>` : "";
      }).join("")}</div>` : ""}
  ${(A.warn || []).length ? `<div class="note warn">${A.warn.map(esc).join("<br>")}</div>` : ""}
  <div class="row" style="margin-top:14px"><a class="btn p" href="${gr}" target="_blank" rel="noopener">\u0627\u0644\u0645\u0633\u0627\u0631 \u0641\u064A Google Maps</a><a class="btn" href="${gm}" target="_blank" rel="noopener">\u0627\u0644\u0645\u0648\u0642\u0639</a></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="fav">${isFav ? "\u2605 \u0641\u064A \u0627\u0644\u0645\u0641\u0636\u0644\u0629" : "\u2606 \u062D\u0641\u0638"}</button><button class="btn" id="cmpB">${inCmp ? "\u2713 \u0641\u064A \u0627\u0644\u0645\u0642\u0627\u0631\u0646\u0629" : "+ \u0644\u0644\u0645\u0642\u0627\u0631\u0646\u0629"}</button><button class="btn" id="re">\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u062A\u062D\u0644\u064A\u0644</button></div>
  <p class="sm mut">\u0628\u064A\u0627\u0646\u0627\u062A OSM: ${fmtDate(A.osmBase)} \xB7 \u062D\u064F\u0644\u0651\u0644: ${fmtDate(A.at)}</p></div>`;
      $("#back").onclick = () => {
        st.sel = null;
        selG.clearLayers();
        render();
      };
      $("#fav").onclick = () => {
        favs = isFav ? favs.filter((x) => x !== c.id) : [...favs, c.id];
        LS.set("favs", favs);
        renderCard(c);
      };
      $("#cmpB").onclick = () => {
        if (!inCmp && cmp.length >= 5) return status("\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u062E\u0645\u0633\u0629 \u0645\u0648\u0627\u0642\u0639 \u0644\u0644\u0645\u0642\u0627\u0631\u0646\u0629");
        cmp = inCmp ? cmp.filter((x) => x !== c.id) : [...cmp, c.id];
        LS.set("cmp", cmp);
        $("#cmpN").textContent = ar(cmp.length);
        renderCard(c);
      };
      $("#re").onclick = async () => {
        c.A = null;
        delete anStore[c.id];
        await select(c);
      };
    }, openDlg = function(t, html) {
      $("#dlgT").textContent = t;
      $("#dlgB").innerHTML = html;
      if (!dlg.open) dlg.showModal();
    }, openCmp = function() {
      const C = cmp.map((id) => st.by.get(id)).filter((c) => c?.A);
      if (C.length < 2) return openDlg("\u0627\u0644\u0645\u0642\u0627\u0631\u0646\u0629", '<p class="empty">\u0623\u0636\u0641 \u0645\u0648\u0642\u0639\u064A\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 (\u062D\u062A\u0649 \u062E\u0645\u0633\u0629) \u0645\u0646 \u0628\u0637\u0627\u0642\u0627\u062A \u0627\u0644\u062A\u0642\u064A\u064A\u0645 \u0628\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \xAB+ \u0644\u0644\u0645\u0642\u0627\u0631\u0646\u0629\xBB.</p>');
      const rows = [
        ["\u0627\u0644\u062A\u0642\u064A\u064A\u0645 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A", (c) => c.sc.total, (x) => ar(x), 1],
        ["\u0645\u0633\u0627\u0641\u0629 \u0627\u0644\u0645\u0633\u062C\u062F", (c) => c.A.mosque?.d, (x) => ar(x) + " \u0645", -1],
        ["\u0627\u0644\u0630\u0647\u0627\u0628", (c) => c.sc.v.am, mins, -1],
        ["\u0627\u0644\u0639\u0648\u062F\u0629", (c) => c.sc.v.pm, mins, -1],
        ["\u0623\u0633\u0648\u0623 \u062D\u0627\u0644\u0629 \u0635\u0628\u0627\u062D\u064B\u0627", (c) => c.A.tt?.amWorst, mins, -1],
        ["\u0645\u0624\u0634\u0631 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645", (c) => c.A.tt?.ratio, (x) => "\xD7" + x.toFixed(2), -1],
        ["\u0627\u0644\u062E\u062F\u0645\u0627\u062A \u0627\u0644\u0642\u0631\u064A\u0628\u0629", (c) => c.sc.v.svc, ar, 1],
        ["\u0627\u0644\u062D\u064A\u0648\u064A\u0629", (c) => c.sc.s.vib, (x) => ar(Math.round(x)), 1],
        ["\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A \u0627\u0644\u0628\u062F\u064A\u0644\u0629", (c) => c.sc.v.alts, ar, 1],
        ["\u0645\u062F\u0627\u062E\u0644 \u0627\u0644\u062D\u064A", (c) => c.A.entries, ar, 1],
        ["\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0642\u064A\u0627\u062F\u0629 \u0634\u0647\u0631\u064A\u064B\u0627", (c) => dayHrs(c) && dayHrs(c) * S.workdays / 12, (x) => ar(x.toFixed(1)) + " \u0633", -1],
        ["\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0642\u064A\u0627\u062F\u0629 \u0633\u0646\u0648\u064A\u064B\u0627", (c) => dayHrs(c) && dayHrs(c) * S.workdays, (x) => ar(Math.round(x)) + " \u0633", -1]
      ];
      const body = rows.map(([t, fn, fm, dir]) => {
        const vals = C.map(fn), ok = vals.filter((x) => x != null), b = ok.length ? dir > 0 ? Math.max(...ok) : Math.min(...ok) : null;
        return `<tr><th>${t}</th>${vals.map((x) => `<td class="n ${x != null && x === b && ok.length > 1 ? "win" : ""}">${x == null ? "\u2014" : fm(x)}</td>`).join("")}</tr>`;
      }).join("");
      const H = C.map((c) => ({ c, h: dayHrs(c) })).filter((x) => x.h != null).sort((a, b) => a.h - b.h);
      const sav = H.length > 1 ? H.slice(1).map((x) => `<li>\u0627\u062E\u062A\u064A\u0627\u0631 <b>${esc(label(H[0].c))}</b> \u0628\u062F\u0644 ${esc(label(x.c))} \u064A\u0648\u0641\u0651\u0631 <b>${hrs((x.h - H[0].h) * S.workdays)}</b> \u0633\u0646\u0648\u064A\u064B\u0627 (${ar(Math.round((x.h - H[0].h) * 60))} \u062F\u0642\u064A\u0642\u0629 \u064A\u0648\u0645\u064A\u064B\u0627).</li>`).join("") : "";
      openDlg("\u0645\u0642\u0627\u0631\u0646\u0629 \u0627\u0644\u0645\u0648\u0627\u0642\u0639", `<div class="row" style="margin-bottom:10px"><label for="wd">\u0623\u064A\u0627\u0645 \u0627\u0644\u0639\u0645\u0644 \u0627\u0644\u0641\u0639\u0644\u064A\u0629 \u0641\u064A \u0627\u0644\u0633\u0646\u0629</label><input class="fi" style="width:110px" type="number" id="wd" min="100" max="300" value="${S.workdays}"></div>
  <div class="scroll"><table><thead><tr><th></th>${C.map((c) => `<th>${esc(label(c))} <button class="back" data-rm="${esc(c.id)}" aria-label="\u0625\u0632\u0627\u0644\u0629">\u2715</button></th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>
  <h3>\u0627\u0644\u0648\u0642\u062A \u0627\u0644\u0630\u064A \u064A\u0645\u0643\u0646\u0643 \u062A\u0648\u0641\u064A\u0631\u0647</h3><ul class="sm">${sav || "<li>\u2014</li>"}</ul><p class="sm mut">\u0627\u0644\u0633\u0627\u0639\u0627\u062A = (\u0627\u0644\u0630\u0647\u0627\u0628 + \u0627\u0644\u0639\u0648\u062F\u0629) \xD7 \u0623\u064A\u0627\u0645 \u0627\u0644\u0639\u0645\u0644. ${C.some((c) => !c.A.tt) ? "\u0628\u0639\u0636 \u0627\u0644\u0645\u0648\u0627\u0642\u0639 \u0628\u0644\u0627 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0632\u062F\u062D\u0627\u0645 \u0641\u062A\u064F\u062D\u0633\u0628 \u0628\u0632\u0645\u0646 \u0627\u0644\u0637\u0631\u064A\u0642 \u0627\u0644\u0641\u0627\u0631\u063A." : "\u0645\u062D\u0633\u0648\u0628\u0629 \u0628\u0627\u0644\u0623\u0632\u0645\u0646\u0629 \u0627\u0644\u062A\u0646\u0628\u0624\u064A\u0629 \u0644\u0648\u0642\u062A \u0627\u0644\u0630\u0631\u0648\u0629."}</p>`);
      $("#wd").onchange = (e) => {
        S.workdays = Math.max(1, +e.target.value || 230);
        save();
        openCmp();
      };
      for (const b of $("#dlgB").querySelectorAll("[data-rm]")) b.onclick = () => {
        cmp = cmp.filter((x) => x !== b.dataset.rm);
        LS.set("cmp", cmp);
        $("#cmpN").textContent = ar(cmp.length);
        openCmp();
      };
    }, openEval = function() {
      openDlg("\u062A\u0642\u064A\u064A\u0645 \u0639\u0642\u0627\u0631 \u0645\u062D\u062F\u062F", `<p class="sm">\u0627\u0644\u0635\u0642 \u0631\u0627\u0628\u0637 \u0645\u0648\u0642\u0639 \u0627\u0644\u0639\u0642\u0627\u0631 \u0645\u0646 Google Maps (\u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0643\u0627\u0645\u0644 \u0627\u0644\u0630\u064A \u064A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0627\u0644\u0625\u062D\u062F\u0627\u062B\u064A\u0627\u062A)\u060C \u0623\u0648 \u0625\u062D\u062F\u0627\u062B\u064A\u0627\u062A \u0645\u062B\u0644 <span class="num">23.5880, 58.3829</span>\u060C \u0623\u0648 \u062D\u062F\u0651\u062F\u0647 \u0639\u0644\u0649 \u0627\u0644\u062E\u0631\u064A\u0637\u0629.</p>
  <div class="fl"><input type="url" id="gl" placeholder="https://www.google.com/maps/place/\u2026@23.58,58.38,17z" dir="ltr"><label for="nm">\u0627\u0633\u0645 \u0645\u062E\u062A\u0635\u0631 (\u0627\u062E\u062A\u064A\u0627\u0631\u064A)</label><input type="text" id="nm" placeholder="\u0634\u0642\u0629 \u0627\u0644\u062E\u0648\u0636 \u0666"></div>
  <p class="sm" id="ge"></p><div class="row"><button class="btn p" id="go">\u062D\u0644\u0651\u0644 \u0627\u0644\u0645\u0648\u0642\u0639</button><button class="btn" id="pk">\u062D\u062F\u0651\u062F \u0639\u0644\u0649 \u0627\u0644\u062E\u0631\u064A\u0637\u0629</button></div>`);
      const go = (ll) => {
        dlg.close();
        evalPoint(ll, $("#nm")?.value);
      };
      $("#go").onclick = () => {
        const r = parseGmaps($("#gl").value);
        if (!r) return $("#ge").textContent = "\u0644\u0645 \u0623\u062A\u0645\u0643\u0646 \u0645\u0646 \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0625\u062D\u062F\u0627\u062B\u064A\u0627\u062A \u0645\u0646 \u0627\u0644\u0631\u0627\u0628\u0637.";
        if (r.short) return $("#ge").textContent = "\u0627\u0644\u0631\u0648\u0627\u0628\u0637 \u0627\u0644\u0645\u062E\u062A\u0635\u0631\u0629 (maps.app.goo.gl) \u0644\u0627 \u064A\u0645\u0643\u0646 \u0641\u0643\u0651\u0647\u0627 \u0645\u0646 \u0627\u0644\u0645\u062A\u0635\u0641\u062D: \u0627\u0641\u062A\u062D \u0627\u0644\u0631\u0627\u0628\u0637 \u062B\u0645 \u0627\u0646\u0633\u062E \u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0643\u0627\u0645\u0644 \u0645\u0646 \u0634\u0631\u064A\u0637 \u0627\u0644\u0639\u0646\u0648\u0627\u0646\u060C \u0623\u0648 \u0627\u0636\u063A\u0637 \u0645\u0637\u0648\u0651\u0644\u064B\u0627 \u0639\u0644\u0649 \u0627\u0644\u0645\u0648\u0642\u0639 \u0641\u064A Google Maps \u0648\u0627\u0646\u0633\u062E \u0627\u0644\u0625\u062D\u062F\u0627\u062B\u064A\u0627\u062A.";
        go(r);
      };
      $("#pk").onclick = () => {
        const n = $("#nm").value;
        dlg.close();
        pick("\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0645\u0648\u0642\u0639 \u0627\u0644\u0639\u0642\u0627\u0631 \u0641\u064A \u0627\u0644\u062E\u0631\u064A\u0637\u0629", (ll) => evalPoint(ll, n));
      };
    }, pick = function(txt, cb) {
      st.picking = cb;
      $("#pickTxt").textContent = txt;
      $("#pickHint").classList.add("on");
      map.getContainer().style.cursor = "crosshair";
    }, openSettings = function() {
      const t = S.tt;
      openDlg("\u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A", `<div class="fl">
  <h3>\u0645\u0643\u0627\u0646 \u0627\u0644\u0639\u0645\u0644: \u0645\u0642\u0631 PDO \u2014 \u0645\u064A\u0646\u0627\u0621 \u0627\u0644\u0641\u062D\u0644</h3>
  <p class="sm">\u0627\u0644\u0645\u0635\u062F\u0631 \u0627\u0644\u062D\u0627\u0644\u064A: ${esc(S.gate.src)}</p>
  <div class="two"><div><label for="glat">\u062E\u0637 \u0627\u0644\u0639\u0631\u0636</label><input type="number" step="0.00001" id="glat" value="${S.gate.lat}"></div><div><label for="glon">\u062E\u0637 \u0627\u0644\u0637\u0648\u0644</label><input type="number" step="0.00001" id="glon" value="${S.gate.lon}"></div></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="gsave">\u062D\u0641\u0638 \u0627\u0644\u0625\u062D\u062F\u0627\u062B\u064A\u0627\u062A</button><button class="btn" id="gpick">\u062D\u062F\u0651\u062F \u0627\u0644\u0628\u0648\u0627\u0628\u0629 \u0639\u0644\u0649 \u0627\u0644\u062E\u0631\u064A\u0637\u0629</button><button class="btn" id="gfind">\u0627\u0628\u062D\u062B \u0639\u0646 PDO \u0641\u064A OSM</button></div>
  <div id="gres" class="sm"></div>
  <h3>\u0646\u0637\u0627\u0642 \u0627\u0644\u0628\u062D\u062B</h3>
  <label for="rk">\u0646\u0635\u0641 \u0627\u0644\u0642\u0637\u0631 \u062D\u0648\u0644 \u0645\u0643\u0627\u0646 \u0627\u0644\u0639\u0645\u0644 \u062F\u0627\u062E\u0644 \u0645\u062D\u0627\u0641\u0638\u0629 \u0645\u0633\u0642\u0637<output>${ar(S.radiusKm)} \u0643\u0645</output></label><input type="range" id="rk" min="5" max="60" step="1" value="${S.radiusKm}">
  <label for="dn">\u0639\u062F\u062F \u0627\u0644\u062C\u064A\u0648\u0628 \u0627\u0644\u062A\u064A \u062A\u064F\u062D\u0644\u064E\u0651\u0644 \u0628\u0639\u0645\u0642 \u062A\u0644\u0642\u0627\u0626\u064A\u064B\u0627<output>${ar(S.deepN)}</output></label><input type="range" id="dn" min="10" max="150" step="5" value="${S.deepN}">
  <h3>\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u062A\u0646\u0628\u0624\u064A\u0629 (TomTom)</h3>
  <p class="sm mut">\u0627\u062E\u062A\u064A\u0627\u0631\u064A \u0644\u0643\u0646\u0647 \u0636\u0631\u0648\u0631\u064A \u0644\u0645\u0639\u064A\u0627\u0631 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645. \u0623\u0646\u0634\u0626 \u0645\u0641\u062A\u0627\u062D\u064B\u0627 \u0645\u062C\u0627\u0646\u064A\u064B\u0627 \u0645\u0646 developer.tomtom.com \u062B\u0645 \u0627\u0644\u0635\u0642\u0647 \u0647\u0646\u0627. \u0644\u0627 \u062A\u062D\u062A\u0627\u062C \u0631\u0627\u0628\u0637 \u0648\u0633\u064A\u0637. \u064A\u064F\u062D\u0641\u0638 \u0627\u0644\u0645\u0641\u062A\u0627\u062D \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u0641\u0642\u0637 \u0648\u0644\u0627 \u064A\u0638\u0647\u0631 \u0641\u064A \u0643\u0648\u062F \u0627\u0644\u0645\u0648\u0642\u0639.</p>
  <label for="tm">\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644</label><select id="tm"><option value="none">\u063A\u064A\u0631 \u0645\u0641\u0639\u0651\u0644</option><option value="key">\u0645\u0641\u062A\u0627\u062D TomTom \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 (\u0627\u0644\u0623\u0633\u0647\u0644)</option><option value="proxy">\u0648\u0633\u064A\u0637 Cloudflare (\u0644\u0644\u0645\u062A\u0642\u062F\u0645\u064A\u0646)</option></select>
  <div id="wp"><label for="tp">\u0631\u0627\u0628\u0637 \u0627\u0644\u0648\u0633\u064A\u0637</label><input type="url" id="tp" dir="ltr" placeholder="https://where-to-live-proxy.yourname.workers.dev" value="${esc(t.proxy)}"></div>
  <div id="wk"><label for="tk">\u0645\u0641\u062A\u0627\u062D TomTom</label><input type="text" id="tk" dir="ltr" autocomplete="off" placeholder="\u0627\u0644\u0635\u0642 \u0627\u0644\u0645\u0641\u062A\u0627\u062D \u0647\u0646\u0627" value="${esc(t.key)}"></div>
  <div class="row" style="margin-top:10px"><button class="btn p" id="tsave">\u062D\u0641\u0638 \u0648\u062A\u0637\u0628\u064A\u0642</button><span id="tres" class="sm"></span></div></div>`);
      $("#tm").value = t.mode === "none" ? "key" : t.mode;
      const tmSync = () => {
        const m = $("#tm").value;
        $("#wp").hidden = m !== "proxy";
        $("#wk").hidden = m !== "key";
      };
      $("#tm").onchange = tmSync;
      tmSync();
      $("#gsave").onclick = () => {
        dlg.close();
        setGate(+$("#glat").value, +$("#glon").value, "\u0645\u064F\u062F\u062E\u0644 \u064A\u062F\u0648\u064A\u064B\u0627");
      };
      $("#gpick").onclick = () => {
        dlg.close();
        pick("\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062F\u062E\u0648\u0644 \u0625\u0644\u0649 \u0645\u0642\u0631 PDO", (ll) => setGate(ll.lat, ll.lon, "\u0645\u062D\u062F\u062F \u064A\u062F\u0648\u064A\u064B\u0627 \u0639\u0644\u0649 \u0627\u0644\u062E\u0631\u064A\u0637\u0629"));
      };
      $("#gfind").onclick = async () => {
        $("#gres").textContent = "\u062C\u0627\u0631\u064D \u0627\u0644\u0628\u062D\u062B \u0641\u064A OpenStreetMap\u2026";
        try {
          const r = await locateWorkplace(S.gate);
          $("#gres").innerHTML = r.length ? r.map((x, i) => `<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:6px 0"><span>${esc(x.name)} <span class="mut">${esc(x.kind)}</span></span><button class="btn" data-i="${i}" style="min-height:34px">\u0627\u0639\u062A\u0645\u062F</button></div>`).join("") : "\u0644\u0645 \u062A\u064F\u0639\u062B\u0631 \u0639\u0644\u0649 \u0639\u0646\u0627\u0635\u0631 \u0628\u0627\u0633\u0645 PDO \u0642\u0631\u0628 \u0627\u0644\u0645\u0648\u0642\u0639 \u0627\u0644\u062D\u0627\u0644\u064A.";
          for (const b of $("#gres").querySelectorAll("[data-i]")) b.onclick = () => {
            const x = r[+b.dataset.i];
            dlg.close();
            setGate(x.lat, x.lon, `OSM: ${x.name} (${x.id}) \u2014 \u0645\u0631\u0643\u0632 \u0627\u0644\u0639\u0646\u0635\u0631\u060C \u0627\u0633\u062D\u0628 \u0644\u0644\u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u0641\u0639\u0644\u064A\u0629`);
            map.setView([x.lat, x.lon], 16);
          };
        } catch (e) {
          $("#gres").textContent = "\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u0628\u062D\u062B: " + e.message;
        }
      };
      for (const id of ["rk", "dn"]) $("#" + id).oninput = (e) => e.target.previousElementSibling.querySelector("output").textContent = ar(e.target.value) + (id === "rk" ? " \u0643\u0645" : "");
      $("#tsave").onclick = async () => {
        const rk = +$("#rk").value, dn = +$("#dn").value, changed = rk !== S.radiusKm;
        S.radiusKm = rk;
        S.deepN = dn;
        let mode = $("#tm").value;
        const key = $("#tk").value.trim(), proxy = $("#tp").value.trim();
        if (mode === "key" && !key) mode = "none";
        if (mode === "proxy" && !proxy) mode = key ? "key" : "none";
        S.tt = { mode, proxy, key };
        save();
        trafDone = null;
        if (layOn.traffic) drawTraffic();
        if (ttReady(S.tt)) {
          $("#tres").textContent = "\u0627\u062E\u062A\u0628\u0627\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644\u2026";
          try {
            await tomtomCommute(S.tt, { lat: 23.588, lon: 58.383 }, S.gate, S.f);
            $("#tres").textContent = "TomTom \u064A\u0639\u0645\u0644 \u2713";
          } catch (e) {
            $("#tres").textContent = "\u0641\u0634\u0644 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u0640 TomTom: " + e.message;
            return;
          }
        }
        dlg.close();
        if (changed) {
          mosDone = shopDone = roadsDone = false;
          for (const k of ["mosques", "shops", "roads"]) lay[k].clearLayers();
          idb.set("roads", null);
          run("area");
        } else if (ttReady(S.tt)) refreshTraffic();
        else {
          rescore();
          render();
          deepRun();
        }
      };
    };
    const $ = (s) => document.querySelector(s);
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const ar = (n) => n == null ? "\u2014" : Number(n).toLocaleString("ar-OM");
    const mins = (s) => s == null ? "\u2014" : `${ar(Math.round(s / 60))} \u062F`;
    const hrs = (h) => h == null ? "\u2014" : `${ar(Math.round(h))} \u0633`;
    const clock = (iso) => {
      if (!iso) return "\u2014";
      const m = String(iso).match(/T(\d\d):(\d\d)/);
      return m ? `${ar(+m[1])}:${m[2].replace(/\d/g, (d) => "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669"[d])}` : "\u2014";
    };
    const fmtDate = (iso) => iso ? new Date(iso).toLocaleString("ar-OM", { dateStyle: "medium", timeStyle: "short" }) : "\u2014";
    const DEF = {
      gate: { lat: 23.63917, lon: 58.50948, src: "\u0627\u0641\u062A\u0631\u0627\u0636\u064A (\u0645\u0646\u0637\u0642\u0629 \u0645\u064A\u0646\u0627\u0621 \u0627\u0644\u0641\u062D\u0644 \u2014 GeoNames)", ok: false },
      radiusKm: 25,
      deepN: 30,
      workdays: 230,
      theme: "auto",
      tt: { mode: "none", key: "", proxy: "" },
      f: { mosqueMax: 200, maxAM: 30, maxPM: 35, maxRatio: 1.6, svcR: 500, minSvc: 5, arriveBy: "06:50", amStart: "06:00", pmStart: "16:00", wM: 30, wC: 25, wT: 25, wS: 15, wV: 5 }
    };
    const LS = { get(k, d) {
      try {
        const v = localStorage.getItem("wtl." + k);
        return v ? JSON.parse(v) : d;
      } catch {
        return d;
      }
    }, set(k, v) {
      try {
        localStorage.setItem("wtl." + k, JSON.stringify(v));
      } catch {
      }
    } };
    const saved = LS.get("settings", {});
    const S = { ...DEF, ...saved, f: { ...DEF.f, ...saved.f || {} }, tt: { ...DEF.tt, ...saved.tt || {} }, gate: { ...DEF.gate, ...saved.gate || {} } };
    const save = () => LS.set("settings", { gate: S.gate, radiusKm: S.radiusKm, deepN: S.deepN, workdays: S.workdays, theme: S.theme, tt: S.tt, f: S.f });
    let favs = LS.get("favs", []), cmp = LS.get("cmp", []);
    const st = { D: null, I: null, cands: [], by: /* @__PURE__ */ new Map(), sel: null, busy: false, queue: [], tab: "sum", picking: null };
    const idb = /* @__PURE__ */ (() => {
      let p;
      const open = () => p || (p = new Promise((res, rej) => {
        const r = indexedDB.open("wtl", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      }));
      const tx = async (m, f) => {
        const db = await open();
        return new Promise((res, rej) => {
          const t = db.transaction("kv", m), q = f(t.objectStore("kv"));
          t.oncomplete = () => res(q?.result);
          t.onerror = () => rej(t.error);
        });
      };
      return { get: (k) => tx("readonly", (s) => s.get(k)).catch(() => void 0), set: (k, v) => tx("readwrite", (s) => s.put(v, k)).catch(() => {
      }), clear: () => tx("readwrite", (s) => s.clear()).catch(() => {
      }) };
    })();
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const isDark = () => S.theme === "dark" || S.theme === "auto" && mq.matches;
    $("#bTheme").onclick = () => {
      S.theme = isDark() ? "light" : "dark";
      save();
      applyTheme();
    };
    mq.addEventListener?.("change", applyTheme);
    const map = L.map("map", { zoomControl: false, preferCanvas: true }).setView([S.gate.lat, S.gate.lon], 12);
    L.control.zoom({ position: innerWidth < 900 ? "topright" : "bottomleft" }).addTo(map);
    const cv = L.canvas({ padding: 0.3 });
    let base;
    const LAY = {
      heat: ["\u062E\u0631\u064A\u0637\u0629 \u0627\u0644\u0645\u0644\u0627\u0621\u0645\u0629", true],
      cands: ["\u0627\u0644\u0645\u0648\u0627\u0642\u0639 \u0627\u0644\u0645\u0631\u0634\u062D\u0629", true],
      walk: ["\u0646\u0637\u0627\u0642\u0627\u062A \u0627\u0644\u0645\u0634\u064A \u0644\u0644\u0645\u0633\u0627\u062C\u062F", true],
      mosques: ["\u0627\u0644\u0645\u0633\u0627\u062C\u062F", false],
      shops: ["\u0627\u0644\u0645\u062D\u0644\u0627\u062A \u0627\u0644\u062A\u062C\u0627\u0631\u064A\u0629", false],
      traffic: ["\u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u0645\u0631\u0648\u0631\u064A (TomTom)", false],
      roads: ["\u0627\u0644\u0637\u0631\u0642 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629", false],
      alts: ["\u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A \u0627\u0644\u0628\u062F\u064A\u0644\u0629", true],
      work: ["\u0645\u0648\u0642\u0639 \u0627\u0644\u0639\u0645\u0644", true]
    };
    const lay = {}, layOn = LS.get("layers", Object.fromEntries(Object.entries(LAY).map(([k, v]) => [k, v[1]])));
    for (const k in LAY) lay[k] = L.layerGroup();
    const selG = L.layerGroup().addTo(map);
    renderLayBox();
    $("#layBox").onchange = (e) => {
      const k = e.target.dataset.l;
      if (!k) return;
      layOn[k] = e.target.checked;
      LS.set("layers", layOn);
      syncLayers();
    };
    $("#layBtn").onclick = () => {
      const b = $("#layBox");
      b.classList.toggle("on");
      $("#layBtn").setAttribute("aria-expanded", b.classList.contains("on"));
    };
    let stT;
    const pinIcon = (txt, bg = "#14201c") => L.divIcon({ className: "", html: `<div class="pin" style="background:${bg}"><span>${txt}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
    let gateM;
    const ctx = () => ({ D: st.D, I: st.I, f: S.f, tt: S.tt, gate: S.gate });
    let anStore = {};
    async function persist() {
      await idb.set("an", anStore);
    }
    async function loadArea(force) {
      let D = force ? null : await idb.get("area");
      const stale = D && (Date.now() - new Date(D.fetchedAt) > 30 * 864e5 || D.radiusKm !== S.radiusKm || dist(D.gate.lat, D.gate.lon, S.gate.lat, S.gate.lon) > 3e3);
      if (!D || stale) {
        status("\u062C\u0644\u0628 \u0627\u0644\u0645\u0633\u0627\u062C\u062F \u0648\u0627\u0644\u0645\u062D\u0644\u0627\u062A \u0648\u0627\u0644\u0634\u0648\u0627\u0631\u0639 \u0627\u0644\u0633\u0643\u0646\u064A\u0629 \u0645\u0646 OpenStreetMap\u2026", 0.05);
        D = await fetchArea(S.gate, S.radiusKm, (b) => status(`\u062C\u0644\u0628 \u0628\u064A\u0627\u0646\u0627\u062A OpenStreetMap\u2026 ${ar((b / 1048576).toFixed(1))} \u0645.\u0628`, Math.min(0.3, 0.05 + b / 4e7)));
        await idb.set("area", D);
      }
      D.gate = S.gate;
      st.D = D;
      st.I = indexArea(D);
    }
    async function freeFlow() {
      const cache = await idb.get("free");
      const top = st.cands.filter((c) => c.kind === "pocket").slice(0, 240);
      const need = top.filter((c) => !cache?.[c.id]);
      const F = cache || {};
      if (need.length) {
        status(`\u062D\u0633\u0627\u0628 \u0623\u0632\u0645\u0646\u0629 \u0627\u0644\u0642\u064A\u0627\u062F\u0629 (OSRM) \u0644\u0640 ${ar(need.length)} \u0645\u0648\u0642\u0639\u064B\u0627 \u0645\u0631\u0634\u062D\u064B\u0627\u2026`, 0.35);
        try {
          const r = await osrmTable(need, S.gate, "to");
          need.forEach((c, i) => {
            F[c.id] = r[i];
          });
          await idb.set("free", F);
        } catch (e) {
          status("\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 OSRM: " + e.message);
        }
      }
      for (const c of st.cands) if (F[c.id]) c.free = F[c.id];
    }
    const ranked = () => st.cands.filter((c) => c.A && c.sc.state === "ok").sort((a, b) => b.sc.total - a.sc.total);
    const label = (c) => {
      if (c.kind === "point") return c.label || (c.A?.area ? `${c.A.area} \u2014 ${c.A.street || "\u0639\u0642\u0627\u0631 \u0645\u062D\u062F\u062F"}` : "\u0639\u0642\u0627\u0631 \u0645\u062D\u062F\u062F");
      const a = c.A?.area || placeName(st.I, c.lat, c.lon) || "\u0645\u0633\u0642\u0637";
      return `${a} \u2014 ${c.A?.street || "\u0645\u062D\u064A\u0637 " + c.mosque.name}`;
    };
    async function analyze(c) {
      if (c.A || c.busy) return;
      c.busy = true;
      try {
        c.A = c.kind === "pocket" ? await analyzePocket(c, ctx()) : await analyzeHome({ lat: c.lat, lon: c.lon }, ctx());
        anStore[c.id] = { id: c.id, kind: c.kind, lat: c.lat, lon: c.lon, label: c.label, A: c.A };
        persist();
      } catch (e) {
        c.err = e.message;
      }
      c.busy = false;
      c.sc = score(c, S.f);
      c.g = grade(c.sc);
    }
    async function deepRun() {
      if (st.busy) return;
      st.busy = true;
      try {
        for (; ; ) {
          let c = st.queue.shift();
          if (!c) {
            const done = st.cands.filter((x) => x.kind === "pocket" && x.A).length;
            if (done >= S.deepN) break;
            rescore();
            const chosen = st.cands.filter((x) => x.kind === "pocket" && x.A);
            const anyFree = st.cands.some((x) => x.free);
            c = st.cands.filter((x) => x.kind === "pocket" && !x.A && !x.err && (x.free || !anyFree)).sort((a, b) => (b.sc.total ?? 0) - (a.sc.total ?? 0)).find((x) => !chosen.some((y) => dist(x.lat, x.lon, y.lat, y.lon) < 160));
            if (!c) break;
          }
          const n = st.cands.filter((x) => x.kind === "pocket" && x.A).length;
          status(`\u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u062C\u064A\u0628 \u0627\u0644\u0633\u0643\u0646\u064A ${ar(n + 1)} \u0645\u0646 ${ar(S.deepN)}: \u0634\u0628\u0643\u0629 \u0627\u0644\u0645\u0634\u064A\u060C \u0627\u0644\u0645\u0633\u062C\u062F\u060C \u0627\u0644\u062E\u062F\u0645\u0627\u062A\u060C \u0627\u0644\u0645\u0633\u0627\u0631\u0627\u062A${ttReady(S.tt) ? "\u060C \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645" : ""}\u2026`, 0.4 + 0.6 * n / S.deepN);
          await analyze(c);
          rescore();
          render();
        }
      } finally {
        st.busy = false;
        status("\u0627\u0643\u062A\u0645\u0644 \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u2713");
        render();
      }
    }
    async function run(force) {
      try {
        if (!st.D || force) await loadArea(force === "area");
        anStore = await idb.get("an") || {};
        buildCands();
        await freeFlow();
        rescore();
        render();
        fitView();
        deepRun();
      } catch (e) {
        status(null);
        $("#body").innerHTML = `<div class="note warn"><b>\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A.</b><br>${esc(e.message)}<br>\u062A\u062D\u0642\u0642 \u0645\u0646 \u0627\u062A\u0635\u0627\u0644 \u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A \u062B\u0645 \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629. \u062E\u0648\u0627\u062F\u0645 Overpass \u0627\u0644\u0639\u0627\u0645\u0629 \u0642\u062F \u062A\u0643\u0648\u0646 \u0645\u0634\u063A\u0648\u0644\u0629 \u0623\u062D\u064A\u0627\u0646\u064B\u0627.</div><button class="btn p" id="retry">\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629</button>`;
        $("#retry").onclick = () => run(true);
      }
    }
    const haloPx = () => Math.max(26, 420 / (40075016686e-3 * Math.cos(S.gate.lat * Math.PI / 180) / 2 ** (map.getZoom() + 8)));
    map.on("zoomend", () => {
      const r = haloPx();
      lay.heat.eachLayer((l) => l.setRadius && l.setRadius(r));
    });
    let mosDone = false, shopDone = false;
    const CATC = { grocery: "#2a7de1", food: "#e0662f", bakery: "#b07a2a", pharmacy: "#16a37f", laundry: "#7b5cd6", barber: "#d14b8f", other: "#8a8f94" };
    let trafDone = null;
    let roadsDone = false;
    async function drawRoads() {
      if (roadsDone) return;
      roadsDone = true;
      let R2 = await idb.get("roads");
      if (!R2) {
        try {
          status("\u062C\u0644\u0628 \u0627\u0644\u0637\u0631\u0642 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629 \u0645\u0646 OpenStreetMap\u2026");
          const j = await overpass(`[out:json][timeout:90];way["highway"~"^(motorway|trunk|primary)$"](around:${S.radiusKm * 1e3},${S.gate.lat},${S.gate.lon});out geom qt;`);
          R2 = j.elements.filter((e) => e.geometry).map((e) => ({ h: e.tags.highway, g: e.geometry.map((p) => [+p.lat.toFixed(5), +p.lon.toFixed(5)]) }));
          idb.set("roads", R2);
          status(null);
        } catch (e) {
          roadsDone = false;
          status("\u062A\u0639\u0630\u0651\u0631 \u062C\u0644\u0628 \u0627\u0644\u0637\u0631\u0642: " + e.message);
          return;
        }
      }
      for (const r of R2) L.polyline(r.g, { renderer: cv, color: r.h === "primary" ? "#c99a2e" : "#8a5a00", weight: r.h === "primary" ? 2 : 3.5, opacity: 0.75, interactive: false }).addTo(lay.roads);
    }
    const dayHrs = (c) => {
      const v = c.sc?.v;
      return v?.am != null ? (v.am + (v.pm ?? v.am)) / 3600 : null;
    };
    $("#tabs").onclick = (e) => {
      const t = e.target.closest("[data-t]");
      if (t) setTab(t.dataset.t);
    };
    const panel = $("#panel"), STATES = ["min", "", "full"];
    const pState = () => panel.classList.contains("min") ? 0 : panel.classList.contains("full") ? 2 : 1;
    const setP = (i) => {
      panel.classList.remove("min", "full");
      if (STATES[i]) panel.classList.add(STATES[i]);
      setTimeout(() => map.invalidateSize(), 280);
    };
    $("#grab").onclick = () => setP(pState() === 0 ? 1 : 0);
    let dragY = null, dragH = 0;
    const onStart = (e) => {
      if (innerWidth >= 900) return;
      dragY = e.touches[0].clientY;
      dragH = panel.getBoundingClientRect().height;
      panel.classList.add("drag");
    };
    const onMove = (e) => {
      if (dragY == null) return;
      const dy = e.touches[0].clientY - dragY;
      if (Math.abs(dy) > 6) {
        panel.style.height = Math.max(50, Math.min(innerHeight - 80, dragH - dy)) + "px";
        e.preventDefault();
      }
    };
    const onEnd = (e) => {
      if (dragY == null) return;
      const dy = e.changedTouches[0].clientY - dragY;
      dragY = null;
      panel.classList.remove("drag");
      panel.style.height = "";
      if (Math.abs(dy) < 6) return;
      const h = dragH - dy, H = innerHeight;
      setP(h < H * 0.25 ? 0 : h > H * 0.7 ? 2 : 1);
    };
    for (const el of [$("#grab"), $("#tabs")]) {
      el.addEventListener("touchstart", onStart, { passive: true });
      el.addEventListener("touchmove", onMove, { passive: false });
      el.addEventListener("touchend", onEnd);
    }
    const item = (c, i) => `<div class="it" data-id="${esc(c.id)}" tabindex="0"><div class="sc" style="background:${c.g.c}">${c.sc.total == null ? "\u061F" : ar(c.sc.total)}</div><div><b>${i != null ? ar(i + 1) + ". " : ""}${esc(label(c))}</b><div class="mut">${c.A?.mosque ? `\u0645\u0633\u062C\u062F ${ar(c.A.mosque.d)} \u0645 \xB7 ` : ""}\u0630\u0647\u0627\u0628 ${mins(c.sc.v.am)} \xB7 ${c.sc.v.svc != null ? ar(c.sc.v.svc) + " \u062E\u062F\u0645\u0629" : "\u062A\u0642\u062F\u064A\u0631 \u0623\u0648\u0644\u064A"}</div></div><span class="mut sm">${c.g.t}</span></div>`;
    const ttNote = () => ttReady(S.tt) ? "" : `<div class="note warn">\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u062A\u0646\u0628\u0624\u064A\u0629 \u063A\u064A\u0631 \u0645\u0641\u0639\u0651\u0644\u0629\u060C \u0644\u0630\u0627 \u0645\u0639\u064A\u0627\u0631 \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 (25\u066A) \u0645\u0633\u062A\u0628\u0639\u062F \u0645\u0646 \u0627\u0644\u062A\u0642\u064A\u064A\u0645 \u0627\u0644\u0622\u0646 \u0648\u0623\u0632\u0645\u0646\u0629 \u0627\u0644\u0642\u064A\u0627\u062F\u0629 \u062A\u0642\u062F\u064A\u0631\u064A\u0629 \u0628\u0644\u0627 \u062D\u0631\u0643\u0629 \u0645\u0631\u0648\u0631. <button class="btn" id="goSet" style="min-height:34px;margin-top:6px">\u0625\u0639\u062F\u0627\u062F TomTom</button></div>`;
    document.addEventListener("click", (e) => {
      if (e.target.id === "goSet") openSettings();
    });
    const SL = [
      ["mosqueMax", "\u0623\u0642\u0635\u0649 \u0645\u0633\u0627\u0641\u0629 \u0645\u0634\u064A \u0644\u0644\u0645\u0633\u062C\u062F", 100, 400, 10, "\u0645"],
      ["maxAM", "\u0623\u0642\u0635\u0649 \u0645\u062F\u0629 \u0644\u0644\u0630\u0647\u0627\u0628", 10, 60, 1, "\u062F"],
      ["maxPM", "\u0623\u0642\u0635\u0649 \u0645\u062F\u0629 \u0644\u0644\u0639\u0648\u062F\u0629", 10, 70, 1, "\u062F"],
      ["maxRatio", "\u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u0645\u0642\u0628\u0648\u0644 (\u0632\u0645\u0646 \u0627\u0644\u0630\u0631\u0648\u0629 \xF7 \u0627\u0644\u0632\u0645\u0646 \u0627\u0644\u062D\u0631)", 1.1, 2.5, 0.05, "\xD7"],
      ["svcR", "\u0645\u0633\u0627\u0641\u0629 \u0627\u0644\u0645\u0634\u064A \u0644\u0644\u062E\u062F\u0645\u0627\u062A", 200, 800, 50, "\u0645"],
      ["minSvc", "\u0623\u0642\u0644 \u0639\u062F\u062F \u062E\u062F\u0645\u0627\u062A \u0645\u0637\u0644\u0648\u0628", 0, 30, 1, ""]
    ];
    const WL = [["wM", "\u0642\u0631\u0628 \u0627\u0644\u0645\u0633\u062C\u062F"], ["wC", "\u0633\u0647\u0648\u0644\u0629 \u0627\u0644\u0648\u0635\u0648\u0644 \u0644\u0644\u0639\u0645\u0644"], ["wT", "\u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u0627\u0644\u0645\u0631\u0648\u0631\u064A"], ["wS", "\u0627\u0644\u062E\u062F\u0645\u0627\u062A \u0627\u0644\u062A\u062C\u0627\u0631\u064A\u0629"], ["wV", "\u062D\u064A\u0648\u064A\u0629 \u0627\u0644\u0645\u0646\u0637\u0642\u0629"]];
    async function refreshTraffic() {
      if (!ttReady(S.tt)) return;
      const L2 = st.cands.filter((c) => c.A?.lat);
      for (let i = 0; i < L2.length; i++) {
        const c = L2[i];
        status(`\u062A\u062D\u062F\u064A\u062B \u062A\u0648\u0642\u0639\u0627\u062A \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 ${ar(i + 1)}/${ar(L2.length)}\u2026`, (i + 1) / L2.length);
        try {
          c.A.tt = await tomtomCommute(S.tt, c.A, S.gate, S.f);
          anStore[c.id] = { ...anStore[c.id] || { id: c.id, kind: c.kind, lat: c.lat, lon: c.lon }, A: c.A };
        } catch (e) {
          c.A.warn = [...c.A.warn || [], "TomTom: " + e.message];
        }
      }
      persist();
      rescore();
      status("\u062A\u0645 \u062A\u062D\u062F\u064A\u062B \u0627\u0644\u0627\u0632\u062F\u062D\u0627\u0645 \u2713");
      render();
    }
    async function select(c) {
      if (!c) return;
      st.sel = c;
      if (pState() === 0) setP(1);
      renderCard(c);
      map.panTo([c.A?.lat ?? c.lat, c.A?.lon ?? c.lon]);
      if (!c.A) {
        status("\u062A\u062D\u0644\u064A\u0644 \u0647\u0630\u0627 \u0627\u0644\u0645\u0648\u0642\u0639\u2026", 0.5);
        await analyze(c);
        status(c.err ? "\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u062A\u062D\u0644\u064A\u0644: " + c.err : "\u062A\u0645 \u2713");
        rescore();
        render();
      }
    }
    const dlg = $("#dlg");
    $("#dlgX").onclick = () => dlg.close();
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
    $("#bCmp").onclick = openCmp;
    $("#bEval").onclick = openEval;
    async function evalPoint(ll, name) {
      if (!st.D) return status("\u0627\u0646\u062A\u0638\u0631 \u0627\u0643\u062A\u0645\u0627\u0644 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A");
      const id = "p" + ll.lat.toFixed(5) + "," + ll.lon.toFixed(5);
      let c = st.by.get(id);
      if (!c) {
        c = { id, kind: "point", lat: ll.lat, lon: ll.lon, label: name || "" };
        st.cands.push(c);
        st.by.set(id, c);
        c.sc = score(c, S.f);
        c.g = grade(c.sc);
      }
      if (!favs.includes(id)) {
        favs.push(id);
        LS.set("favs", favs);
      }
      await select(c);
    }
    const unpick = () => {
      st.picking = null;
      $("#pickHint").classList.remove("on");
      map.getContainer().style.cursor = "";
    };
    $("#pickCancel").onclick = unpick;
    map.on("click", (e) => {
      if (st.picking) {
        const cb = st.picking;
        unpick();
        cb({ lat: e.latlng.lat, lon: e.latlng.lng });
      }
    });
    $("#bSet").onclick = openSettings;
    applyTheme();
    drawGate();
    syncLayers();
    addEventListener("keydown", (e) => {
      if (e.key === "Escape" && st.sel) {
        st.sel = null;
        selG.clearLayers();
        render();
      }
    });
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      const had = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {
      });
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (had && !reloaded) {
          reloaded = true;
          location.reload();
        }
      });
    }
    run();
  }
})();
