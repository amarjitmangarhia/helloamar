// Slide photos for the home page. Four fixed slots, stored in D1 (table slide_images).
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
let ready = null;

function init(db) {
  if (!ready) {
    ready = db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS slide_images (slot INTEGER PRIMARY KEY, mime TEXT, data TEXT, updated INTEGER)'),
      db.prepare('CREATE TABLE IF NOT EXISTS slide_captions (slot INTEGER PRIMARY KEY, text TEXT)'),
    ]).catch(e => { ready = null; throw e; });
  }
  return ready;
}

export async function handleSlides(request, env, admin, p, getSession) {
  const m = p.match(/^\/img\/slide\/([1-4])$/);
  const mine = m || p === '/api/admin/slides' || p === '/api/admin/slide' || p === '/api/admin/slide/remove' || p === '/api/slide-captions' || p === '/api/admin/slide/caption';
  if (!mine) return null;
  await init(env.DB);
  const s = await getSession(request, env);
  const isAdmin = !!s && s.admin === 1 && s.email === admin;
  const member = isAdmin || (!!s && s.status === 'approved');

  if (m) {
    if (!member) return new Response('Forbidden', { status: 403 });
    const r = await env.DB.prepare('SELECT mime, data, updated FROM slide_images WHERE slot = ?').bind(Number(m[1])).first();
    if (!r) return new Response('Not found', { status: 404 });
    const etag = '"' + r.updated + '"';
    const h = { etag, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: h });
    const bin = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
    return new Response(bin, { headers: { ...h, 'content-type': r.mime } });
  }

  if (p === '/api/slide-captions' && request.method !== 'POST') {
    if (!member) return J({ error: 'Not allowed.' }, 403);
    const { results } = await env.DB.prepare('SELECT slot, text FROM slide_captions ORDER BY slot').all();
    return J({ items: results });
  }

  if (!isAdmin) return J({ error: 'Not allowed.' }, 403);
  const post = request.method === 'POST';

  if (p === '/api/admin/slides' && !post) {
    const { results } = await env.DB.prepare('SELECT slot, updated FROM slide_images ORDER BY slot').all();
    const cr = await env.DB.prepare('SELECT slot, text FROM slide_captions').all();
    const captions = {}; cr.results.forEach(r => { captions[r.slot] = r.text; });
    return J({ items: results, captions });
  }
  if (p === '/api/admin/slide/caption' && post) {
    const b = await request.json().catch(() => ({}));
    const slot = Number(b.slot);
    if (![1, 2, 3, 4].includes(slot)) return J({ error: 'Bad slide.' }, 400);
    const text = String(b.text == null ? '' : b.text).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60);
    await env.DB.prepare('INSERT INTO slide_captions (slot, text) VALUES (?,?) ON CONFLICT(slot) DO UPDATE SET text = excluded.text').bind(slot, text).run();
    return J({ ok: true });
  }
  if (p === '/api/admin/slide' && post) {
    const b = await request.json().catch(() => ({}));
    const slot = Number(b.slot), mime = String(b.mime || ''), data = String(b.data || '');
    if (![1, 2, 3, 4].includes(slot)) return J({ error: 'Bad slide.' }, 400);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return J({ error: 'Use a JPG, PNG or WebP image.' }, 400);
    if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 1500000) return J({ error: 'Image is too large after shrinking.' }, 400);
    await env.DB.prepare('INSERT INTO slide_images (slot, mime, data, updated) VALUES (?,?,?,?) ON CONFLICT(slot) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated = excluded.updated')
      .bind(slot, mime, data, Date.now()).run();
    return J({ ok: true });
  }
  if (p === '/api/admin/slide/remove' && post) {
    const b = await request.json().catch(() => ({}));
    await env.DB.prepare('DELETE FROM slide_images WHERE slot = ?').bind(Number(b.slot)).run();
    return J({ ok: true });
  }
  return J({ error: 'Not found.' }, 404);
}
