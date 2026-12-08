// «أين أسكن؟» — محرك التحليل الجغرافي
// كل البيانات من مصادر حقيقية: OpenStreetMap (Overpass)، OSRM، TomTom (اختياري).
// لا يُختلق أي رقم: أي قيمة غير متاحة تبقى null وتُعرض «غير متوفر».

export const SOURCES = {
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ],
  osrm: 'https://router.project-osrm.org',
};

export const WALK_SPEED = 1.25; // م/ث ≈ 75 م/دقيقة
export const CATS = {
  grocery: 'بقالة وسوبرماركت', food: 'مطاعم ومقاهٍ', bakery: 'مخابز', pharmacy: 'صيدليات',
  laundry: 'مغاسل', barber: 'حلاقون', other: 'محلات أخرى',
};

/* ---------- هندسة ---------- */
const R = 6371008;
const rad = d => d * Math.PI / 180;
export function dist(a, b, c, d) { // lat1, lon1, lat2, lon2 → متر
  const p = rad(c - a), q = rad(d - b);
  const h = Math.sin(p / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(q / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export class Grid {
  constructor(cell = 0.005) { this.c = cell; this.m = new Map(); }
  key(la, lo) { return Math.floor(la / this.c) + ':' + Math.floor(lo / this.c); }
  add(o) { const k = this.key(o.lat, o.lon); (this.m.get(k) || this.m.set(k, []).get(k)).push(o); }
  near(la, lo, r) {
    const n = Math.ceil(r / (this.c * 100000)) + 1, i0 = Math.floor(la / this.c), j0 = Math.floor(lo / this.c), out = [];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const a = this.m.get((i0 + i) + ':' + (j0 + j)); if (!a) continue;
      for (const o of a) { const d = dist(la, lo, o.lat, o.lon); if (d <= r) out.push([o, d]); }
    }
    return out;
  }
}
function segDist(p, a, b) { // نقطة إلى قطعة، تقريب مستوٍ محلي (متر)
  const k = Math.cos(rad(p[0])) * 111320, m = 110540;
  const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * m, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * m;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
export function nearLine(pt, line, tol) {
  for (let i = 1; i < line.length; i++) if (segDist(pt, line[i - 1], line[i]) <= tol) return true;
  return false;
}
export function hull(pts) { // [lat,lon] → مضلّع محدّب
  if (pts.length < 3) return pts.slice();
  const p = pts.map(x => [x[1], x[0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1)).map(x => [x[1], x[0]]);
}

/* ---------- شبكة ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(url, opt = {}, tries = 2) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, opt);
      if (r.status === 429 || r.status === 504) { err = new Error('HTTP ' + r.status); await sleep(4000 * (i + 1)); continue; }
      if (!r.ok) { const t = await r.text().catch(() => ''); throw Object.assign(new Error('HTTP ' + r.status + ' ' + t.slice(0, 160)), { status: r.status }); }
      return await r.json();
    } catch (e) { err = e; if (e.status && e.status < 500 && e.status !== 429) break; await sleep(1500); }
  }
  throw err;
}
let opIdx = 0;
export async function overpass(q, onProgress) {
  let last;
  for (let n = 0; n < SOURCES.overpass.length; n++) {
    const url = SOURCES.overpass[(opIdx + n) % SOURCES.overpass.length];
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('Overpass HTTP ' + r.status);
      // قراءة تدريجية لإظهار التقدّم الحقيقي بالبايت
      if (onProgress && r.body) {
        const rd = r.body.getReader(), parts = []; let got = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(got); }
        const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
        opIdx = (opIdx + n) % SOURCES.overpass.length;
        return JSON.parse(new TextDecoder().decode(buf));
      }
      opIdx = (opIdx + n) % SOURCES.overpass.length;
      return await r.json();
    } catch (e) { last = e; await sleep(1200); }
  }
  throw last || new Error('Overpass غير متاح');
}

/* ---------- تصنيف المحلات ---------- */
export function poiCat(t) {
  const s = t.shop, a = t.amenity, c = t.craft;
  if (a === 'pharmacy' || s === 'chemist' || t.healthcare === 'pharmacy') return 'pharmacy';
  if (s === 'bakery' || s === 'pastry' || s === 'confectionery' || c === 'bakery') return 'bakery';
  if (s === 'laundry' || s === 'dry_cleaning' || a === 'laundry') return 'laundry';
  if (s === 'hairdresser' || s === 'barber' || c === 'hairdresser') return 'barber';
  if (/^(supermarket|convenience|grocery|greengrocer|general|butcher|seafood|frozen_food|dairy|department_store|wholesale)$/.test(s || '')) return 'grocery';
  if (/^(restaurant|cafe|fast_food|food_court|ice_cream)$/.test(a || '') || s === 'coffee') return 'food';
  if (s || /^(bank|atm|clinic|post_office|fuel)$/.test(a || '')) return 'other';
  return null;
}
const nm = t => t['name:ar'] || t.name || t['name:en'] || '';

/* ---------- المرحلة 1: لقطة المنطقة ---------- */
export async function fetchArea(gate, radiusKm, onProgress) {
  const A = `(around:${Math.round(radiusKm * 1000)},${gate.lat},${gate.lon})(area.m)`;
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
  const D = { mosques: [], pois: [], parks: [], res: [], places: [], signals: [], rabouts: [], fetchedAt: new Date().toISOString(), osmBase: j.osm3s?.timestamp_osm_base || null, gate, radiusKm };
  for (const e of j.elements) {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, t = e.tags || {};
    if (lat == null) continue;
    const o = { id: e.type[0] + e.id, lat, lon };
    if (t.amenity === 'place_of_worship') D.mosques.push({ ...o, name: nm(t) || 'مسجد بلا اسم في الخريطة' });
    else if (t.highway === 'traffic_signals') D.signals.push(o);
    else if (t.junction === 'roundabout') D.rabouts.push(o);
    else if (/^(residential|living_street)$/.test(t.highway || '')) D.res.push({ ...o, name: nm(t) });
    else if (t.place) D.places.push({ ...o, name: nm(t), kind: t.place });
    else if (t.leisure) D.parks.push({ ...o, name: nm(t), kind: t.leisure });
    else { const c = poiCat(t); if (c) D.pois.push({ ...o, cat: c, name: nm(t) }); }
  }
  return D;
}

export async function locateWorkplace(near) {
  const q = `[out:json][timeout:40];
nwr["name"~"Petroleum Development Oman|تنمية نفط عمان|تنمية نفط عُمان|^PDO",i](around:8000,${near.lat},${near.lon});
out center tags 30;`;
  const j = await overpass(q);
  return j.elements.map(e => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, name: nm(e.tags || {}), kind: Object.entries(e.tags || {}).filter(([k]) => /^(office|building|amenity|landuse|barrier|entrance|man_made)$/.test(k)).map(x => x.join('=')).join(' ') || e.type, id: e.type[0] + e.id })).filter(x => x.lat);
}

/* ---------- فهارس ---------- */
export function indexArea(D) {
  const I = {};
  for (const k of ['mosques', 'pois', 'parks', 'res', 'places', 'signals', 'rabouts']) {
    const g = new Grid(); for (const o of D[k]) g.add(o); I[k] = g;
  }
  return I;
}
export function placeName(I, lat, lon) {
  const c = I.places.near(lat, lon, 4000).filter(([o]) => o.name).sort((a, b) => a[1] - b[1]);
  const pref = c.find(([o]) => /suburb|neighbourhood|quarter/.test(o.kind) && o.name) || c[0];
  return pref ? pref[0].name : '';
}

/* ---------- المرحلة 2: ترشيح أولي (تقديري خطّي، يوضّح كذلك) ---------- */
export function preCandidates(D, I) {
  const out = [];
  for (const m of D.mosques) {
    const res = I.res.near(m.lat, m.lon, 250).length;
    const pois = I.pois.near(m.lat, m.lon, 450);
    const cats = new Set(pois.map(([p]) => p.cat));
    out.push({
      id: 'm' + m.id.slice(1) + m.id[0], kind: 'pocket', mosque: m, lat: m.lat, lon: m.lon,
      pre: { res, svc: pois.length, cats: cats.size, crow: dist(m.lat, m.lon, D.gate.lat, D.gate.lon) },
      nonRes: res < 3,
    });
  }
  return out;
}

/* ---------- OSRM ---------- */
export async function osrmTable(points, gate, dir = 'to') {
  // زمن القيادة الحر (بلا حركة مرور) — OSRM على بيانات OSM
  const out = new Array(points.length).fill(null), B = 80;
  for (let s = 0; s < points.length; s += B) {
    const chunk = points.slice(s, s + B);
    const coords = chunk.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).concat(`${gate.lon.toFixed(6)},${gate.lat.toFixed(6)}`).join(';');
    const idx = chunk.map((_, i) => i).join(';'), g = chunk.length;
    const qs = dir === 'to' ? `sources=${idx}&destinations=${g}` : `sources=${g}&destinations=${idx}`;
    const j = await getJSON(`${SOURCES.osrm}/table/v1/driving/${coords}?${qs}&annotations=duration,distance`);
    chunk.forEach((_, i) => {
      const t = dir === 'to' ? j.durations[i][0] : j.durations[0][i];
      const d = dir === 'to' ? j.distances?.[i]?.[0] : j.distances?.[0]?.[i];
      out[s + i] = t == null ? null : { t, d };
    });
    await sleep(350);
  }
  return out;
}
export async function osrmRoute(a, b) {
  const j = await getJSON(`${SOURCES.osrm}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&alternatives=3&steps=false`);
  return (j.routes || []).map(r => ({ t: r.duration, d: r.distance, line: r.geometry.coordinates.map(c => [c[1], c[0]]) }));
}

/* ---------- TomTom (تنبؤي مبني على أنماط تاريخية) ---------- */
export function nextWorkday(now = new Date()) {
  // التاريخ المحلي في مسقط (UTC+4)، أيام العمل الأحد–الخميس
  const m = new Date(now.getTime() + 4 * 3600e3);
  for (let i = 1; i <= 7; i++) {
    const d = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), m.getUTCDate() + i));
    if (d.getUTCDay() <= 4) return d.toISOString().slice(0, 10);
  }
}
function ttBase(tt) {
  if (tt.mode === 'proxy') return { base: tt.proxy.replace(/\/$/, '') + '/tomtom', k: '' };
  return { base: 'https://api.tomtom.com', k: '&key=' + encodeURIComponent(tt.key) };
}
export function ttReady(tt) { return tt && ((tt.mode === 'proxy' && tt.proxy) || (tt.mode === 'key' && tt.key)); }
export function ttTileUrl(tt) {
  if (!ttReady(tt)) return null;
  const { base, k } = ttBase(tt);
  return `${base}/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=256${k}`;
}
async function ttRoute(tt, a, b, when, extra = '') {
  const { base, k } = ttBase(tt);
  const url = `${base}/routing/1/calculateRoute/${a.lat},${a.lon}:${b.lat},${b.lon}/json?traffic=true&travelMode=car&routeType=fastest&computeTravelTimeFor=all&${when}${extra}${k}`;
  return getJSON(url, {}, 2);
}
const pts = r => r.legs.flatMap(l => l.points.map(p => [p.latitude, p.longitude]));
export async function tomtomCommute(tt, home, gate, f) {
  const day = nextWorkday(), tz = '%2B04:00';
  const at = hm => `${day}T${hm}:00${tz}`;
  const add = (hm, min) => { const [h, m] = hm.split(':').map(Number), x = h * 60 + m + min; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
  let arr;
  try { arr = await ttRoute(tt, home, gate, 'arriveAt=' + at(f.arriveBy), '&maxAlternatives=2'); }
  catch { arr = await ttRoute(tt, home, gate, 'arriveAt=' + at(f.arriveBy)); }
  const mA = await ttRoute(tt, home, gate, 'departAt=' + at(f.amStart), '&routeRepresentation=summaryOnly');
  const mB = await ttRoute(tt, home, gate, 'departAt=' + at(add(f.amStart, 30)), '&routeRepresentation=summaryOnly');
  const eA = await ttRoute(tt, gate, home, 'departAt=' + at(f.pmStart), '&maxAlternatives=2');
  const eB = await ttRoute(tt, gate, home, 'departAt=' + at(add(f.pmStart, 30)), '&routeRepresentation=summaryOnly');
  const S = x => x.routes[0].summary;
  const am = [S(arr), S(mA), S(mB)], pm = [S(eA), S(eB)];
  const tv = s => s.travelTimeInSeconds, nt = s => s.noTrafficTravelTimeInSeconds ?? null;
  const best = r => r.routes.map(x => ({ t: x.summary.travelTimeInSeconds, d: x.summary.lengthInMeters, line: pts(x) }));
  const amT = am.map(tv), pmT = pm.map(tv);
  const ntAM = nt(am[0]), ntPM = nt(pm[0]);
  return {
    day, src: 'TomTom', kind: 'predictive',
    amTypical: tv(am[0]), amWorst: Math.max(...amT), amFree: ntAM,
    pmTypical: tv(pm[0]), pmWorst: Math.max(...pmT), pmFree: ntPM,
    depart: arr.routes[0].summary.departureTime, arrive: arr.routes[0].summary.arrivalTime,
    ratio: Math.max(ntAM ? Math.max(...amT) / ntAM : 1, ntPM ? Math.max(...pmT) / ntPM : 1),
    spread: Math.max((Math.max(...amT) - Math.min(...amT)) / Math.min(...amT), (Math.max(...pmT) - Math.min(...pmT)) / Math.min(...pmT)),
    amRoutes: best(arr), pmRoutes: best(eA),
  };
}

/* ---------- شبكة المشي المحلية ---------- */
const NOWALK = /^(motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|bus_guideway|abandoned|platform|corridor)$/;
const BAR = /^(motorway|trunk)$/;
const PRIM = /^(primary)$/;
const LOCAL = /^(residential|living_street|unclassified|service)$/;
const COLLECT = /^(tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|trunk_link|motorway_link)$/;
export async function fetchGraph(lat, lon, r = 900) {
  const j = await overpass(`[out:json][timeout:60];way["highway"](around:${r},${lat},${lon});out body qt;>;out qt;`);
  const N = new Map(), W = [];
  for (const e of j.elements) if (e.type === 'node') N.set(e.id, { lat: e.lat, lon: e.lon, t: e.tags || {}, adj: [], bar: false, prim: false, local: false, coll: false, res: false, wn: [] });
  for (const e of j.elements) if (e.type === 'way') W.push(e);
  for (const w of W) {
    const h = w.tags?.highway || '', t = w.tags || {};
    const walk = !NOWALK.test(h) && t.foot !== 'no' && t.access !== 'no';
    const isPrim = PRIM.test(h);
    for (let i = 0; i < w.nodes.length; i++) {
      const n = N.get(w.nodes[i]); if (!n) continue;
      if (BAR.test(h)) n.bar = true;
      if (isPrim) n.prim = true;
      if (LOCAL.test(h)) n.local = true;
      if (COLLECT.test(h)) n.coll = true;
      if (/^(residential|living_street)$/.test(h)) { n.res = true; if (t.name || t['name:ar']) n.wn.push(nm(t)); }
      if (walk && i > 0) {
        const a = N.get(w.nodes[i - 1]); if (!a) continue;
        const d = dist(a.lat, a.lon, n.lat, n.lon);
        a.adj.push([w.nodes[i], d, isPrim]); n.adj.push([w.nodes[i - 1], d, isPrim]);
      }
    }
  }
  return { N, center: { lat, lon }, r, at: new Date().toISOString(), osmBase: j.osm3s?.timestamp_osm_base || null };
}
export function snap(G, lat, lon, max = 120) {
  let best = null, bd = max;
  for (const [id, n] of G.N) {
    if (!n.adj.length || n.bar) continue;
    const d = dist(lat, lon, n.lat, n.lon); if (d < bd) { bd = d; best = id; }
  }
  return best == null ? null : { id: best, d: bd };
}
// Dijkstra: التكلفة تشمل عقوبة عبور الطرق الرئيسية، والمسافة الفعلية تُحفظ منفصلة.
export function walk(G, src, maxCost) {
  const cost = new Map([[src, 0]]), len = new Map([[src, 0]]), cross = new Map([[src, 0]]), viaPrim = new Map([[src, false]]);
  const heap = [[0, src]], done = new Set();
  const push = x => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [c, u] = pop(); if (done.has(u)) continue; done.add(u);
    const nu = G.N.get(u);
    for (const [v, d, ePrim] of nu.adj) {
      const nv = G.N.get(v); if (!nv) continue;
      let pen = 0, x = 0;
      if (nv.bar && !(nv.t.highway === 'crossing' || nv.t.crossing)) continue; // طريق سريع/شرياني: لا عبور بلا معبر
      if (nv.bar) { pen += 40; x = 1; }
      if (u !== src && nu.prim && !ePrim && !viaPrim.get(u)) { pen += (nu.t.highway === 'crossing' || nu.t.crossing || nu.t.highway === 'traffic_signals') ? 25 : 60; x = 1; }
      const nc = c + d + pen; if (nc > maxCost) continue;
      if (nc < (cost.get(v) ?? Infinity)) { cost.set(v, nc); len.set(v, len.get(u) + d); cross.set(v, cross.get(u) + x); viaPrim.set(v, ePrim); push([nc, v]); }
    }
  }
  return { cost, len, cross };
}

