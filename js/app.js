import * as E from './engine.js';
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ar = n => n == null ? '—' : Number(n).toLocaleString('ar-OM');
const mins = s => s == null ? '—' : `${ar(Math.round(s / 60))} د`;
const hrs = h => h == null ? '—' : `${ar(Math.round(h))} س`;
const clock = iso => { if (!iso) return '—'; const m = String(iso).match(/T(\d\d):(\d\d)/); return m ? `${ar(+m[1])}:${m[2].replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d])}` : '—'; };
const fmtDate = iso => iso ? new Date(iso).toLocaleString('ar-OM', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

/* ---------- الحالة والإعدادات ---------- */
const DEF = {
  gate: { lat: 23.63917, lon: 58.50948, src: 'افتراضي (منطقة ميناء الفحل — GeoNames)', ok: false },
  radiusKm: 25, deepN: 30, workdays: 230, theme: 'auto',
  tt: { mode: 'none', key: '', proxy: '' },
  f: { mosqueMax: 200, maxAM: 30, maxPM: 35, maxRatio: 1.6, svcR: 500, minSvc: 5, arriveBy: '06:50', amStart: '06:00', pmStart: '16:00', wM: 30, wC: 25, wT: 25, wS: 15, wV: 5 },
};
const LS = { get(k, d) { try { const v = localStorage.getItem('wtl.' + k); return v ? JSON.parse(v) : d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('wtl.' + k, JSON.stringify(v)); } catch {} } };
const saved = LS.get('settings', {});
const S = { ...DEF, ...saved, f: { ...DEF.f, ...(saved.f || {}) }, tt: { ...DEF.tt, ...(saved.tt || {}) }, gate: { ...DEF.gate, ...(saved.gate || {}) } };
const save = () => LS.set('settings', { gate: S.gate, radiusKm: S.radiusKm, deepN: S.deepN, workdays: S.workdays, theme: S.theme, tt: S.tt, f: S.f });
let favs = LS.get('favs', []), cmp = LS.get('cmp', []);
const st = { D: null, I: null, cands: [], by: new Map(), sel: null, busy: false, queue: [], tab: 'sum', picking: null };

const idb = (() => {
  let p; const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('wtl', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (m, f) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('kv', m), q = f(t.objectStore('kv')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); };
  return { get: k => tx('readonly', s => s.get(k)).catch(() => undefined), set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(() => {}), clear: () => tx('readwrite', s => s.clear()).catch(() => {}) };
})();

/* ---------- السمة ---------- */
const mq = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => S.theme === 'dark' || (S.theme === 'auto' && mq.matches);
function applyTheme() { if (S.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = S.theme; setBase(); }
$('#bTheme').onclick = () => { S.theme = isDark() ? 'light' : 'dark'; save(); applyTheme(); };
mq.addEventListener?.('change', applyTheme);

/* ---------- الخريطة ---------- */
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([S.gate.lat, S.gate.lon], 12);
L.control.zoom({ position: innerWidth < 900 ? 'topright' : 'bottomleft' }).addTo(map);
const cv = L.canvas({ padding: 0.3 });
let base;
function setBase() {
  if (base) map.removeLayer(base);
  base = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'basemap', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  base.bringToBack();
}
const LAY = {
  heat: ['خريطة الملاءمة', true], cands: ['المواقع المرشحة', true], walk: ['نطاقات المشي للمساجد', true], mosques: ['المساجد', false],
  shops: ['المحلات التجارية', false], traffic: ['الازدحام المروري (TomTom)', false], roads: ['الطرق الرئيسية', false], alts: ['المسارات البديلة', true], work: ['موقع العمل', true],
};
const lay = {}, layOn = LS.get('layers', Object.fromEntries(Object.entries(LAY).map(([k, v]) => [k, v[1]])));
for (const k in LAY) lay[k] = L.layerGroup();
const selG = L.layerGroup().addTo(map);
function renderLayBox() {
  $('#layBox').innerHTML = Object.entries(LAY).map(([k, [t]]) => `<label><input type="checkbox" data-l="${k}" ${layOn[k] ? 'checked' : ''}>${t}</label>`).join('') +
    `<div class="legend">${[['#0b6b3a', 'ممتاز'], ['#2fa84f', 'جيد جدًا'], ['#e8c42a', 'متوسط'], ['#ee8a2c', 'ضعيف'], ['#d93b30', 'غير مناسب'], ['#9aa0a6', 'بيانات غير كافية']].map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>`;
}
renderLayBox();
$('#layBox').onchange = e => { const k = e.target.dataset.l; if (!k) return; layOn[k] = e.target.checked; LS.set('layers', layOn); syncLayers(); };
$('#layBtn').onclick = () => { const b = $('#layBox'); b.classList.toggle('on'); $('#layBtn').setAttribute('aria-expanded', b.classList.contains('on')); };
function syncLayers() {
  for (const k in lay) { if (layOn[k] && !map.hasLayer(lay[k])) lay[k].addTo(map); if (!layOn[k] && map.hasLayer(lay[k])) map.removeLayer(lay[k]); }
  if (layOn.traffic) drawTraffic(); if (layOn.roads) drawRoads(); if (layOn.mosques) drawMosques(); if (layOn.shops) drawShops();
  if (st.sel) drawSel(st.sel);
}

/* ---------- الحالة/التقدّم ---------- */
let stT;
function status(t, p) {
  const s = $('#status'); clearTimeout(stT);
  if (t) { s.textContent = t; s.classList.add('on'); } else s.classList.remove('on');
  $('#prog i').style.width = p == null ? '0' : Math.round(p * 100) + '%';
  if (t && p == null) stT = setTimeout(() => s.classList.remove('on'), 6000);
}

/* ---------- البوابة ---------- */
const pinIcon = (txt, bg = '#14201c') => L.divIcon({ className: '', html: `<div class="pin" style="background:${bg}"><span>${txt}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
let gateM;
function drawGate() {
  lay.work.clearLayers();
  gateM = L.marker([S.gate.lat, S.gate.lon], { icon: pinIcon('PDO', '#0b6b3a'), draggable: true, title: 'بوابة الدخول إلى مقر PDO' }).addTo(lay.work)
    .bindPopup(`<b>مقر PDO — بوابة الدخول</b><br>${esc(S.gate.src)}<br><span class="num">${S.gate.lat.toFixed(5)}, ${S.gate.lon.toFixed(5)}</span><br>اسحب العلامة لتعديل البوابة.`);
  gateM.on('dragend', () => { const p = gateM.getLatLng(); setGate(p.lat, p.lng, 'معدّل يدويًا على الخريطة'); });
}
function setGate(lat, lon, src) {
  S.gate = { lat, lon, src, ok: true }; save(); drawGate();
  status('تم تحديث بوابة العمل — ستُعاد حسابات القيادة');
  for (const c of st.cands) { c.free = null; c.A = null; }
  idb.set('an', {}); idb.set('free', null);
  run(true);
}

/* ---------- البيانات ---------- */
const ctx = () => ({ D: st.D, I: st.I, f: S.f, tt: S.tt, gate: S.gate });
let anStore = {};
async function persist() { await idb.set('an', anStore); }

async function loadArea(force) {
  let D = force ? null : await idb.get('area');
  const stale = D && (Date.now() - new Date(D.fetchedAt) > 30 * 864e5 || D.radiusKm !== S.radiusKm || E.dist(D.gate.lat, D.gate.lon, S.gate.lat, S.gate.lon) > 3000);
  if (!D || stale) {
    status('جلب المساجد والمحلات والشوارع السكنية من OpenStreetMap…', 0.05);
    D = await E.fetchArea(S.gate, S.radiusKm, b => status(`جلب بيانات OpenStreetMap… ${ar((b / 1048576).toFixed(1))} م.ب`, Math.min(0.3, 0.05 + b / 4e7)));
    await idb.set('area', D);
  }
  D.gate = S.gate;
  st.D = D; st.I = E.indexArea(D);
}

function buildCands() {
  const pre = E.preCandidates(st.D, st.I).filter(c => !c.nonRes);
  const R = S.radiusKm * 1000;
  for (const c of pre) c.pr = 0.6 * (1 - Math.min(1, c.pre.crow / R)) + 0.25 * Math.min(1, c.pre.svc / 20) + 0.15 * Math.min(1, c.pre.cats / 6);
  pre.sort((a, b) => b.pr - a.pr);
  const custom = Object.values(anStore).filter(x => x.kind === 'point');
  st.cands = pre.concat(custom.map(x => ({ id: x.id, kind: 'point', lat: x.lat, lon: x.lon, label: x.label, A: x.A })));
  st.by = new Map(st.cands.map(c => [c.id, c]));
  for (const c of pre) if (anStore[c.id]) c.A = anStore[c.id].A;
}

async function freeFlow() {
  const cache = await idb.get('free');
  const top = st.cands.filter(c => c.kind === 'pocket').slice(0, 240);
  const need = top.filter(c => !cache?.[c.id]);
  const F = cache || {};
  if (need.length) {
    status(`حساب أزمنة القيادة (OSRM) لـ ${ar(need.length)} موقعًا مرشحًا…`, 0.35);
    try {
      const r = await E.osrmTable(need, S.gate, 'to');
      need.forEach((c, i) => { F[c.id] = r[i]; });
      await idb.set('free', F);
    } catch (e) { status('تعذّر الوصول إلى OSRM: ' + e.message); }
  }
  for (const c of st.cands) if (F[c.id]) c.free = F[c.id];
}

function rescore() {
  for (const c of st.cands) { c.sc = E.score(c, S.f); c.g = E.grade(c.sc); }
}
const ranked = () => st.cands.filter(c => c.A && c.sc.state === 'ok').sort((a, b) => b.sc.total - a.sc.total);
const label = c => {
  if (c.kind === 'point') return c.label || (c.A?.area ? `${c.A.area} — ${c.A.street || 'عقار محدد'}` : 'عقار محدد');
  const a = c.A?.area || E.placeName(st.I, c.lat, c.lon) || 'مسقط';
  return `${a} — ${c.A?.street || 'محيط ' + c.mosque.name}`;
};

async function analyze(c) {
  if (c.A || c.busy) return;
  c.busy = true;
  try {
    c.A = c.kind === 'pocket' ? await E.analyzePocket(c, ctx()) : await E.analyzeHome({ lat: c.lat, lon: c.lon }, ctx());
    anStore[c.id] = { id: c.id, kind: c.kind, lat: c.lat, lon: c.lon, label: c.label, A: c.A };
    persist();
  } catch (e) { c.err = e.message; }
  c.busy = false;
  c.sc = E.score(c, S.f); c.g = E.grade(c.sc);
}

async function deepRun() {
  if (st.busy) return; st.busy = true;
  try {
    for (;;) {
      let c = st.queue.shift();
      if (!c) {
        const done = st.cands.filter(x => x.kind === 'pocket' && x.A).length;
        if (done >= S.deepN) break;
        rescore();
        const chosen = st.cands.filter(x => x.kind === 'pocket' && x.A);
        const anyFree = st.cands.some(x => x.free);
        c = st.cands.filter(x => x.kind === 'pocket' && !x.A && !x.err && (x.free || !anyFree)).sort((a, b) => (b.sc.total ?? 0) - (a.sc.total ?? 0))
          .find(x => !chosen.some(y => E.dist(x.lat, x.lon, y.lat, y.lon) < 160));
        if (!c) break;
      }
      const n = st.cands.filter(x => x.kind === 'pocket' && x.A).length;
      status(`تحليل الجيب السكني ${ar(n + 1)} من ${ar(S.deepN)}: شبكة المشي، المسجد، الخدمات، المسارات${E.ttReady(S.tt) ? '، الازدحام' : ''}…`, 0.4 + 0.6 * n / S.deepN);
      await analyze(c);
      rescore(); render();
    }
  } finally { st.busy = false; status('اكتمل التحليل ✓'); render(); }
}

async function run(force) {
  try {
    if (!st.D || force) await loadArea(force === 'area');
    anStore = (await idb.get('an')) || {};
    buildCands();
    await freeFlow();
    rescore(); render(); fitView();
    deepRun();
  } catch (e) {
    status(null);
    $('#body').innerHTML = `<div class="note warn"><b>تعذّر تحميل البيانات.</b><br>${esc(e.message)}<br>تحقق من اتصال الإنترنت ثم أعد المحاولة. خوادم Overpass العامة قد تكون مشغولة أحيانًا.</div><button class="btn p" id="retry">إعادة المحاولة</button>`;
    $('#retry').onclick = () => run(true);
  }
}

/* ---------- الرسم ---------- */
function fitView() {
  const r = ranked().slice(0, 10);
  if (r.length) map.fitBounds(L.latLngBounds(r.map(c => [c.lat, c.lon]).concat([[S.gate.lat, S.gate.lon]])).pad(0.15), { paddingBottomRight: [0, innerWidth < 900 ? innerHeight * 0.46 : 0] });
}
// نصف قطر الهالة: ٤٢٠ م فعلية عند التكبير، ولا يقل عن ٢٦ بكسل عند عرض المدينة كاملة
const haloPx = () => Math.max(26, 420 / (40075016.686 * Math.cos(S.gate.lat * Math.PI / 180) / 2 ** (map.getZoom() + 8)));
map.on('zoomend', () => { const r = haloPx(); lay.heat.eachLayer(l => l.setRadius && l.setRadius(r)); });
function drawHeat() {
  lay.heat.clearLayers();
  const cell = 0.0045, cells = new Map();
  for (const c of st.cands) {
    if (c.kind !== 'pocket' && !c.A) continue;
    const k = Math.floor(c.lat / cell) + ':' + Math.floor(c.lon / cell), x = cells.get(k);
    const v = c.A ? (c.sc.state === 'ok' ? c.sc.total : -1) : -2;
    if (!x || v > x.v) cells.set(k, { v, c });
  }
  for (const [k, { c }] of cells) {
    const [i, j] = k.split(':').map(Number);
    if (!c.A) { L.rectangle([[i * cell, j * cell], [(i + 1) * cell, (j + 1) * cell]], { renderer: cv, stroke: false, fillColor: c.g.c, fillOpacity: 0.12, interactive: false }).addTo(lay.heat); continue; }
    // هالة واضحة حول كل موقع محلَّل: تظهر من مستوى المدينة كاملة
    L.circleMarker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { renderer: cv, radius: haloPx(), color: c.g.c, weight: 2, opacity: 0.9, fillColor: c.g.c, fillOpacity: c.sc.state === 'ok' ? 0.45 : 0.25 })
      .on('click', () => select(c)).addTo(lay.heat);
  }
}
function drawCands() {
  lay.cands.clearLayers(); lay.walk.clearLayers();
  const top = ranked().slice(0, 10);
  for (const c of st.cands) {
    if (!c.A) { if (c.kind === 'pocket' && c.free) L.circleMarker([c.lat, c.lon], { renderer: cv, radius: 3, color: '#9aa0a6', weight: 1, fillOpacity: 0.6 }).on('click', () => select(c)).addTo(lay.cands); continue; }
    const r = top.indexOf(c);
    if (c.A.pocket?.poly?.length > 2) L.polygon(c.A.pocket.poly, { renderer: cv, color: c.g.c, weight: 2.5, fillOpacity: 0.45 }).on('click', () => select(c)).addTo(lay.walk);
    if (r >= 0) L.marker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { icon: L.divIcon({ className: '', html: `<div class="rank" style="background:${c.g.c}">${ar(r + 1)}</div>`, iconSize: [30, 30] }), zIndexOffset: 500 - r }).on('click', () => select(c)).addTo(lay.cands);
    else L.circleMarker([c.A.lat ?? c.lat, c.A.lon ?? c.lon], { renderer: cv, radius: 9, color: '#fff', weight: 2.5, fillColor: c.g.c, fillOpacity: 1 }).on('click', () => select(c)).addTo(lay.cands);
  }
}
let mosDone = false, shopDone = false;
function drawMosques() {
  if (mosDone || !st.D) return; mosDone = true;
  for (const m of st.D.mosques) L.circleMarker([m.lat, m.lon], { renderer: cv, radius: 4, color: '#0b6b3a', weight: 1, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(esc(m.name)).addTo(lay.mosques);
}
const CATC = { grocery: '#2a7de1', food: '#e0662f', bakery: '#b07a2a', pharmacy: '#16a37f', laundry: '#7b5cd6', barber: '#d14b8f', other: '#8a8f94' };
function drawShops() {
  if (shopDone || !st.D) return; shopDone = true;
  for (const p of st.D.pois) L.circleMarker([p.lat, p.lon], { renderer: cv, radius: 2.5, stroke: false, fillColor: CATC[p.cat], fillOpacity: 0.85 }).bindTooltip(esc(`${E.CATS[p.cat]}${p.name ? ' · ' + p.name : ''}`)).addTo(lay.shops);
}
let trafDone = null;
function drawTraffic() {
  const u = E.ttTileUrl(S.tt);
  if (!u) { if (layOn.traffic) status('طبقة الازدحام تحتاج إعداد TomTom (الإعدادات)'); return; }
  if (trafDone === u) return; trafDone = u; lay.traffic.clearLayers();
  L.tileLayer(u, { maxZoom: 18, opacity: 0.8, attribution: 'حركة المرور © TomTom' }).addTo(lay.traffic);
}
let roadsDone = false;
async function drawRoads() {
  if (roadsDone) return; roadsDone = true;
  let R = await idb.get('roads');
  if (!R) {
    try {
      status('جلب الطرق الرئيسية من OpenStreetMap…');
      const j = await E.overpass(`[out:json][timeout:90];way["highway"~"^(motorway|trunk|primary)$"](around:${S.radiusKm * 1000},${S.gate.lat},${S.gate.lon});out geom qt;`);
      R = j.elements.filter(e => e.geometry).map(e => ({ h: e.tags.highway, g: e.geometry.map(p => [+p.lat.toFixed(5), +p.lon.toFixed(5)]) }));
      idb.set('roads', R); status(null);
    } catch (e) { roadsDone = false; status('تعذّر جلب الطرق: ' + e.message); return; }
  }
  for (const r of R) L.polyline(r.g, { renderer: cv, color: r.h === 'primary' ? '#c99a2e' : '#8a5a00', weight: r.h === 'primary' ? 2 : 3.5, opacity: 0.75, interactive: false }).addTo(lay.roads);
}
function drawSel(c) {
  selG.clearLayers(); if (!c?.A) return;
  const A = c.A, h = [A.lat, A.lon];
  const routes = A.tt?.amRoutes || A.osrm?.go || [];
  routes.slice(1).forEach(r => layOn.alts && L.polyline(r.line, { color: '#7a8a85', weight: 4, dashArray: '6 8', opacity: 0.9 }).bindTooltip(`مسار بديل · ${mins(r.t)}`).addTo(selG));
  if (routes[0]) L.polyline(routes[0].line, { color: '#0b6b3a', weight: 6, opacity: 0.9 }).bindTooltip(`المسار الرئيسي · ${mins(routes[0].t)}`).addTo(selG);
  if (A.pocket?.poly?.length > 2) L.polygon(A.pocket.poly, { color: '#0b6b3a', weight: 3, fillOpacity: 0.12 }).addTo(selG);
  for (const s of E.svcIn(A, S.f)) L.circleMarker([s.lat, s.lon], { radius: 4, stroke: false, fillColor: CATC[s.cat], fillOpacity: 1 }).bindTooltip(esc(`${E.CATS[s.cat]}${s.name ? ' · ' + s.name : ''} · ${s.d} م`)).addTo(selG);
  for (const e of A.entryPts || []) L.circleMarker([e.lat, e.lon], { radius: 5, color: '#14201c', weight: 2, fillColor: '#c99a2e', fillOpacity: 1 }).bindTooltip('مدخل/مخرج إلى طريق تجميعي').addTo(selG);
  if (A.mosque) { L.polyline([h, [A.mosque.lat, A.mosque.lon]], { color: '#0b6b3a', weight: 2, dashArray: '2 5' }).addTo(selG); L.marker([A.mosque.lat, A.mosque.lon], { icon: pinIcon('م', '#0b6b3a') }).bindTooltip(esc(A.mosque.name)).addTo(selG); }
  L.marker(h, { icon: pinIcon('⌂', c.g.c), zIndexOffset: 1000 }).addTo(selG);
}

/* ---------- النصوص التحليلية ---------- */
function median(a) { const s = a.filter(x => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; }
function prosCons(c) {
  const A = c.A, v = c.sc.v, p = [], n = [];
  if (!A) return { p, n };
  if (A.mosque) (A.mosque.d <= S.f.mosqueMax ? p : n).push(`مسجد «${A.mosque.name}» على بعد ${ar(A.mosque.d)} م مشيًا (${ar(A.mosque.min)} د)`);
  if (A.mosque?.cross) n.push('الطريق إلى المسجد يعبر طريقًا رئيسيًا');
  if (v.am != null) (v.am / 60 <= S.f.maxAM * 0.7 ? p : v.am / 60 > S.f.maxAM ? n : []).push(`الذهاب للعمل ${mins(v.am)}`);
  if (A.tt) { if (A.tt.ratio <= 1.2) p.push(`ازدحام خفيف وقت الذروة (×${A.tt.ratio.toFixed(2)})`); else if (A.tt.ratio >= 1.45) n.push(`ازدحام ملحوظ وقت الذروة (×${A.tt.ratio.toFixed(2)} من الزمن الحر)`); if (A.tt.spread > 0.2) n.push('زمن الرحلة يتغير كثيرًا حسب وقت الخروج'); }
  if (v.alts >= 2) p.push(`${ar(v.alts)} مسارات بديلة عملية للعمل`); else if (v.alts === 0) n.push('لا يوجد مسار بديل قريب في الزمن');
  if (v.svc != null) (v.svc >= Math.max(10, S.f.minSvc * 2) ? p : v.svc < S.f.minSvc ? n : []).push(`${ar(v.svc)} خدمة تجارية ضمن ${ar(S.f.svcR)} م مشيًا`);
  if (A.entries >= 3) p.push(`${ar(A.entries)} مداخل/مخارج للحي`); else if (A.entries != null && A.entries <= 1) n.push('مدخل واحد فقط أو أقل للحي');
  if (A.parks) p.push(`${ar(A.parks)} حديقة/ملعب ضمن ٦٠٠ م`);
  if (A.signals >= 6) n.push(`${ar(A.signals)} إشارات ضوئية على المسار`);
  return { p, n };
}
function why(c, pool) {
  const K = { mosque: 'قرب المسجد', commute: 'سهولة الوصول للعمل', traffic: 'انخفاض الازدحام', svc: 'وفرة الخدمات', vib: 'حيوية الحي' };
  const md = {}; for (const k in K) md[k] = median(pool.map(x => x.sc.s[k]));
  const d = Object.keys(K).filter(k => c.sc.s[k] != null && md[k] != null).map(k => [k, c.sc.s[k] - md[k]]).sort((a, b) => b[1] - a[1]);
  const good = d.filter(x => x[1] > 3).slice(0, 2).map(x => K[x[0]]);
  return good.length ? `يتفوّق في ${good.join(' و')} مقارنةً بوسيط المواقع المؤهلة` : 'متوازن في جميع المعايير دون تفوّق واضح';
}
const dayHrs = c => { const v = c.sc?.v; return v?.am != null ? (v.am + (v.pm ?? v.am)) / 3600 : null; };

/* ---------- اللوحة ---------- */
function setTab(t) { if (pState() === 0) setP(1); st.tab = t; st.sel = null; selG.clearLayers(); for (const b of $('#tabs').children) b.setAttribute('aria-selected', b.dataset.t === t); render(); }
$('#tabs').onclick = e => { const t = e.target.closest('[data-t]'); if (t) setTab(t.dataset.t); };
// الورقة السفلية: ثلاث حالات (مخفية، نصف، كاملة) بالسحب أو اللمس
const panel = $('#panel'), STATES = ['min', '', 'full'];
const pState = () => panel.classList.contains('min') ? 0 : panel.classList.contains('full') ? 2 : 1;
const setP = i => { panel.classList.remove('min', 'full'); if (STATES[i]) panel.classList.add(STATES[i]); setTimeout(() => map.invalidateSize(), 280); };
$('#grab').onclick = () => setP(pState() === 0 ? 1 : 0);
let dragY = null, dragH = 0;
const onStart = e => { if (innerWidth >= 900) return; dragY = e.touches[0].clientY; dragH = panel.getBoundingClientRect().height; panel.classList.add('drag'); };
const onMove = e => { if (dragY == null) return; const dy = e.touches[0].clientY - dragY; if (Math.abs(dy) > 6) { panel.style.height = Math.max(50, Math.min(innerHeight - 80, dragH - dy)) + 'px'; e.preventDefault(); } };
const onEnd = e => {
  if (dragY == null) return; const dy = e.changedTouches[0].clientY - dragY; dragY = null; panel.classList.remove('drag'); panel.style.height = '';
  if (Math.abs(dy) < 6) return;
  const h = dragH - dy, H = innerHeight;
  setP(h < H * 0.25 ? 0 : h > H * 0.7 ? 2 : 1);
};
for (const el of [$('#grab'), $('#tabs')]) { el.addEventListener('touchstart', onStart, { passive: true }); el.addEventListener('touchmove', onMove, { passive: false }); el.addEventListener('touchend', onEnd); }
function render() {
  $('#cmpN').textContent = ar(cmp.length);
  if (!st.D) return;
  drawHeat(); drawCands();
  if (st.sel) return renderCard(st.sel);
  ({ sum: renderSum, list: renderList, flt: renderFlt, fav: renderFav, src: renderSrc })[st.tab]();
}
const item = (c, i) => `<div class="it" data-id="${esc(c.id)}" tabindex="0"><div class="sc" style="background:${c.g.c}">${c.sc.total == null ? '؟' : ar(c.sc.total)}</div><div><b>${i != null ? ar(i + 1) + '. ' : ''}${esc(label(c))}</b><div class="mut">${c.A?.mosque ? `مسجد ${ar(c.A.mosque.d)} م · ` : ''}ذهاب ${mins(c.sc.v.am)} · ${c.sc.v.svc != null ? ar(c.sc.v.svc) + ' خدمة' : 'تقدير أولي'}</div></div><span class="mut sm">${c.g.t}</span></div>`;
function bindItems() { for (const el of document.querySelectorAll('.it[data-id],a[data-id],.hero[data-id]')) { el.onclick = () => select(st.by.get(el.dataset.id)); el.onkeydown = e => { if (e.key === 'Enter') el.click(); }; } }

function renderSum() {
  const Q = ranked(), done = st.cands.filter(c => c.kind === 'pocket' && c.A).length;
  if (!Q.length) { $('#body').innerHTML = `<h2>جارٍ البحث عن أفضل الجيوب السكنية</h2><p class="mut">تم تحليل ${ar(done)} من ${ar(S.deepN)} موقعًا بعمق. تظهر النتائج هنا تباعًا.</p>${ttNote()}`; return; }
  const best = Q[0], link = c => `<a data-id="${esc(c.id)}">${esc(label(c))}</a>`;
  const ms = [...Q].sort((a, b) => (b.sc.s.mosque + b.sc.s.svc) - (a.sc.s.mosque + a.sc.s.svc))[0];
  const fast = [...Q].filter(c => dayHrs(c) != null).sort((a, b) => dayHrs(a) - dayHrs(b))[0];
  const medH = median(Q.map(dayHrs));
  const saveY = fast && medH ? (medH - dayHrs(fast)) * S.workdays : null;
  const calm = Q.filter(c => c.sc.s.traffic != null).sort((a, b) => b.sc.s.traffic - a.sc.s.traffic)[0];
  $('#body').innerHTML = `
  <div class="hero" data-id="${esc(best.id)}"><div class="big num">${ar(best.sc.total)}</div><div><div class="mut sm">أفضل مكان للسكن الآن</div><b>${esc(label(best))}</b><div class="sm">${esc(why(best, Q))}</div></div></div>
  <div class="q"><h4>الأقرب للمساجد والخدمات</h4><p>${link(ms)} — مسجد على ${ar(ms.A.mosque?.d)} م و${ar(ms.sc.v.svc)} خدمة ضمن ${ar(S.f.svcR)} م.</p></div>
  <div class="q"><h4>يوفّر عليك وقت القيادة</h4><p>${fast ? `${link(fast)} — ${mins(fast.sc.v.am)} ذهابًا و${mins(fast.sc.v.pm)} عودة${saveY > 1 ? `، أي نحو <b>${hrs(saveY)}</b> أقل سنويًا من الموقع المتوسط بين المؤهلة` : ''}.` : '—'}</p></div>
  <div class="q"><h4>لتجنّب الازدحام المتكرر</h4><p>${calm ? `${link(calm)} — زمن الذروة ×${calm.A.tt.ratio.toFixed(2)} فقط من زمن الطريق الفارغ، وتباين ${ar(Math.round(calm.A.tt.spread * 100))}٪ بين أوقات الخروج.` : 'يتطلب بيانات ازدحام تنبؤية من TomTom. الأزمنة المعروضة حاليًا أزمنة طريق فارغ من OSRM.'}</p></div>
  ${ttNote()}
  <h3>أفضل ${ar(Math.min(10, Q.length))} تجمعات سكنية ولماذا</h3>
  ${Q.slice(0, 10).map((c, i) => item(c, i) + `<div class="sm mut" style="padding:0 58px 8px 4px">${esc(why(c, Q))}</div>`).join('')}
  <p class="sm mut">حُلّل ${ar(done)} جيبًا سكنيًا بعمق من أصل ${ar(st.cands.filter(c => c.kind === 'pocket').length)} مسجدًا في نطاق ${ar(S.radiusKm)} كم. ${st.busy ? 'التحليل مستمر…' : ''}</p>`;
  bindItems();
}
const ttNote = () => E.ttReady(S.tt) ? '' : `<div class="note warn">بيانات الازدحام التنبؤية غير مفعّلة، لذا معيار الازدحام (25٪) مستبعد من التقييم الآن وأزمنة القيادة تقديرية بلا حركة مرور. <button class="btn" id="goSet" style="min-height:34px;margin-top:6px">إعداد TomTom</button></div>`;
document.addEventListener('click', e => { if (e.target.id === 'goSet') openSettings(); });

function renderList() {
  const Q = ranked(), F = st.cands.filter(c => c.A && c.sc.state === 'fail'), P = st.cands.filter(c => c.kind === 'pocket' && !c.A && c.free);
  $('#body').innerHTML = `<h2>المواقع المؤهلة (${ar(Q.length)})</h2>${Q.map(item).join('') || '<p class="empty">لا توجد مواقع مؤهلة بعد بهذه المعايير.</p>'}
  <div class="row" style="margin:14px 0"><button class="btn p" id="more" ${st.busy ? 'disabled' : ''}>حلّل ٢٠ موقعًا إضافيًا</button><span class="sm mut">${ar(P.length)} موقعًا بانتظار التحليل</span></div>
  <details><summary class="mut" style="min-height:44px;display:flex;align-items:center">غير مؤهلة (${ar(F.length)})</summary>${F.map(c => item(c) + `<div class="fails" style="padding:0 58px 8px 4px">${c.sc.fails.map(esc).join(' · ')}</div>`).join('')}</details>`;
  $('#more').onclick = () => { S.deepN += 20; save(); deepRun(); renderList(); };
  bindItems();
}

const SL = [
  ['mosqueMax', 'أقصى مسافة مشي للمسجد', 100, 400, 10, 'م'], ['maxAM', 'أقصى مدة للذهاب', 10, 60, 1, 'د'], ['maxPM', 'أقصى مدة للعودة', 10, 70, 1, 'د'],
  ['maxRatio', 'الازدحام المقبول (زمن الذروة ÷ الزمن الحر)', 1.1, 2.5, 0.05, '×'], ['svcR', 'مسافة المشي للخدمات', 200, 800, 50, 'م'], ['minSvc', 'أقل عدد خدمات مطلوب', 0, 30, 1, ''],
];
const WL = [['wM', 'قرب المسجد'], ['wC', 'سهولة الوصول للعمل'], ['wT', 'الازدحام المروري'], ['wS', 'الخدمات التجارية'], ['wV', 'حيوية المنطقة']];
function renderFlt() {
  const f = S.f;
  $('#body').innerHTML = `<div class="fl"><h2>معايير البحث</h2><p class="sm mut">تتحدّث النتائج والخريطة فورًا.</p>
  ${SL.map(([k, t, a, b, s, u]) => `<label for="f_${k}">${t}<output id="o_${k}">${ar(f[k])} ${u}</output></label><input type="range" id="f_${k}" data-k="${k}" min="${a}" max="${b}" step="${s}" value="${f[k]}">`).join('')}
  <h3>الأهمية النسبية لكل معيار</h3>
  ${WL.map(([k, t]) => `<label for="f_${k}">${t}<output id="o_${k}">${ar(f[k])}٪</output></label><input type="range" id="f_${k}" data-k="${k}" min="0" max="50" step="1" value="${f[k]}">`).join('')}
  <p class="sm mut" id="wsum"></p>
  <h3>أوقات الذهاب والعودة</h3>
  <div class="two"><div><label for="f_arriveBy">الوصول قبل</label><input type="time" id="f_arriveBy" data-k="arriveBy" value="${f.arriveBy}"></div><div><label for="f_amStart">بداية ذروة الصباح</label><input type="time" id="f_amStart" data-k="amStart" value="${f.amStart}"></div></div>
  <label for="f_pmStart">الخروج من العمل</label><input type="time" id="f_pmStart" data-k="pmStart" value="${f.pmStart}">
  <div class="note">تغيير الأوقات يتطلب إعادة جلب توقعات الازدحام. <button class="btn" id="reTT" style="min-height:34px" ${E.ttReady(S.tt) ? '' : 'disabled'}>أعد حساب الازدحام للنتائج</button></div>
  <button class="btn" id="reset">استعادة الإعدادات الافتراضية</button></div>`;
  const ws = () => { const t = WL.reduce((a, [k]) => a + +f[k], 0); $('#wsum').textContent = `المجموع ${ar(t)}٪ — تُطبَّع الأوزان تلقائيًا.`; };
  ws();
  $('#body').oninput = e => {
    const k = e.target.dataset.k; if (!k) return;
    f[k] = e.target.type === 'range' ? +e.target.value : e.target.value;
    const o = $('#o_' + k); if (o) { const sl = SL.find(x => x[0] === k); o.textContent = sl ? `${ar(f[k])} ${sl[5]}` : `${ar(f[k])}٪`; }
    ws(); save(); rescore(); drawHeat(); drawCands();
  };
  $('#reTT').onclick = refreshTraffic;
  $('#reset').onclick = () => { S.f = { ...DEF.f }; save(); rescore(); render(); };
}
async function refreshTraffic() {
  if (!E.ttReady(S.tt)) return;
  const L2 = st.cands.filter(c => c.A?.lat);
  for (let i = 0; i < L2.length; i++) {
    const c = L2[i]; status(`تحديث توقعات الازدحام ${ar(i + 1)}/${ar(L2.length)}…`, (i + 1) / L2.length);
    try { c.A.tt = await E.tomtomCommute(S.tt, c.A, S.gate, S.f); anStore[c.id] = { ...(anStore[c.id] || { id: c.id, kind: c.kind, lat: c.lat, lon: c.lon }), A: c.A }; } catch (e) { c.A.warn = [...(c.A.warn || []), 'TomTom: ' + e.message]; }
  }
  persist(); rescore(); status('تم تحديث الازدحام ✓'); render();
}

function renderFav() {
  const F = favs.map(id => st.by.get(id)).filter(Boolean);
  $('#body').innerHTML = `<h2>المفضلة (${ar(F.length)})</h2>${F.map(c => item(c)).join('') || '<p class="empty">احفظ المواقع من بطاقة التقييم أو قيّم عقارًا محددًا.</p>'}
  <div class="row" style="margin-top:12px"><button class="btn p" id="evalF">تقييم عقار محدد</button>${F.length > 1 ? '<button class="btn" id="cmpF">قارن المفضلة</button>' : ''}</div>`;
  $('#evalF').onclick = openEval;
  if ($('#cmpF')) $('#cmpF').onclick = () => { cmp = favs.filter(id => st.by.get(id)?.A).slice(0, 5); LS.set('cmp', cmp); openCmp(); };
  bindItems();
}

function renderSrc() {
  const D = st.D, an = st.cands.filter(c => c.A), withTT = an.filter(c => c.A.tt);
  $('#body').innerHTML = `<h2>مصادر البيانات وموثوقيتها</h2>
  <table class="sm"><tbody>
  <tr><th>OpenStreetMap عبر Overpass</th><td>المساجد (${ar(D.mosques.length)})، المحلات والخدمات (${ar(D.pois.length)})، الحدائق (${ar(D.parks.length)})، الشوارع السكنية، الإشارات والدوّارات، وشبكة المشي التفصيلية.<br>لقطة البيانات: ${fmtDate(D.osmBase || D.fetchedAt)} · جُلبت: ${fmtDate(D.fetchedAt)}<br><span class="mut">موثوقية جيدة للمواقع؛ قد تنقص بعض المحلات الصغيرة أو المساجد غير المرسومة. ترخيص ODbL.</span></td></tr>
  <tr><th>OSRM (router.project-osrm.org)</th><td>أزمنة القيادة والمسارات البديلة على شبكة OSM <b>بلا حركة مرور</b> (زمن طريق فارغ). تُستخدم عند غياب TomTom.<br><span class="mut">خادم تجريبي عام مجاني، بلا ضمان توفر.</span></td></tr>
  <tr><th>TomTom Routing</th><td>${E.ttReady(S.tt) ? `مفعّل (${S.tt.mode === 'proxy' ? 'عبر وسيط آمن' : 'مفتاح محلي على هذا الجهاز'}). أزمنة <b>تنبؤية</b> ليوم العمل القادم (${E.nextWorkday()}) مبنية على أنماط السرعة التاريخية لكل وقت، لا بيانات لحظية. حُلّل بها ${ar(withTT.length)} موقعًا.` : 'غير مفعّل — معيار الازدحام مستبعد.'}<br><span class="mut">تغطية حركة المرور في عُمان مدعومة لدى TomTom. الباقة المجانية تكفي للاستخدام الشخصي.</span></td></tr>
  <tr><th>الخريطة الأساسية</th><td>خرائط OpenStreetMap الرسمية (بلا مفتاح). في الوضع الليلي تُعكس ألوانها داخل التطبيق.</td></tr>
  </tbody></table>
  <h3>ما لا يتوفر</h3><p class="sm">لا تتوفر مجانًا بيانات تاريخية مفصّلة لنقاط الاختناق في مسقط (منتج TomTom Traffic Stats مدفوع)، لذا تُقاس نقاط التأثير على المسار بعدد الإشارات والدوّارات من OSM، ويُعرض الازدحام الحالي كطبقة مرئية من TomTom. لا يُعرض أي رقم غير مستمد من هذه المصادر.</p>
  <h3>منهجية التقييم</h3><p class="sm">مسافة المسجد محسوبة على مسارات المشي الفعلية (Dijkstra على شبكة OSM) مع منع عبور الطرق السريعة إلا عند معبر، وعقوبة لعبور الطرق الرئيسية. الخدمات تُعد ضمن نطاق مشي فعلي. الموقع الذي لا يحقق شرط المسجد يُستبعد من المؤهلة. الدرجة = متوسط مرجّح للمعايير المتوفرة فقط، ومستوى الثقة ينخفض عند غياب أي مصدر.</p>
  <div class="row"><button class="btn" id="refresh">تحديث بيانات OSM</button><button class="btn" id="clr">مسح الذاكرة المؤقتة</button></div>`;
  $('#refresh').onclick = () => { mosDone = shopDone = false; lay.mosques.clearLayers(); lay.shops.clearLayers(); run('area'); };
  $('#clr').onclick = async () => { await idb.clear(); location.reload(); };
}

/* ---------- بطاقة الموقع ---------- */
async function select(c) {
  if (!c) return;
  st.sel = c; if (pState() === 0) setP(1);
  renderCard(c);
  map.panTo([c.A?.lat ?? c.lat, c.A?.lon ?? c.lon]);
  if (!c.A) { status('تحليل هذا الموقع…', 0.5); await analyze(c); status(c.err ? 'تعذّر التحليل: ' + c.err : 'تم ✓'); rescore(); render(); }
}
function renderCard(c) {
  const A = c.A, sc = c.sc, v = sc.v, g = c.g;
  drawSel(c);
  const head = `<button class="back" id="back">→ رجوع</button>`;
  if (!A) { $('#body').innerHTML = `${head}<div class="card"><h2>${esc(label(c))}</h2><p class="mut">${c.err ? 'تعذّر التحليل: ' + esc(c.err) : 'جارٍ تحليل شبكة المشي والمسجد والخدمات والمسارات…'}</p></div>`; $('#back').onclick = () => { st.sel = null; selG.clearLayers(); render(); }; return; }
  const { p, n } = prosCons(c), Q = ranked();
  const bars = [['mosque', 'المسجد', S.f.wM], ['commute', 'الوصول للعمل', S.f.wC], ['traffic', 'الازدحام', S.f.wT], ['svc', 'الخدمات', S.f.wS], ['vib', 'الحيوية', S.f.wV]];
  const vib = sc.s.vib == null ? '—' : sc.s.vib >= 70 ? 'عالية' : sc.s.vib >= 45 ? 'متوسطة' : 'منخفضة';
  const routes = A.tt?.amRoutes || A.osrm?.go || [];
  const gm = `https://www.google.com/maps/search/?api=1&query=${A.lat},${A.lon}`;
  const gr = `https://www.google.com/maps/dir/?api=1&origin=${A.lat},${A.lon}&destination=${S.gate.lat},${S.gate.lon}&travelmode=driving`;
  const isFav = favs.includes(c.id), inCmp = cmp.includes(c.id);
  const typ = A.tt ? `تنبؤي TomTom ليوم ${A.tt.day}` : 'زمن طريق فارغ (OSRM)';
  $('#body').innerHTML = `${head}<div class="card">
  <div class="row" style="justify-content:space-between;align-items:flex-start"><div style="flex:1"><h2>${esc(label(c))}</h2><div class="mut sm">${c.kind === 'pocket' ? `جيب سكني حول مسجد «${esc(c.mosque.name)}»${A.pocket ? ` · ${ar(A.pocket.frontage)} م من الشوارع السكنية ضمن ${ar(S.f.mosqueMax)} م` : ''}` : 'عقار محدد'}</div></div>
  <div class="sc" style="background:${g.c};width:64px;height:64px;font-size:24px;border-radius:16px">${sc.total == null ? '؟' : ar(sc.total)}</div></div>
  <div class="row sm" style="margin-top:6px"><span class="tag" style="background:${g.c};color:#fff">${g.t}</span><span class="tag">الثقة: ${sc.conf}</span><span class="tag">${typ}</span></div>
  ${sc.fails.length ? `<p class="fails">غير مؤهل: ${sc.fails.map(esc).join(' · ')}</p>` : ''}
  <div class="kpis">
   <div class="kpi"><small>أقرب مسجد مشيًا</small><b class="num">${A.mosque ? `${ar(A.mosque.d)} م · ${ar(A.mosque.min)} د` : 'لا يوجد'}</b><div class="sm">${esc(A.mosque?.name || '')}${A.mosque?.cross ? ' · يعبر طريقًا رئيسيًا' : ''}</div></div>
   <div class="kpi"><small>الذهاب صباحًا</small><b class="num">${mins(v.am)}</b><div class="sm mut">${A.tt ? `أسوأ حالة ${mins(A.tt.amWorst)} · فارغ ${mins(A.tt.amFree)}` : 'بلا حركة مرور'}</div></div>
   <div class="kpi"><small>العودة عصرًا</small><b class="num">${mins(v.pm)}</b><div class="sm mut">${A.tt ? `أسوأ حالة ${mins(A.tt.pmWorst)}` : 'بلا حركة مرور'}</div></div>
   <div class="kpi"><small>أفضل وقت للخروج</small><b class="num">${A.tt ? clock(A.tt.depart) : '—'}</b><div class="sm mut">${A.tt ? `للوصول ${clock(A.tt.arrive)} قبل ${esc(S.f.arriveBy)}` : 'يتطلب TomTom'}</div></div>
   <div class="kpi"><small>المسارات البديلة</small><b class="num">${ar(v.alts)}</b><div class="sm mut">ضمن ٢٥٪ من زمن الأفضل</div></div>
   <div class="kpi"><small>خدمات ضمن ${ar(S.f.svcR)} م مشيًا</small><b class="num">${ar(v.svc)}</b><div class="sm mut">${ar(v.cats)} من ٦ فئات</div></div>
   <div class="kpi"><small>حيوية المنطقة</small><b>${vib}</b><div class="sm mut">${ar(A.parks)} حدائق · ${ar(A.walkInter)} تقاطع مشي</div></div>
   <div class="kpi"><small>مداخل ومخارج الحي</small><b class="num">${ar(A.entries)}</b><div class="sm mut">${A.signals != null ? `${ar(A.signals)} إشارات · ${ar(A.rabouts)} دوّارات على المسار` : ''}</div></div>
  </div>
  <div class="bars">${bars.map(([k, t, w]) => `<div class="br"><span>${t} <span class="mut">${ar(w)}٪</span></span><div class="tr"><i style="width:${sc.s[k] ?? 0}%;background:${sc.s[k] == null ? 'transparent' : sc.s[k] >= 70 ? '#0b6b3a' : sc.s[k] >= 45 ? '#e8c42a' : '#d93b30'}"></i></div><span class="num">${sc.s[k] == null ? 'غ.م' : ar(Math.round(sc.s[k]))}</span></div>`).join('')}</div>
  <h3>سبب الترشيح</h3><p class="sm">${esc(Q.length ? why(c, Q) : '')}</p>
  <div class="pc"><div><h3>أبرز المميزات</h3><ul>${p.map(x => `<li>${esc(x)}</li>`).join('') || '<li class="mut">—</li>'}</ul></div><div><h3>أبرز العيوب</h3><ul>${n.map(x => `<li>${esc(x)}</li>`).join('') || '<li class="mut">—</li>'}</ul></div></div>
  ${routes.length ? `<h3>المسارات صباحًا</h3>${routes.map((r, i) => `<div class="sm">${i ? 'بديل ' + ar(i) : 'الرئيسي'}: <span class="num">${mins(r.t)} · ${ar((r.d / 1000).toFixed(1))} كم</span></div>`).join('')}` : ''}
  ${v.svc ? `<h3>الخدمات القريبة</h3><div>${Object.entries(E.CATS).map(([k, t]) => { const m = E.svcIn(A, S.f).filter(x => x.cat === k).length; return m ? `<span class="tag">${t}: ${ar(m)}</span>` : ''; }).join('')}</div>` : ''}
  ${(A.warn || []).length ? `<div class="note warn">${A.warn.map(esc).join('<br>')}</div>` : ''}
  <div class="row" style="margin-top:14px"><a class="btn p" href="${gr}" target="_blank" rel="noopener">المسار في Google Maps</a><a class="btn" href="${gm}" target="_blank" rel="noopener">الموقع</a></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="fav">${isFav ? '★ في المفضلة' : '☆ حفظ'}</button><button class="btn" id="cmpB">${inCmp ? '✓ في المقارنة' : '+ للمقارنة'}</button><button class="btn" id="re">إعادة التحليل</button></div>
  <p class="sm mut">بيانات OSM: ${fmtDate(A.osmBase)} · حُلّل: ${fmtDate(A.at)}</p></div>`;
  $('#back').onclick = () => { st.sel = null; selG.clearLayers(); render(); };
  $('#fav').onclick = () => { favs = isFav ? favs.filter(x => x !== c.id) : [...favs, c.id]; LS.set('favs', favs); renderCard(c); };
  $('#cmpB').onclick = () => { if (!inCmp && cmp.length >= 5) return status('الحد الأقصى خمسة مواقع للمقارنة'); cmp = inCmp ? cmp.filter(x => x !== c.id) : [...cmp, c.id]; LS.set('cmp', cmp); $('#cmpN').textContent = ar(cmp.length); renderCard(c); };
  $('#re').onclick = async () => { c.A = null; delete anStore[c.id]; await select(c); };
}

/* ---------- الحوارات ---------- */
const dlg = $('#dlg');
function openDlg(t, html) { $('#dlgT').textContent = t; $('#dlgB').innerHTML = html; if (!dlg.open) dlg.showModal(); }
$('#dlgX').onclick = () => dlg.close();
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

function openCmp() {
  const C = cmp.map(id => st.by.get(id)).filter(c => c?.A);
  if (C.length < 2) return openDlg('المقارنة', '<p class="empty">أضف موقعين على الأقل (حتى خمسة) من بطاقات التقييم باستخدام «+ للمقارنة».</p>');
  const rows = [
    ['التقييم الإجمالي', c => c.sc.total, x => ar(x), 1], ['مسافة المسجد', c => c.A.mosque?.d, x => ar(x) + ' م', -1], ['الذهاب', c => c.sc.v.am, mins, -1], ['العودة', c => c.sc.v.pm, mins, -1],
    ['أسوأ حالة صباحًا', c => c.A.tt?.amWorst, mins, -1], ['مؤشر الازدحام', c => c.A.tt?.ratio, x => '×' + x.toFixed(2), -1], ['الخدمات القريبة', c => c.sc.v.svc, ar, 1],
    ['الحيوية', c => c.sc.s.vib, x => ar(Math.round(x)), 1], ['المسارات البديلة', c => c.sc.v.alts, ar, 1], ['مداخل الحي', c => c.A.entries, ar, 1],
    ['ساعات القيادة شهريًا', c => dayHrs(c) && dayHrs(c) * S.workdays / 12, x => ar(x.toFixed(1)) + ' س', -1], ['ساعات القيادة سنويًا', c => dayHrs(c) && dayHrs(c) * S.workdays, x => ar(Math.round(x)) + ' س', -1],
  ];
  const body = rows.map(([t, fn, fm, dir]) => { const vals = C.map(fn), ok = vals.filter(x => x != null), b = ok.length ? (dir > 0 ? Math.max(...ok) : Math.min(...ok)) : null; return `<tr><th>${t}</th>${vals.map(x => `<td class="n ${x != null && x === b && ok.length > 1 ? 'win' : ''}">${x == null ? '—' : fm(x)}</td>`).join('')}</tr>`; }).join('');
  const H = C.map(c => ({ c, h: dayHrs(c) })).filter(x => x.h != null).sort((a, b) => a.h - b.h);
  const sav = H.length > 1 ? H.slice(1).map(x => `<li>اختيار <b>${esc(label(H[0].c))}</b> بدل ${esc(label(x.c))} يوفّر <b>${hrs((x.h - H[0].h) * S.workdays)}</b> سنويًا (${ar(Math.round((x.h - H[0].h) * 60))} دقيقة يوميًا).</li>`).join('') : '';
  openDlg('مقارنة المواقع', `<div class="row" style="margin-bottom:10px"><label for="wd">أيام العمل الفعلية في السنة</label><input class="fi" style="width:110px" type="number" id="wd" min="100" max="300" value="${S.workdays}"></div>
  <div class="scroll"><table><thead><tr><th></th>${C.map(c => `<th>${esc(label(c))} <button class="back" data-rm="${esc(c.id)}" aria-label="إزالة">✕</button></th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>
  <h3>الوقت الذي يمكنك توفيره</h3><ul class="sm">${sav || '<li>—</li>'}</ul><p class="sm mut">الساعات = (الذهاب + العودة) × أيام العمل. ${C.some(c => !c.A.tt) ? 'بعض المواقع بلا بيانات ازدحام فتُحسب بزمن الطريق الفارغ.' : 'محسوبة بالأزمنة التنبؤية لوقت الذروة.'}</p>`);
  $('#wd').onchange = e => { S.workdays = Math.max(1, +e.target.value || 230); save(); openCmp(); };
  for (const b of $('#dlgB').querySelectorAll('[data-rm]')) b.onclick = () => { cmp = cmp.filter(x => x !== b.dataset.rm); LS.set('cmp', cmp); $('#cmpN').textContent = ar(cmp.length); openCmp(); };
}
$('#bCmp').onclick = openCmp;

function openEval() {
  openDlg('تقييم عقار محدد', `<p class="sm">الصق رابط موقع العقار من Google Maps (الرابط الكامل الذي يحتوي على الإحداثيات)، أو إحداثيات مثل <span class="num">23.5880, 58.3829</span>، أو حدّده على الخريطة.</p>
  <div class="fl"><input type="url" id="gl" placeholder="https://www.google.com/maps/place/…@23.58,58.38,17z" dir="ltr"><label for="nm">اسم مختصر (اختياري)</label><input type="text" id="nm" placeholder="شقة الخوض ٦"></div>
  <p class="sm" id="ge"></p><div class="row"><button class="btn p" id="go">حلّل الموقع</button><button class="btn" id="pk">حدّد على الخريطة</button></div>`);
  const go = ll => { dlg.close(); evalPoint(ll, $('#nm')?.value); };
  $('#go').onclick = () => { const r = E.parseGmaps($('#gl').value); if (!r) return $('#ge').textContent = 'لم أتمكن من قراءة الإحداثيات من الرابط.'; if (r.short) return $('#ge').textContent = 'الروابط المختصرة (maps.app.goo.gl) لا يمكن فكّها من المتصفح: افتح الرابط ثم انسخ الرابط الكامل من شريط العنوان، أو اضغط مطوّلًا على الموقع في Google Maps وانسخ الإحداثيات.'; go(r); };
  $('#pk').onclick = () => { const n = $('#nm').value; dlg.close(); pick('اضغط على موقع العقار في الخريطة', ll => evalPoint(ll, n)); };
}
$('#bEval').onclick = openEval;
async function evalPoint(ll, name) {
  if (!st.D) return status('انتظر اكتمال تحميل البيانات');
  const id = 'p' + ll.lat.toFixed(5) + ',' + ll.lon.toFixed(5);
  let c = st.by.get(id);
  if (!c) { c = { id, kind: 'point', lat: ll.lat, lon: ll.lon, label: name || '' }; st.cands.push(c); st.by.set(id, c); c.sc = E.score(c, S.f); c.g = E.grade(c.sc); }
  if (!favs.includes(id)) { favs.push(id); LS.set('favs', favs); }
  await select(c);
}
function pick(txt, cb) { st.picking = cb; $('#pickTxt').textContent = txt; $('#pickHint').classList.add('on'); map.getContainer().style.cursor = 'crosshair'; }
const unpick = () => { st.picking = null; $('#pickHint').classList.remove('on'); map.getContainer().style.cursor = ''; };
$('#pickCancel').onclick = unpick;
map.on('click', e => { if (st.picking) { const cb = st.picking; unpick(); cb({ lat: e.latlng.lat, lon: e.latlng.lng }); } });

function openSettings() {
  const t = S.tt;
  openDlg('الإعدادات', `<div class="fl">
  <h3>مكان العمل: مقر PDO — ميناء الفحل</h3>
  <p class="sm">المصدر الحالي: ${esc(S.gate.src)}</p>
  <div class="two"><div><label for="glat">خط العرض</label><input type="number" step="0.00001" id="glat" value="${S.gate.lat}"></div><div><label for="glon">خط الطول</label><input type="number" step="0.00001" id="glon" value="${S.gate.lon}"></div></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="gsave">حفظ الإحداثيات</button><button class="btn" id="gpick">حدّد البوابة على الخريطة</button><button class="btn" id="gfind">ابحث عن PDO في OSM</button></div>
  <div id="gres" class="sm"></div>
  <h3>نطاق البحث</h3>
  <label for="rk">نصف القطر حول مكان العمل داخل محافظة مسقط<output>${ar(S.radiusKm)} كم</output></label><input type="range" id="rk" min="5" max="60" step="1" value="${S.radiusKm}">
  <label for="dn">عدد الجيوب التي تُحلَّل بعمق تلقائيًا<output>${ar(S.deepN)}</output></label><input type="range" id="dn" min="10" max="150" step="5" value="${S.deepN}">
  <h3>بيانات الازدحام التنبؤية (TomTom)</h3>
  <p class="sm mut">اختياري لكنه ضروري لمعيار الازدحام. أنشئ مفتاحًا مجانيًا من developer.tomtom.com ثم الصقه هنا. لا تحتاج رابط وسيط. يُحفظ المفتاح على هذا الجهاز فقط ولا يظهر في كود الموقع.</p>
  <label for="tm">طريقة الاتصال</label><select id="tm"><option value="none">غير مفعّل</option><option value="key">مفتاح TomTom على هذا الجهاز (الأسهل)</option><option value="proxy">وسيط Cloudflare (للمتقدمين)</option></select>
  <div id="wp"><label for="tp">رابط الوسيط</label><input type="url" id="tp" dir="ltr" placeholder="https://where-to-live-proxy.yourname.workers.dev" value="${esc(t.proxy)}"></div>
  <div id="wk"><label for="tk">مفتاح TomTom</label><input type="text" id="tk" dir="ltr" autocomplete="off" placeholder="الصق المفتاح هنا" value="${esc(t.key)}"></div>
  <div class="row" style="margin-top:10px"><button class="btn p" id="tsave">حفظ وتطبيق</button><span id="tres" class="sm"></span></div></div>`);
  $('#tm').value = t.mode === 'none' ? 'key' : t.mode;
  const tmSync = () => { const m = $('#tm').value; $('#wp').hidden = m !== 'proxy'; $('#wk').hidden = m !== 'key'; };
  $('#tm').onchange = tmSync; tmSync();
  $('#gsave').onclick = () => { dlg.close(); setGate(+$('#glat').value, +$('#glon').value, 'مُدخل يدويًا'); };
  $('#gpick').onclick = () => { dlg.close(); pick('اضغط على بوابة الدخول إلى مقر PDO', ll => setGate(ll.lat, ll.lon, 'محدد يدويًا على الخريطة')); };
  $('#gfind').onclick = async () => {
    $('#gres').textContent = 'جارٍ البحث في OpenStreetMap…';
    try {
      const r = await E.locateWorkplace(S.gate);
      $('#gres').innerHTML = r.length ? r.map((x, i) => `<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:6px 0"><span>${esc(x.name)} <span class="mut">${esc(x.kind)}</span></span><button class="btn" data-i="${i}" style="min-height:34px">اعتمد</button></div>`).join('') : 'لم تُعثر على عناصر باسم PDO قرب الموقع الحالي.';
      for (const b of $('#gres').querySelectorAll('[data-i]')) b.onclick = () => { const x = r[+b.dataset.i]; dlg.close(); setGate(x.lat, x.lon, `OSM: ${x.name} (${x.id}) — مركز العنصر، اسحب للبوابة الفعلية`); map.setView([x.lat, x.lon], 16); };
    } catch (e) { $('#gres').textContent = 'تعذّر البحث: ' + e.message; }
  };
  for (const id of ['rk', 'dn']) $('#' + id).oninput = e => e.target.previousElementSibling.querySelector('output').textContent = ar(e.target.value) + (id === 'rk' ? ' كم' : '');
  $('#tsave').onclick = async () => {
    const rk = +$('#rk').value, dn = +$('#dn').value, changed = rk !== S.radiusKm;
    S.radiusKm = rk; S.deepN = dn; let mode = $('#tm').value; const key = $('#tk').value.trim(), proxy = $('#tp').value.trim();
    if (mode === 'key' && !key) mode = 'none'; if (mode === 'proxy' && !proxy) mode = key ? 'key' : 'none';
    S.tt = { mode, proxy, key }; save();
    trafDone = null; if (layOn.traffic) drawTraffic();
    if (E.ttReady(S.tt)) {
      $('#tres').textContent = 'اختبار الاتصال…';
      try { await E.tomtomCommute(S.tt, { lat: 23.588, lon: 58.383 }, S.gate, S.f); $('#tres').textContent = 'TomTom يعمل ✓'; }
      catch (e) { $('#tres').textContent = 'فشل الاتصال بـ TomTom: ' + e.message; return; }
    }
    dlg.close();
    if (changed) { mosDone = shopDone = roadsDone = false; for (const k of ['mosques', 'shops', 'roads']) lay[k].clearLayers(); idb.set('roads', null); run('area'); }
    else if (E.ttReady(S.tt)) refreshTraffic(); else { rescore(); render(); deepRun(); }
  };
}
$('#bSet').onclick = openSettings;

/* ---------- البدء ---------- */
applyTheme(); drawGate(); syncLayers();
addEventListener('keydown', e => { if (e.key === 'Escape' && st.sel) { st.sel = null; selG.clearLayers(); render(); } });
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  let reloaded = false; // عند وصول نسخة جديدة: إعادة تحميل مرة واحدة لتطبيقها فورًا
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
}
run();
}
