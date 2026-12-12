import { ALLOWED, state, shifts, bakuDate, TZ_OFFSET, netKey, faceMatch, validDesc } from './logic.js';

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const err = (msg, s = 400) => json({ error: msg }, s);
const TYPES = ['in', 'break_start', 'break_end', 'out'];

function safeEq(a = '', b = '') {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function lastEvent(db, empId) {
  return db.prepare('SELECT type, ts FROM events WHERE emp_id=? ORDER BY ts DESC, id DESC LIMIT 1').bind(empId).first();
}

// İşçi: QR açarı + PIN. 10 dəqiqədə 8 səhv PIN → IP bloklanır.
async function employeeByPin(env, req, body) {
  if (!safeEq(String(body.q || ''), env.QR_TOKEN)) return [null, err('QR kod etibarsızdır. Qapıdakı QR-ı yenidən oxudun.', 403)];
  const ip = req.headers.get('cf-connecting-ip') || '?';
  // Yalnız məkanın Wi-Fi-ından (siyahı boşdursa, hələ qurulmayıb: məhdudiyyət yoxdur)
  const nets = (await env.DB.prepare('SELECT net FROM networks').all()).results;
  if (nets.length && !nets.some((n) => n.net === netKey(ip))) return [null, err('Yalnız iş yerinin Wi-Fi şəbəkəsindən qeyd etmək olar. Telefonda mobil interneti söndürüb məkanın Wi-Fi-ına qoşulun.', 403)];
  const since = Date.now() - 10 * 60e3;
  const { n } = await env.DB.prepare('SELECT COUNT(*) n FROM fails WHERE ip=? AND ts>?').bind(ip, since).first();
  if (n >= 8) return [null, err('Çox səhv cəhd. 10 dəqiqə sonra yenidən yoxlayın.', 429)];
  const pin = String(body.pin || '');
  const emp = /^\d{4}$/.test(pin) && await env.DB.prepare('SELECT id, name, role, face FROM employees WHERE pin=? AND active=1').bind(pin).first();
  const fail = async (msg, s) => {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO fails(ip, ts) VALUES(?, ?)').bind(ip, Date.now()),
      env.DB.prepare('DELETE FROM fails WHERE ts<?').bind(since),
    ]);
    return [null, err(msg, s)];
  };
  if (!emp) return fail('PIN tapılmadı', 404);
  emp.hasFace = !!emp.face;
  // Üz verilibsə yoxlanır; uyğunsuz üz də səhv cəhd sayılır (şəkillə təkrar-təkrar yoxlamanın qarşısı)
  emp.faceOk = emp.hasFace && body.face !== undefined && faceMatch(JSON.parse(emp.face), body.face);
  if (body.face !== undefined && !emp.faceOk) return fail('Üz təsdiqlənmədi. Kameraya düz baxın, üzünüz işıqlı olsun.', 403);
  return [emp, null];
}

async function newPin(db) {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.getRandomValues(new Uint16Array(1))[0] % 9000 + 1000);
    if (!await db.prepare('SELECT 1 FROM employees WHERE pin=?').bind(pin).first()) return pin;
  }
  throw new Error('Boş PIN tapılmadı');
}

const dayStart = (d) => Date.parse(d + 'T00:00:00Z') - TZ_OFFSET;