/* ---------- التحليل الكامل لنقطة سكنية ---------- */
export async function analyzeHome(home, ctx, opts = {}) {
  const { D, I, f, tt, gate } = ctx;
  const G = opts.G || await fetchGraph(home.lat, home.lon, 900);
  const s = snap(G, home.lat, home.lon, 150);
  const A = { lat: home.lat, lon: home.lon, at: new Date().toISOString(), osmBase: G.osmBase, warn: [] };
  if (!s) { A.warn.push('لا توجد شبكة مشي معروفة قرب الموقع'); return A; }
  const W = walk(G, s.id, 1100);
  const netD = (lat, lon) => { const k = snap(G, lat, lon, 90); if (!k || !W.len.has(k.id)) return null; return { d: W.len.get(k.id) + k.d + s.d, c: W.cost.get(k.id) + k.d + s.d, x: W.cross.get(k.id) }; };
  // المسجد الأقرب فعليًا (شبكة المشي)
  let mos = null;
  for (const [m] of I.mosques.near(home.lat, home.lon, 600)) {
    const r = netD(m.lat, m.lon); if (!r) continue;
    if (!mos || r.c < mos.c) mos = { ...r, name: m.name, lat: m.lat, lon: m.lon, id: m.id };
  }
  A.mosque = mos ? { name: mos.name, lat: mos.lat, lon: mos.lon, d: Math.round(mos.d), min: Math.max(1, Math.round(mos.d / WALK_SPEED / 60)), cross: mos.x } : null;
  // الخدمات ضمن نطاق المشي
  const svc = [];
  for (const [p] of I.pois.near(home.lat, home.lon, 950)) {
    const r = netD(p.lat, p.lon); if (!r || r.d > 800) continue;
    svc.push({ cat: p.cat, name: p.name, d: Math.round(r.d), lat: p.lat, lon: p.lon });
  }
  A.svcAll = svc.sort((a, b) => a.d - b.d);
  A.parks = I.parks.near(home.lat, home.lon, 600).length;
  // قابلية المشي: كثافة التقاطعات القابلة للمشي ضمن 400م
  let inter = 0; for (const [id, n] of G.N) if (n.adj.length >= 3 && W.len.has(id) && W.len.get(id) <= 400) inter++;
  A.walkInter = inter;
  // مداخل ومخارج: نقاط التقاء الشوارع المحلية بطرق تجميعية/رئيسية ضمن 700م
  const ent = [];
  for (const n of G.N.values()) if (n.local && n.coll && dist(home.lat, home.lon, n.lat, n.lon) <= 700) {
    if (!ent.some(e => dist(e.lat, e.lon, n.lat, n.lon) < 90)) ent.push({ lat: n.lat, lon: n.lon });
  }
  A.entries = ent.length; A.entryPts = ent;
  // اسم الشارع والمنطقة
  const names = {}; for (const [id, n] of G.N) if (n.res && W.len.get(id) <= 120) for (const x of n.wn) names[x] = (names[x] || 0) + 1;
  A.street = (Object.entries(names).sort((a, b) => b[1] - a[1])[0] || [])[0] || '';
  A.area = placeName(I, home.lat, home.lon);
  // القيادة
  try {
    const [go, back] = [await osrmRoute(home, gate), await osrmRoute(gate, home)];
    A.osrm = { go, back, at: new Date().toISOString() };
  } catch (e) { A.warn.push('تعذّر حساب المسار عبر OSRM: ' + e.message); }
  if (ttReady(tt)) {
    try { A.tt = await tomtomCommute(tt, home, gate, f); }
    catch (e) { A.warn.push('تعذّر جلب توقعات TomTom: ' + e.message); }
  }
  const mainLine = A.tt?.amRoutes?.[0]?.line || A.osrm?.go?.[0]?.line;
  if (mainLine) {
    const box = mainLine.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [90, 180, -90, -180]);
    const inBox = o => o.lat >= box[0] - .001 && o.lat <= box[2] + .001 && o.lon >= box[1] - .001 && o.lon <= box[3] + .001;
    A.signals = D.signals.filter(inBox).filter(o => nearLine([o.lat, o.lon], mainLine, 25)).length;
    A.rabouts = D.rabouts.filter(inBox).filter(o => nearLine([o.lat, o.lon], mainLine, 45)).length;
  }
  return A;
}

