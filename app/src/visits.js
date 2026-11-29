// Visit log for the home page (time, city, device, link tag). No IP address is stored.
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
let ready = null;

function init(db) {
  if (!ready) {
    ready = db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, city TEXT, region TEXT, country TEXT, device TEXT, inapp INTEGER, src TEXT)'),
      db.prepare('CREATE INDEX IF NOT EXISTS visits_at ON visits (at)'),
    ]).catch(e => { ready = null; throw e; });
  }
  return ready;
}

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|curl|wget|headless|python|go-http|monitor|uptime|lighthouse/i;
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

// Call on a page view. Never throws, so it can never break the page.
export async function logVisit(request, env, url) {
  try {
    if (request.method !== 'GET') return;
    const ua = request.headers.get('user-agent') || '';
    if (!ua || BOT.test(ua)) return;
    const cf = request.cf || {};
    const device = /ipad/i.test(ua) ? 'iPad' : /iphone|ipod/i.test(ua) ? 'iPhone' : /android/i.test(ua) ? 'Android' : /windows|macintosh|linux|cros/i.test(ua) ? 'Desktop' : 'Other';
    const inapp = /instagram/i.test(ua) ? 1 : 0;
    let src = clip(url.searchParams.get('src'), 30).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!src) src = /instagram/i.test(request.headers.get('referer') || '') ? 'instagram' : 'direct';
    await init(env.DB);
    await env.DB.prepare('INSERT INTO visits (at, city, region, country, device, inapp, src) VALUES (?,?,?,?,?,?,?)')
      .bind(Date.now(), clip(cf.city, 60), clip(cf.region, 60), clip(cf.country, 2), device, inapp, src).run();
    if (Math.random() < 0.05) {
      await env.DB.prepare('DELETE FROM visits WHERE at < ?').bind(Date.now() - 90 * 864e5).run();
    }
  } catch (e) { /* ignore */ }
}

const csvCell = v => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};

export async function handleVisits(request, env, admin, p, getSession) {
  if (p !== '/api/admin/visits' && p !== '/api/admin/visits.csv') return null;
  if (request.method !== 'GET') return J({ error: 'Not found.' }, 404);
  const s = await getSession(request, env);
  if (!(s && s.admin === 1 && s.email === admin)) return J({ error: 'Not allowed.' }, 403);
  await init(env.DB);
  if (p === '/api/admin/visits') {
    const { results } = await env.DB.prepare('SELECT at, city, region, country, device, inapp, src FROM visits WHERE at > ? ORDER BY at DESC LIMIT 1000')
      .bind(Date.now() - 30 * 864e5).all();
    return J({ items: results });
  }
  const { results } = await env.DB.prepare('SELECT at, city, region, country, device, inapp, src FROM visits ORDER BY at DESC LIMIT 20000').all();
  const lines = ['time_utc,city,region,country,device,in_instagram_app,link_tag'];
  results.forEach(r => lines.push([new Date(r.at).toISOString(), r.city, r.region, r.country, r.device, r.inapp ? 'yes' : 'no', r.src].map(csvCell).join(',')));
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="visits.csv"', 'cache-control': 'no-store' } });
}
