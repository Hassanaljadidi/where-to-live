// يخزّن واجهة التطبيق ومربعات الخريطة للعمل السريع؛ بيانات التحليل تُحفظ في IndexedDB من التطبيق.
const V = 'wtl-v2';
const SHELL = ['./', 'index.html', 'js/app.bundle.js', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'wtl-tiles').map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) { // الشبكة أولًا ثم الذاكرة (لتصل التحديثات فورًا)
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
  } else if (/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/.test(u.host)) { // الذاكرة أولًا للمربعات والخطوط
    e.respondWith(caches.open('wtl-tiles').then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()); return r; })));
  }
  // طلبات Overpass/OSRM/TomTom تمرّ مباشرة دون تخزين هنا
});