// جيب سكني حول مسجد: نطاق المشي حول المسجد ثم اختيار نقطة سكنية ممثِّلة
export async function analyzePocket(c, ctx) {
  const { f } = ctx, m = c.mosque;
  const G = await fetchGraph(m.lat, m.lon, 1000);
  const s = snap(G, m.lat, m.lon, 150);
  if (!s) return { warn: ['لا توجد شبكة مشي معروفة حول المسجد'], at: new Date().toISOString() };
  const W = walk(G, s.id, 400);
  const resNodes = [];
  for (const [id, n] of G.N) if (n.res && W.len.has(id)) resNodes.push({ id, lat: n.lat, lon: n.lon, d: W.len.get(id) + s.d });
  const inLim = resNodes.filter(x => x.d <= f.mosqueMax);
  const ring = inLim.length ? inLim : resNodes;
  if (!ring.length) return { warn: ['لا توجد شوارع سكنية ضمن مسافة مشي معقولة من المسجد'], noRes: true, at: new Date().toISOString() };
  const cy = ring.reduce((a, x) => a + x.lat, 0) / ring.length, cx = ring.reduce((a, x) => a + x.lon, 0) / ring.length;
  const target = ring.filter(x => x.d >= Math.min(...ring.map(r => r.d)) + 20);
  const pool = target.length ? target : ring;
  const rep = pool.sort((a, b) => dist(a.lat, a.lon, cy, cx) - dist(b.lat, b.lon, cy, cx))[0];
  let frontage = 0;
  for (const [id, n] of G.N) if (n.res && (W.len.get(id) ?? 1e9) + s.d <= f.mosqueMax) for (const [v, d] of n.adj) if (G.N.get(v)?.res && (W.len.get(v) ?? 1e9) + s.d <= f.mosqueMax) frontage += d / 2;
  const A = await analyzeHome({ lat: rep.lat, lon: rep.lon }, ctx, { G });
  A.pocket = { poly: hull(inLim.map(x => [x.lat, x.lon])), frontage: Math.round(frontage), homes: inLim.length };
  // المسجد المرجعي للجيب هو مسجد الترشيح إن كان الأقرب أو مساويًا
  return A;
}

