// وسيط Cloudflare Worker يحفظ مفتاح TomTom سرًّا على الخادم.
// الإعداد: wrangler secret put TOMTOM_KEY   ثم ضع ALLOWED_ORIGIN = رابط تطبيقك (مثل https://yourname.github.io)
// يمرّر فقط مسارات التوجيه ومربعات تدفق حركة المرور.
export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
    const ok = !allowed.length || allowed.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? (origin || '*') : 'null', 'Access-Control-Allow-Methods': 'GET', 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/tomtom/')) return new Response('Not found', { status: 404, headers: cors });
    const path = u.pathname.slice('/tomtom'.length);
    if (!/^\/(routing\/1\/calculateRoute\/|traffic\/map\/4\/tile\/flow\/)/.test(path)) return new Response('Forbidden path', { status: 403, headers: cors });
    // الصور (مربعات الخريطة) لا ترسل Origin؛ نسمح بها، ونقيد التوجيه بالأصل المسموح
    if (path.startsWith('/routing') && !ok) return new Response('Origin not allowed', { status: 403, headers: cors });
    u.searchParams.delete('key');
    const target = `https://api.tomtom.com${path}?${u.searchParams}&key=${env.TOMTOM_KEY}`;
    const r = await fetch(target, { cf: { cacheTtl: path.includes('/tile/') ? 120 : 600, cacheEverything: true } });
    const h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(r.body, { status: r.status, headers: h });
  },
};