async function api(req, env, url) {
  const p = url.pathname, m = req.method;
  const body = m === 'POST' ? await req.json().catch(() => ({})) : {};

  if (p === '/api/who' && m === 'POST') {
    const [emp, e] = await employeeByPin(env, req, body); if (e) return e;
    const last = await lastEvent(env.DB, emp.id);
    const st = state(last?.type);
    // Üz təsdiqlənməyincə addımlar verilmir
    return json({ name: emp.name, role: emp.role, hasFace: emp.hasFace, faceOk: emp.faceOk, state: st, since: last?.ts ?? null, allowed: emp.faceOk ? ALLOWED[st] : [] });
  }
  if (p === '/api/punch' && m === 'POST') {
    const [emp, e] = await employeeByPin(env, req, body); if (e) return e;
    if (!emp.faceOk) return err(emp.hasFace ? 'Üz təsdiqi tələb olunur' : 'Üzünüz qeydiyyatda deyil. Rəhbərə müraciət edin.', 403);
    const last = await lastEvent(env.DB, emp.id);
    if (!ALLOWED[state(last?.type)].includes(body.type)) return err('Bu addım indi mümkün deyil', 409);
    const ts = Date.now();
    await env.DB.prepare('INSERT INTO events(emp_id, type, ts) VALUES(?, ?, ?)').bind(emp.id, body.type, ts).run();
    return json({ name: emp.name, type: body.type, ts });
  }

  // ---- Admin ----
  if (!p.startsWith('/api/admin/')) return err('Tapılmadı', 404);
  if (!safeEq(req.headers.get('x-admin') || '', env.ADMIN_KEY)) return err('Parol səhvdir', 401);
  const db = env.DB;

  if (p === '/api/admin/networks' && m === 'GET') {
    const { results } = await db.prepare('SELECT id, net, label FROM networks ORDER BY id').all();
    return json({ current: netKey(req.headers.get('cf-connecting-ip')), rows: results });
  }
  // Admin məkanın Wi-Fi-ında olarkən basır: serverin gördüyü ünvan + brauzerin tapdığı IPv4/IPv6 ünvanları
  if (p === '/api/admin/networks' && m === 'POST') {
    const keys = [...new Set([req.headers.get('cf-connecting-ip'), ...(body.extra || []).slice(0, 2)].map(netKey).filter(Boolean))];
    const label = String(body.label || '').trim().slice(0, 40);
    for (const k of keys) await db.prepare('INSERT OR IGNORE INTO networks(net, label, created_at) VALUES(?, ?, ?)').bind(k, label, Date.now()).run();
    return json({ added: keys });
  }
  const nm = p.match(/^\/api\/admin\/networks\/(\d+)\/delete$/);
  if (nm && m === 'POST') { await db.prepare('DELETE FROM networks WHERE id=?').bind(+nm[1]).run(); return json({ ok: true }); }

  if (p === '/api/admin/qr') return json({ url: `${url.origin}/?q=${env.QR_TOKEN}` });

  if (p === '/api/admin/employees' && m === 'GET') {
    const { results } = await db.prepare('SELECT id, name, role, pin, active, face IS NOT NULL hasFace FROM employees ORDER BY active DESC, name').all();
    return json(results);
  }
  if (p === '/api/admin/employees' && m === 'POST') {
    const name = String(body.name || '').trim().slice(0, 60), role = String(body.role || '').trim().slice(0, 40);
    if (!name) return err('Ad yazın');
    const pin = await newPin(db);
    const r = await db.prepare('INSERT INTO employees(name, role, pin, created_at) VALUES(?, ?, ?, ?) RETURNING id').bind(name, role, pin, Date.now()).first();
    return json({ id: r.id, name, role, pin, active: 1 });
  }
  // Üz nümunələri (admin işçinin üzünü çəkir) və ya silinməsi: { samples: [[128 rəqəm], ...] } | { clear: true }
  const fm = p.match(/^\/api\/admin\/employees\/(\d+)\/face$/);
  if (fm && m === 'POST') {
    const samples = body.clear ? null : body.samples;
    if (samples !== null && !(Array.isArray(samples) && samples.length >= 3 && samples.length <= 10 && samples.every(validDesc))) return err('Üz nümunələri səhvdir');
    await db.prepare('UPDATE employees SET face=? WHERE id=?').bind(samples && JSON.stringify(samples), +fm[1]).run();
    return json({ ok: true });
  }
  const em = p.match(/^\/api\/admin\/employees\/(\d+)$/);
  if (em && m === 'POST') {
    const id = +em[1];
    if (body.resetPin) await db.prepare('UPDATE employees SET pin=? WHERE id=?').bind(await newPin(db), id).run();
    if (body.active !== undefined) await db.prepare('UPDATE employees SET active=? WHERE id=?').bind(body.active ? 1 : 0, id).run();
    if (body.name) await db.prepare('UPDATE employees SET name=?, role=? WHERE id=?').bind(String(body.name).trim().slice(0, 60), String(body.role || '').trim().slice(0, 40), id).run();
    return json(await db.prepare('SELECT id, name, role, pin, active, face IS NOT NULL hasFace FROM employees WHERE id=?').bind(id).first());
  }

  if (p === '/api/admin/live') {
    const { results } = await db.prepare(`SELECT e.id, e.name, e.role, ev.type, ev.ts FROM employees e
      LEFT JOIN events ev ON ev.id = (SELECT id FROM events WHERE emp_id=e.id ORDER BY ts DESC, id DESC LIMIT 1)
      WHERE e.active=1 ORDER BY e.name`).all();
    return json({ now: Date.now(), today: bakuDate(Date.now()), rows: results.map((r) => ({ ...r, state: state(r.type) })) });
  }

  if (p === '/api/admin/report') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return err('Tarix aralığı səhvdir');
    if (dayStart(to) - dayStart(from) > 92 * 86400e3) return err('Ən çox 3 ay seçin');
    // gecə növbəsi üçün sonuncu gündən sonra 24 saat da oxunur
    const { results } = await db.prepare('SELECT emp_id, type, ts FROM events WHERE ts>=? AND ts<? ORDER BY ts, id')
      .bind(dayStart(from), dayStart(to) + 2 * 86400e3).all();
    const names = Object.fromEntries((await db.prepare('SELECT id, name, role FROM employees').all()).results.map((e) => [e.id, e]));
    const rows = shifts(results).filter((s) => s.date >= from && s.date <= to)
      .map((s) => ({ ...s, name: names[s.emp_id]?.name ?? '?', role: names[s.emp_id]?.role ?? '' }));
    return json({ rows });
  }

  // Unudulmuş qeydi əlavə et (məs. çıxış). ts = unix ms
  if (p === '/api/admin/events' && m === 'POST') {
    const ts = Number(body.ts);
    if (!TYPES.includes(body.type) || !Number.isFinite(ts) || ts > Date.now() + 60e3) return err('Qeyd səhvdir');
    if (!await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(+body.emp_id).first()) return err('İşçi tapılmadı', 404);
    await db.prepare('INSERT INTO events(emp_id, type, ts) VALUES(?, ?, ?)').bind(+body.emp_id, body.type, ts).run();
    return json({ ok: true });
  }
  return err('Tapılmadı', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); } catch (e) { return err('Server xətası: ' + e.message, 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