/* ---------- التقييم ---------- */
export const svcIn = (A, f) => (A.svcAll || []).filter(x => x.d <= f.svcR);
const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
export function components(c, f) {
  const A = c.A, out = { mosque: null, commute: null, traffic: null, svc: null, vib: null }, val = {};
  if (A) {
    if (A.mosque) {
      val.walk = A.mosque.d;
      out.mosque = A.mosque.d <= f.mosqueMax ? clamp(100 - 40 * A.mosque.d / Math.max(f.mosqueMax, 1) - (A.mosque.cross ? 15 : 0)) : 0;
    } else if (A.mosque === null) out.mosque = 0;
    const am = A.tt?.amTypical ?? A.osrm?.go?.[0]?.t, pm = A.tt?.pmTypical ?? A.osrm?.back?.[0]?.t;
    const alts = A.tt ? (A.tt.amRoutes || []).filter(r => r.t <= A.tt.amRoutes[0].t * 1.25).length - 1
      : (A.osrm?.go || []).filter(r => r.t <= A.osrm.go[0].t * 1.25).length - 1;
    val.am = am; val.pm = pm; val.alts = Math.max(0, alts);
    if (am != null) {
      const sc = (t, max) => clamp(100 * (1 - (t / 60 - 6) / (max * 1.35 - 6)));
      out.commute = 0.45 * sc(am, f.maxAM) + 0.35 * sc(pm ?? am, f.maxPM) + 0.2 * [35, 75, 100][Math.min(2, val.alts)];
      if (A.entries != null) out.commute = clamp(out.commute + (A.entries >= 3 ? 4 : A.entries <= 1 ? -6 : 0));
    }
    if (A.tt) { val.ratio = A.tt.ratio; val.spread = A.tt.spread; out.traffic = clamp(100 - (A.tt.ratio - 1) * 160 - A.tt.spread * 100 - (A.signals || 0) * 0.8); }
    if (A.svcAll) {
      const it = svcIn(A, f);
      val.svc = it.length; val.cats = new Set(it.map(x => x.cat).filter(k => k !== 'other')).size;
      out.svc = clamp(55 * Math.min(1, val.svc / Math.max(f.minSvc * 2, 6)) + 45 * val.cats / 6);
    }
    if (A.svcAll && A.walkInter != null) {
      out.vib = clamp(35 * Math.min(1, svcIn(A, { svcR: 500 }).length / 25) + 20 * Math.min(1, A.walkInter / 25) + 20 * Math.min(1, (A.parks || 0) / 2) + 25 * Math.min(1, (A.entries || 0) / 4));
    }
  } else if (c.pre) { // تقدير أولي للترتيب فقط
    const am = c.free?.t; val.am = am;
    if (am != null) out.commute = clamp(100 * (1 - (am / 60 - 6) / (f.maxAM * 1.35 - 6)));
    out.svc = clamp(55 * Math.min(1, c.pre.svc / Math.max(f.minSvc * 2, 6)) + 45 * Math.min(6, c.pre.cats) / 6);
  }
  return { s: out, v: val };
}
export function score(c, f) {
  const { s, v } = components(c, f);
  const w = { mosque: f.wM, commute: f.wC, traffic: f.wT, svc: f.wS, vib: f.wV };
  let tw = 0, acc = 0, have = 0;
  for (const k in w) if (s[k] != null) { acc += s[k] * w[k]; tw += w[k]; have += w[k]; }
  const total = tw ? Math.round(acc / tw) : null;
  const all = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const fails = [], n = x => Number(x).toLocaleString('ar-OM');
  if (c.A) {
    if (!c.A.mosque) fails.push('لا يوجد مسجد ضمن مسافة مشي معروفة');
    else if (c.A.mosque.d > f.mosqueMax) fails.push(`المسجد على بعد ${n(c.A.mosque.d)} م (> ${n(f.mosqueMax)} م)`);
    if (v.am != null && v.am / 60 > f.maxAM) fails.push(`الذهاب ${n(Math.round(v.am / 60))} د (> ${n(f.maxAM)})`);
    if (v.pm != null && v.pm / 60 > f.maxPM) fails.push(`العودة ${n(Math.round(v.pm / 60))} د (> ${n(f.maxPM)})`);
    if (v.ratio != null && v.ratio > f.maxRatio) fails.push(`مؤشر الازدحام ×${v.ratio.toFixed(2)} (> ×${f.maxRatio})`);
    if (v.svc != null && v.svc < f.minSvc) fails.push(`${n(v.svc)} خدمات فقط ضمن ${n(f.svcR)} م`);
  }
  const conf = !c.A ? 'منخفضة' : (c.A.tt ? 'عالية' : 'متوسطة');
  const state = !c.A ? 'pending' : (fails.length ? 'fail' : 'ok');
  return { total, s, v, fails, conf, state, coverage: have / all };
}
export function grade(sc) {
  if (!sc || sc.state === 'pending' || sc.total == null) return { k: 'na', t: 'بيانات غير كافية', c: '#9aa0a6' };
  if (sc.state === 'fail' && sc.fails.some(x => x.includes('مسجد') || x.includes('المسجد'))) return { k: 'bad', t: 'غير مناسب', c: '#d93b30' };
  const t = sc.total - (sc.state === 'fail' ? 20 : 0);
  if (t >= 82) return { k: 'ex', t: 'ممتاز', c: '#0b6b3a' };
  if (t >= 70) return { k: 'vg', t: 'جيد جدًا', c: '#5fb86a' };
  if (t >= 56) return { k: 'av', t: 'متوسط', c: '#e8c42a' };
  if (t >= 42) return { k: 'wk', t: 'ضعيف', c: '#ee8a2c' };
  return { k: 'bad', t: 'غير مناسب', c: '#d93b30' };
}

/* ---------- قراءة رابط Google Maps ---------- */
export function parseGmaps(s) {
  s = decodeURIComponent((s || '').trim());
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|destination|ll|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^(-?\d+\.\d+)\s*[, ]\s*(-?\d+\.\d+)$/];
  for (const p of pats) { const m = s.match(p); if (m) { const lat = +m[1], lon = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }; } }
  if (/goo\.gl|maps\.app/.test(s)) return { short: true };
  return null;
}
