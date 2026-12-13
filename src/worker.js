import { ALLOWED, state, shifts, bakuDate, TZ_OFFSET, netKey, validDesc, parseFace, addLook, learn, matchFace, consistent, sameDesc, dutyDate, overBreaks, STALE_MS, pickMoves, validMonth, validHHMM, monthRange, lates, payroll, shiftHours, validWeek, isWorkDay, workDaysInMonth, missedDays, earlies, LEAVE, validDate, offDays } from './logic.js';

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const err = (msg, s = 400) => json({ error: msg }, s);
const TYPES = ['in', 'break_start', 'break_end', 'out'];
const LABEL = { in: 'Gəliş', break_start: 'Fasilə başı', break_end: 'Fasilə sonu', out: 'Gediş' };
const okJpg = (x) => typeof x === 'string' && x.startsWith('data:image/jpeg;base64,') && x.length < 80000;

function safeEq(a = '', b = '') {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function lastEvent(db, empId) {
  return db.prepare('SELECT type, ts FROM events WHERE emp_id=? ORDER BY ts DESC, id DESC LIMIT 1').bind(empId).first();
}
// İşçinin indiki vəziyyəti. 18 saatdan köhnə açıq növbə bağlanmış sayılır: «Gedirəm» ilə bağlamaq olmaz (gediş qeydsiz qalır,
// maaşda son qeyd anında getmiş sayılır), yalnız yeni «Gəldim» vurmaq olar.
async function curState(db, empId) {
  const last = await lastEvent(db, empId), st = state(last?.type);
  if (st === 'none' || st === 'out') return { st, since: last?.ts ?? null };
  const i = await db.prepare("SELECT ts FROM events WHERE emp_id=? AND type='in' ORDER BY ts DESC, id DESC LIMIT 1").bind(empId).first();
  if (!i || Date.now() - i.ts > STALE_MS) return { st: 'none', since: null, stale: true };
  return { st, since: last.ts };
}
const audit = (db, actor, action) => db.prepare('INSERT INTO audit(ts, actor, action) VALUES(?, ?, ?)').bind(Date.now(), actor, action.slice(0, 500)).run();

// İşçi: QR açarı + PIN. Səhv cəhdlər cihaz üzrə sayılır (hamı eyni Wi-Fi/IP-dən gəlir: biri hamını bloklaya bilməsin):
// cihaz 10 dəqiqədə 8 səhv → həmin cihaz; IP 60 səhv → IP (skriptlə hücum); üz 5 dəfə tutulmasa → yalnız həmin işçi, jurnala yazılır.
async function employeeByPin(env, req, body) {
  if (!safeEq(String(body.q || ''), env.QR_TOKEN)) return [null, err('QR kod etibarsızdır. Qapıdakı QR-ı yenidən oxudun.', 403)];
  const ip = req.headers.get('cf-connecting-ip') || '?';
  // Yalnız məkanın Wi-Fi-ından (siyahı boşdursa, hələ qurulmayıb: məhdudiyyət yoxdur)
  const nets = (await env.DB.prepare('SELECT net FROM networks').all()).results;
  if (nets.length && !nets.some((n) => n.net === netKey(ip))) return [null, err('Yalnız iş yerinin Wi-Fi şəbəkəsindən qeyd etmək olar. Telefonda mobil interneti söndürüb məkanın Wi-Fi-ına qoşulun.', 403)];
  const since = Date.now() - 10 * 60e3, dev = /^[0-9a-f]{16,32}$/.test(body.dev || '') ? 'd:' + body.dev : 'd:ip:' + ip;
  const cnt = async (k) => (await env.DB.prepare('SELECT COUNT(*) n FROM fails WHERE ip=? AND ts>?').bind(k, since).first()).n;
  if (await cnt(dev) >= 8 || await cnt(ip) >= 60) return [null, err('Çox səhv cəhd. 10 dəqiqə sonra yenidən yoxlayın.', 429)];
  const pin = String(body.pin || '');
  const emp = /^\d{4}$/.test(pin) && await env.DB.prepare('SELECT id, name, role, face FROM employees WHERE pin=? AND active=1').bind(pin).first();
  const fail = async (msg, s, extra = []) => {
    const now = Date.now();
    await env.DB.batch([
      ...[dev, ip, ...extra].map((k) => env.DB.prepare('INSERT INTO fails(ip, ts) VALUES(?, ?)').bind(k, now)),
      env.DB.prepare('DELETE FROM fails WHERE ts<?').bind(since),
    ]);
    return [null, err(msg, s)];
  };
  if (!emp) return fail('PIN tapılmadı', 404);
  const ek = 'e:' + emp.id;
  if (await cnt(ek) >= 5) return [null, err('Bu işçinin üzü dəfələrlə təsdiqlənmədi. 10 dəqiqə sonra yenidən yoxlayın, ya da rəhbərə müraciət edin.', 429)];
  emp.hasFace = !!emp.face; emp.faces = parseFace(emp.face);
  // Üz verilibsə yoxlanır; uyğunsuz üz də səhv cəhd sayılır (şəkillə təkrar-təkrar yoxlamanın qarşısı)
  emp.faceOk = emp.hasFace && body.face !== undefined && matchFace(emp.faces, body.face);
  if (body.face !== undefined && !emp.faceOk) {
    if (await cnt(ek) === 4) await audit(env.DB, 'Sistem', `${emp.name}: üz 5 dəfə təsdiqlənmədi, 10 dəqiqəlik bloklandı`);
    return fail('Üz təsdiqlənmədi. Kameraya düz baxın, üzünüz işıqlı olsun.', 403, [ek]);
  }
  return [emp, null];
}

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;

async function newPin(db) {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.getRandomValues(new Uint16Array(1))[0] % 9000 + 1000);
    if (!await db.prepare('SELECT 1 FROM employees WHERE pin=?').bind(pin).first()) return pin;
  }
  throw new Error('Boş PIN tapılmadı');
}

const dayStart = (d) => Date.parse(d + 'T00:00:00Z') - TZ_OFFSET;

// Ayın əməkhaqqı (rəhbər cədvəli və işçinin şəxsi səhifəsi eyni hesabı görür). empId verilsə, yalnız o işçi.
const hhmm = (ts) => new Date(ts + TZ_OFFSET).toISOString().slice(11, 16);
// Qeyd həmin vaxta düşə bilərmi: əvvəlki qeyddən sonra bu addım mümkündür və sonrakı qeyd bu addımdan sonra mümkündür
// (in → fasilə → out ardıcıllığı pozulmasın). Düzəlişdə (old) qeyd qonşu qeydlərinin arasından çıxa bilməz.
async function fits(db, emp, type, ts, old = null) {
  const skip = old ? old.id : 0;
  const before = (t) => db.prepare('SELECT id, type, ts FROM events WHERE emp_id=? AND ts<? AND id<>? ORDER BY ts DESC, id DESC LIMIT 1').bind(emp, t, skip).first();
  const after = (t) => db.prepare('SELECT id, type, ts FROM events WHERE emp_id=? AND ts>=? AND id<>? ORDER BY ts, id LIMIT 1').bind(emp, t, skip).first();
  const prev = await before(ts), next = await after(ts);
  if (old) {
    const a = await before(old.ts), b = await after(old.ts);
    if (prev?.id !== a?.id || next?.id !== b?.id) return `Vaxt ${a ? hhmmd(a.ts) : 'əvvəlki qeyd'} ilə ${b ? hhmmd(b.ts) : 'indi'} arasında olmalıdır`;
  }
  if (!ALLOWED[state(prev?.type)].includes(type)) return prev ? `${hhmmd(prev.ts)} ${LABEL[prev.type].toLowerCase()} qeydindən sonra ${LABEL[type].toLowerCase()} ola bilməz` : `İlk qeyd gəliş olmalıdır`;
  if (next && !ALLOWED[type].includes(next.type)) return `${LABEL[type]} ilə sonrakı qeyd (${hhmmd(next.ts)} ${LABEL[next.type].toLowerCase()}) uyğun gəlmir`;
  return null;
}
const hhmmd = (ts) => `${bakuDate(ts).slice(8)}.${bakuDate(ts).slice(5, 7)} ${hhmm(ts)}`;

async function settings(db) {
  const kv = Object.fromEntries((await db.prepare('SELECT key, value FROM settings').all()).results.map((x) => [x.key, +x.value]));
  return { grace: kv.grace ?? 5, break_min: kv.break_min ?? 60 };
}

async function payMonth(db, month, empId = null) {
  const [from, to] = monthRange(month);
  const { grace, break_min } = await settings(db);
  const { results: evs } = await db.prepare('SELECT id, emp_id, type, ts FROM events WHERE ts>=? AND ts<? ORDER BY ts, id')
    .bind(dayStart(from) - 86400e3, dayStart(to) + 2 * 86400e3).all();
  // bir gün əvvəldən oxunur: gecə növbəsinin gəlişi ayın 1-i 00:10-dadırsa, növbə ayın sonuncu gününə aid ola bilər
  const sh = shifts(evs);
  const { results: emps } = await db.prepare(`SELECT e.id, e.name, e.role, e.active, p.salary_q, p.start, p.hours, p.days, ps.start ps_start, ps.end ps_end, sc.week FROM employees e
    LEFT JOIN pay p ON p.emp_id=e.id LEFT JOIN positions ps ON ps.name=e.role LEFT JOIN schedule sc ON sc.emp_id=e.id ${empId ? 'WHERE e.id=?' : ''} ORDER BY e.active DESC, e.name`).bind(...(empId ? [empId] : [])).all();
  const { results: ded } = await db.prepare('SELECT id, emp_id, amount_q, reason, created_at FROM deductions WHERE month=?' + (empId ? ' AND emp_id=?' : '') + ' ORDER BY created_at').bind(month, ...(empId ? [empId] : [])).all();
  const { results: lv } = await db.prepare('SELECT id, emp_id, kind, from_d, to_d, note FROM leaves WHERE from_d<=? AND to_d>=? ORDER BY from_d, id').bind(to, from).all();
  const rows = emps.filter((e) => e.active || sh.some((x) => x.emp_id === e.id) || ded.some((d) => d.emp_id === e.id)).map((e) => {
    // vəzifəsi varsa iş saatı vəzifədən, yoxdursa işçinin öz ayarından
    const cfg = e.ps_start
      ? { salary_q: e.salary_q ?? 0, start: e.ps_start, hours: shiftHours(e.ps_start, e.ps_end), days: e.days ?? 26 }
      : { salary_q: e.salary_q ?? 0, start: e.start ?? '09:00', hours: e.hours ?? 8, days: e.days ?? 26 };
    if (e.week) cfg.days = workDaysInMonth(e.week, month) || cfg.days; // ayda iş günü cədvəldən
    // növbə gəlişə ən yaxın başlama vaxtının gününə aiddir (gecə növbəsi düzgün sayılsın)
    const mine = sh.filter((x) => x.emp_id === e.id).map((x) => ({ ...x, date: dutyDate(x.in, cfg.start) })).filter((x) => x.date >= from && x.date <= to);
    const attended = new Set(mine.map((x) => x.date)), off = offDays(lv, e.id, from, to), work = mine.filter((x) => !off.has(x.date));
    const L = lates(work, cfg.start, grace), E = earlies(work, cfg.start, cfg.hours, grace), B = overBreaks(work, break_min);
    const manual_q = ded.filter((d) => d.emp_id === e.id).reduce((a, d) => a + d.amount_q, 0);
    return { emp_id: e.id, name: e.name, role: e.role, set: e.salary_q != null, pos: e.ps_start ? `${e.ps_start}–${e.ps_end}` : null, ...cfg, workDays: attended.size, week: e.week, missed: e.week ? missedDays(e.week, month, attended, bakuDate(Date.now())).filter((d) => !off.has(d)) : null, offs: [...off].map(([date, kind]) => ({ date, kind })), lates: L, earlies: E, brks: B, brk_limit: break_min, ...payroll(cfg, L, manual_q, E, B), shifts: mine };
  });
  return { grace, break_min, rows, deductions: ded, leaves: lv, shifts: rows.flatMap((r) => r.shifts) };
}

async function api(req, env, url) {
  const p = url.pathname, m = req.method;
  const body = m === 'POST' ? await req.json().catch(() => ({})) : {};

  if (p === '/api/who' && m === 'POST') {
    const [emp, e] = await employeeByPin(env, req, body); if (e) return e;
    const db = env.DB;
    // 1-ci addım (PIN): təsadüfi 2 hərəkət verilir, 2 dəqiqə etibarlıdır
    if (body.face === undefined) {
      const seq = pickMoves(rnd).join(',');
      await db.prepare('INSERT OR REPLACE INTO chal(emp_id, seq, exp, ticket) VALUES(?, ?, ?, NULL)').bind(emp.id, seq, Date.now() + 120e3).run();
      return json({ name: emp.name, role: emp.role, hasFace: emp.hasFace, faceOk: false, challenge: seq.split(','), allowed: [] });
    }
    // 2-ci addım: üz + hərəkətlər edildi + hərəkətlərdən sonrakı üz də eyni adamdır
    const ch = await db.prepare('SELECT seq, exp FROM chal WHERE emp_id=?').bind(emp.id).first();
    if (!ch || ch.exp < Date.now() || String(body.chal || '') !== ch.seq || !matchFace(emp.faces, body.face2))
      return err('Canlılıq yoxlaması alınmadı. Yenidən cəhd edin.', 403);
    // hərəkətlərdən əvvəlki və sonrakı kadr tam eyni rəqəmlərdirsə, kamera yox, hazır rəqəmlər göndərilib
    if (sameDesc(body.face, body.face2)) { await audit(db, 'Sistem', `${emp.name}: üz rəqəmləri təkrar göndərildi (saxtakarlıq cəhdi), rədd edildi`); return err('Canlılıq yoxlaması alınmadı. Yenidən cəhd edin.', 403); }
    const ticket = hex(16);
    await db.prepare('UPDATE chal SET ticket=?, seq=?, exp=? WHERE emp_id=?').bind(ticket, '', Date.now() + 90e3, emp.id).run();
    const nf = learn(emp.faces, body.face2);
    if (nf) await db.prepare('UPDATE employees SET face=? WHERE id=?').bind(JSON.stringify(nf), emp.id).run();
    const { st, since, stale } = await curState(db, emp.id);
    const sc = await db.prepare('SELECT week FROM schedule WHERE emp_id=?').bind(emp.id).first();
    return json({ name: emp.name, role: emp.role, hasFace: true, faceOk: true, ticket, week: sc?.week ?? null, today: bakuDate(Date.now()), state: st, since, stale: !!stale, allowed: ALLOWED[st] });
  }
  if (p === '/api/punch' && m === 'POST') {
    const [emp, e] = await employeeByPin(env, req, body); if (e) return e;
    if (!emp.faceOk) return err(emp.hasFace ? 'Üz təsdiqi tələb olunur' : 'Üzünüz qeydiyyatda deyil. Rəhbərə müraciət edin.', 403);
    // qeyd anının şəkli məcburidir (rəhbər yoldaşın əvəzinə vurulan qeydi görə bilsin)
    if (!okJpg(body.photo)) return err('Şəkil alınmadı. Səhifəni yeniləyib yenidən cəhd edin.', 400);
    // yalnız canlılıq yoxlamasından keçəndən sonra verilən bilet ilə (bir dəfəlik)
    const tk = String(body.ticket || '');
    const used = /^[0-9a-f]{32}$/.test(tk) && await env.DB.prepare("DELETE FROM chal WHERE emp_id=? AND ticket=? AND exp>? AND seq=''").bind(emp.id, tk, Date.now()).run();
    if (!used || !used.meta.changes) return err('Təsdiqin vaxtı bitib. Yenidən PIN yazın.', 403);
    const { st } = await curState(env.DB, emp.id);
    if (!ALLOWED[st].includes(body.type)) return err('Bu addım indi mümkün deyil', 409);
    const ts = Date.now();
    // qeyddən sonra «Mənim ayım»a baxmaq üçün 2 dəqiqəlik bilet (yalnız baxış, ikinci qeyd üçün yaramır)
    const view = hex(16);
    const ins = await env.DB.prepare('INSERT INTO events(emp_id, type, ts) VALUES(?, ?, ?)').bind(emp.id, body.type, ts).run();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO photos(event_id, jpg) VALUES(?, ?)').bind(ins.meta.last_row_id, body.photo),
      env.DB.prepare("INSERT OR REPLACE INTO chal(emp_id, seq, exp, ticket) VALUES(?, 'view', ?, ?)").bind(emp.id, ts + 120e3, view),
      env.DB.prepare('DELETE FROM photos WHERE event_id IN (SELECT id FROM events WHERE ts<?)').bind(ts - 90 * 86400e3),
    ]);
    return json({ name: emp.name, type: body.type, ts, view });
  }

  // ---- İşçinin şəxsi səhifəsi: PIN + üz təsdiqindən sonra verilən bilet (qeyd və ya baxış bileti) ilə; bileti işlətmir
  if (p === '/api/me' && m === 'POST') {
    const [emp, e] = await employeeByPin(env, req, body); if (e) return e;
    const tk = String(body.ticket || '');
    const ok = emp.faceOk && /^[0-9a-f]{32}$/.test(tk) && await env.DB.prepare('SELECT 1 FROM chal WHERE emp_id=? AND ticket=? AND exp>?').bind(emp.id, tk, Date.now()).first();
    if (!ok) return err('Təsdiqin vaxtı bitib. Yenidən PIN yazın.', 403);
    const month = validMonth(body.month) ? body.month : bakuDate(Date.now()).slice(0, 7);
    const { rows, deductions, shifts: sh, grace } = await payMonth(env.DB, month, emp.id);
    const r = rows[0] || {};
    return json({
      month, grace, name: emp.name, role: emp.role, set: !!r.set, salary_q: r.set ? r.salary_q : null, start: r.start, days: r.days, week: r.week ?? null,
      workDays: r.workDays ?? 0, missed: r.missed ?? null, offs: r.offs ?? [], lates: r.lates ?? [], late_min: r.late_min ?? 0, late_q: r.late_q ?? 0, earlies: r.earlies ?? [], early_min: r.early_min ?? 0, early_q: r.early_q ?? 0, brks: r.brks ?? [], brk_min: r.brk_min ?? 0, brk_q: r.brk_q ?? 0, brk_limit: r.brk_limit, manual_q: r.manual_q ?? 0, net_q: r.set ? r.net_q : null,
      deductions: deductions.map((d) => ({ amount_q: d.amount_q, reason: d.reason, created_at: d.created_at })),
      shifts: sh.filter((x) => x.emp_id === emp.id).map((x) => ({ date: x.date, in: x.in, out: x.out, workMs: x.workMs, status: x.status })),
    });
  }

  // ---- Üz qeydiyyatı linki (işçi öz telefonunda): { t } → ad; { t, samples } → üz yazılır, link bağlanır
  if (p === '/api/enroll' && m === 'POST') {
    const t = String(body.t || '');
    const row = /^[0-9a-f]{48}$/.test(t) && await env.DB.prepare('SELECT n.emp_id, n.exp, n.used, e.name, e.active FROM enroll n JOIN employees e ON e.id=n.emp_id WHERE n.token=?').bind(t).first();
    if (!row || !row.active) return err('Link etibarsızdır. Rəhbərdən yeni link istəyin.', 404);
    if (row.used) return err('Bu link artıq istifadə olunub. Rəhbərdən yeni link istəyin.', 410);
    if (row.exp < Date.now()) return err('Linkin vaxtı bitib. Rəhbərdən yeni link istəyin.', 410);
    if (body.samples === undefined) return json({ name: row.name });
    const s = body.samples;
    if (!(Array.isArray(s) && s.length >= 3 && s.length <= 10 && s.every(validDesc))) return err('Üz nümunələri səhvdir');
    if (!consistent(s)) return err('Kadrlarda fərqli üzlər var. Yalnız öz üzünüzü çəkin və telefonu tərpətməyin.', 422);
    if (!okJpg(body.photo)) return err('Şəkil alınmadı. Səhifəni yeniləyib yenidən cəhd edin.');
    // link yalnız bir dəfə işləyir (eyni anda iki sorğu gəlsə, ikincisi rədd olunur)
    const u = await env.DB.prepare('UPDATE enroll SET used=? WHERE token=? AND used IS NULL').bind(Date.now(), t).run();
    if (!u.meta.changes) return err('Bu link artıq istifadə olunub. Rəhbərdən yeni link istəyin.', 410);
    // link başqasına verilə bilər: üz rəhbər şəkli görüb təsdiqləyənə qədər qüvvəyə minmir
    await env.DB.prepare('INSERT OR REPLACE INTO enroll_pending(emp_id, samples, photo, created_at) VALUES(?, ?, ?, ?)').bind(row.emp_id, JSON.stringify(s), body.photo, Date.now()).run();
    await audit(env.DB, row.name, 'Üz qeydiyyatı linki ilə üzünü çəkdi, rəhbər təsdiqi gözləyir');
    return json({ ok: true, name: row.name, pending: true });
  }

  // ---- Admin ----
  if (!p.startsWith('/api/admin/')) return err('Tapılmadı', 404);
  // parol yoxlaması: IP üzrə 10 dəqiqədə 10 səhv → 10 dəqiqə blok (ardıcıl parol yoxlamanın qarşısı)
  const ak = 'a:' + (req.headers.get('cf-connecting-ip') || '?'), since = Date.now() - 10 * 60e3;
  const bad = (await env.DB.prepare('SELECT COUNT(*) n FROM fails WHERE ip=? AND ts>?').bind(ak, since).first()).n;
  if (bad >= 10) return err('Çox səhv parol cəhdi. 10 dəqiqə sonra yenidən yoxlayın.', 429);
  const who = await adminWho(env, req.headers.get('x-admin') || '');
  if (!who) {
    await env.DB.prepare('INSERT INTO fails(ip, ts) VALUES(?, ?)').bind(ak, Date.now()).run();
    if (bad === 9) await audit(env.DB, 'Sistem', 'İdarə panelinə 10 dəfə səhv parol yazıldı, giriş 10 dəqiqəlik bloklandı');
    return err('Parol səhvdir', 401);
  }
  const ctx = {};
  const res = await admin(req, env, url, p, m, body, who, ctx);
  if (m === 'POST' && res.status === 200 && !ctx.noLog) await logAdmin(env.DB, who, p, body, ctx);
  return res;
}

// Sahib ADMIN_KEY ilə, rəhbərlər öz parolu ilə daxil olur
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function adminWho(env, key) {
  if (!key) return null;
  if (safeEq(key, env.ADMIN_KEY)) return { name: 'Sahib', owner: true };
  const m = await env.DB.prepare('SELECT id, name FROM managers WHERE hash=? AND active=1').bind(await sha(env.ADMIN_KEY + '|' + key)).first();
  return m && { id: m.id, name: m.name, owner: false };
}

// Jurnal: hər uğurlu dəyişiklik oxunaqlı mətnlə (işçi adı və köhnə dəyər ilə)
async function logAdmin(db, who, p, b, ctx) {
  const id = +(p.match(/\/(\d+)(?:\/|$)/)?.[1] ?? 0);
  const empId = ctx.emp ?? b.emp_id ?? (/\/(employees|pay\/emp|schedule)\//.test(p) ? id : null);
  const n = empId ? (await db.prepare('SELECT name FROM employees WHERE id=?').bind(+empId).first())?.name ?? `#${empId}` : '';
  const t = (ts) => `${bakuDate(ts).slice(8)}.${bakuDate(ts).slice(5, 7)} ${hhmm(ts)}`;
  const A = [
    [/^\/api\/admin\/employees$/, () => `İşçi əlavə edildi: ${b.name}`],
    [/^\/api\/admin\/employees\/\d+$/, () => b.resetPin ? `PIN yeniləndi: ${n}` : b.active !== undefined ? `${n}: ${b.active ? 'yenidən aktiv edildi' : 'işdən çıxarıldı (deaktiv)'}` : `İşçi məlumatı: ${n} → ${b.name}, ${b.role || 'vəzifəsiz'}`],
    [/\/face$/, () => (b.clear ? `Üz silindi: ${n}` : `Üz çəkildi (rəhbər kamerası): ${n}`)],
    [/\/enroll$/, () => `Üz qeydiyyatı linki yaradıldı: ${n}`],
    [/\/pending$/, () => `${n}: link ilə çəkilmiş üz ${b.approve ? 'TƏSDİQLƏNDİ' : 'rədd edildi'}`],
    [/\/pay\/settings$/, () => `Ayarlar: gecikmə güzəşti ${b.grace} dəq, fasilə limiti ${b.break_min} dəq`],
    [/\/pay\/emp\//, () => `Maaş ayarı: ${n} → ${b.salary} ₼` + (b.start ? `, ${b.start}-dan ${b.hours} saat` : '') + (b.days ? `, ayda ${b.days} gün` : '')],
    [/\/leaves$/, () => `${LEAVE[b.kind]}: ${n || 'hamı'}, ${b.from}${b.to !== b.from ? ' – ' + b.to : ''}${b.note ? ` (${b.note})` : ''}`],
    [/\/leaves\/\d+\/delete$/, () => 'İcazəli gün silindi'],
    [/\/deductions$/, () => `Tutulma: ${n} −${b.amount} ₼ (${b.reason}), ${b.month}`],
    [/\/deductions\/\d+\/delete$/, () => `Tutulma silindi: ${n}`],
    [/\/events$/, () => `Qeyd əlavə edildi: ${n}, ${LABEL[b.type]} ${t(+b.ts)}`],
    [/\/events\/\d+$/, () => (b.delete ? `Qeyd silindi: ${n}` : `Qeyd düzəldildi: ${n} → ${t(+b.ts)}`)],
    [/\/schedule\//, () => `Həftəlik cədvəl: ${n} → ${b.week ? [...b.week].map((c, i) => (c === '1' ? ['B.e.', 'Ç.a.', 'Ç.', 'C.a.', 'C.', 'Ş.', 'B.'][i] : '')).filter(Boolean).join(' ') : 'silindi'}`],
    [/\/positions\/\d+\/delete$/, () => `Vəzifə silindi`],
    [/\/positions/, () => `Vəzifə: ${b.name} ${b.start}–${b.end}`],
    [/\/networks/, () => (p.endsWith('/delete') ? 'Wi-Fi şəbəkəsi silindi' : `Wi-Fi şəbəkəsi əlavə edildi ${b.label || ''}`)],
    [/\/managers/, () => (p.endsWith('/delete') ? 'Rəhbər hesabı silindi' : `Rəhbər hesabı yaradıldı: ${b.name}`)],
  ];
  const hit = A.find(([re]) => re.test(p));
  await audit(db, who.name, (hit ? hit[1]() : p) + (ctx.old ? ` (əvvəl: ${ctx.old})` : ''));
}

async function admin(req, env, url, p, m, body, who, ctx) {
  const db = env.DB;
  if (p === '/api/admin/me') return json({ name: who.name, owner: who.owner });
  if (p === '/api/admin/audit') {
    const { results } = await db.prepare('SELECT ts, actor, action FROM audit ORDER BY id DESC LIMIT 300').all();
    return json(results);
  }
  // ---- Rəhbər hesabları (yalnız sahib)
  if (p.startsWith('/api/admin/managers')) {
    if (!who.owner) return err('Yalnız sahib rəhbər hesabı yarada bilər', 403);
    if (m === 'GET') return json((await db.prepare('SELECT id, name, created_at FROM managers WHERE active=1 ORDER BY name').all()).results);
    const dm = p.match(/^\/api\/admin\/managers\/(\d+)\/delete$/);
    if (dm) { await db.prepare('UPDATE managers SET active=0, hash=hash||?||id WHERE id=?').bind(':off:', +dm[1]).run(); return json({ ok: true }); }
    const name = String(body.name || '').trim().slice(0, 40), pass = String(body.pass || '');
    if (!name) return err('Ad yazın');
    if (pass.length < 8) return err('Parol ən azı 8 simvol olmalıdır');
    if (safeEq(pass, env.ADMIN_KEY)) return err('Bu parolu seçmək olmaz');
    const ins = await db.prepare('INSERT OR IGNORE INTO managers(name, hash, created_at) VALUES(?, ?, ?)').bind(name, await sha(env.ADMIN_KEY + '|' + pass), Date.now()).run();
    if (!ins.meta.changes) return err('Bu parol artıq istifadə olunur, başqasını seçin');
    return json({ ok: true });
  }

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
    const { results } = await db.prepare('SELECT id, name, role, pin, active, face IS NOT NULL hasFace, EXISTS(SELECT 1 FROM enroll_pending WHERE emp_id=employees.id) pending FROM employees ORDER BY active DESC, name').all();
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
    if (samples && !consistent(samples)) return err('Kadrlarda fərqli üzlər var. Kadrda yalnız işçi olsun, yenidən çəkin.', 422);
    if (samples && okJpg(body.photo)) await db.prepare('INSERT INTO face_photos(emp_id, jpg, ts) VALUES(?, ?, ?) ON CONFLICT(emp_id) DO UPDATE SET jpg=excluded.jpg, ts=excluded.ts').bind(+fm[1], body.photo, Date.now()).run();
    if (!samples) await db.prepare('DELETE FROM face_photos WHERE emp_id=?').bind(+fm[1]).run();
    const cur = samples && await db.prepare('SELECT face FROM employees WHERE id=?').bind(+fm[1]).first();
    await db.prepare('UPDATE employees SET face=? WHERE id=?').bind(samples && JSON.stringify(addLook(parseFace(cur?.face), samples)), +fm[1]).run();
    return json({ ok: true });
  }
  // Şəxsi üz qeydiyyatı linki: 24 saat, bir dəfəlik; işçinin köhnə istifadə olunmamış linkləri ləğv olunur
  const lm = p.match(/^\/api\/admin\/employees\/(\d+)\/enroll$/);
  if (lm && m === 'POST') {
    const id = +lm[1];
    const emp = await db.prepare('SELECT name FROM employees WHERE id=? AND active=1').bind(id).first();
    if (!emp) return err('İşçi tapılmadı', 404);
    const token = hex(24);
    const exp = Date.now() + 24 * 3600e3;
    await db.batch([
      db.prepare('DELETE FROM enroll WHERE (emp_id=? AND used IS NULL) OR exp<?').bind(id, Date.now() - 7 * 86400e3),
      db.prepare('INSERT INTO enroll(token, emp_id, exp) VALUES(?, ?, ?)').bind(token, id, exp),
    ]);
    return json({ url: `${url.origin}/uz?t=${token}`, name: emp.name, exp });
  }
  const em = p.match(/^\/api\/admin\/employees\/(\d+)$/);
  if (em && m === 'POST') {
    const id = +em[1];
    const oe = await db.prepare('SELECT name, role FROM employees WHERE id=?').bind(id).first();
    if (body.name && oe) ctx.old = `${oe.name}, ${oe.role || 'vəzifəsiz'}`;
    if (body.resetPin) await db.prepare('UPDATE employees SET pin=? WHERE id=?').bind(await newPin(db), id).run();
    if (body.active !== undefined) await db.prepare('UPDATE employees SET active=? WHERE id=?').bind(body.active ? 1 : 0, id).run();
    if (body.name) await db.prepare('UPDATE employees SET name=?, role=? WHERE id=?').bind(String(body.name).trim().slice(0, 60), String(body.role || '').trim().slice(0, 40), id).run();
    return json(await db.prepare('SELECT id, name, role, pin, active, face IS NOT NULL hasFace FROM employees WHERE id=?').bind(id).first());
  }

  // Qeyd anının şəkli və işçinin qeydiyyat şəkli (müqayisə üçün)
  const phm = p.match(/^\/api\/admin\/photo\/(\d+)$/);
  if (phm) {
    const ph = await db.prepare('SELECT p.jpg, e.emp_id FROM photos p JOIN events e ON e.id=p.event_id WHERE p.event_id=?').bind(+phm[1]).first();
    const ref = ph && await db.prepare('SELECT jpg FROM face_photos WHERE emp_id=?').bind(ph.emp_id).first();
    return ph ? json({ jpg: ph.jpg, ref: ref?.jpg ?? null }) : err('Şəkil yoxdur', 404);
  }
  const pdm = p.match(/^\/api\/admin\/employees\/(\d+)\/pending$/);
  if (pdm) {
    const id = +pdm[1], pd = await db.prepare('SELECT samples, photo, created_at FROM enroll_pending WHERE emp_id=?').bind(id).first();
    if (!pd) return err('Təsdiq gözləyən üz yoxdur', 404);
    if (m === 'GET') return json({ photo: pd.photo, ref: (await db.prepare('SELECT jpg FROM face_photos WHERE emp_id=?').bind(id).first())?.jpg ?? null, created_at: pd.created_at });
    const qs = [db.prepare('DELETE FROM enroll_pending WHERE emp_id=?').bind(id)];
    if (body.approve) {
      const cur = await db.prepare('SELECT face FROM employees WHERE id=?').bind(id).first();
      qs.push(db.prepare('UPDATE employees SET face=? WHERE id=?').bind(JSON.stringify(addLook(parseFace(cur?.face), JSON.parse(pd.samples))), id));
      qs.push(db.prepare('INSERT OR IGNORE INTO face_photos(emp_id, jpg, ts) VALUES(?, ?, ?)').bind(id, pd.photo, Date.now()));
    }
    await db.batch(qs);
    return json({ ok: true });
  }

  if (p === '/api/admin/live') {
    const today = bakuDate(Date.now());
    const { results } = await db.prepare(`SELECT e.id, e.name, e.role, ev.type, ev.ts, sc.week, ps.start ps_start, ps.end ps_end, pa.start pa_start, pa.hours pa_hours,
        EXISTS(SELECT 1 FROM events WHERE emp_id=e.id AND type='in' AND ts>=?) came FROM employees e
      LEFT JOIN events ev ON ev.id = (SELECT id FROM events WHERE emp_id=e.id ORDER BY ts DESC, id DESC LIMIT 1)
      LEFT JOIN schedule sc ON sc.emp_id=e.id LEFT JOIN positions ps ON ps.name=e.role LEFT JOIN pay pa ON pa.emp_id=e.id
      WHERE e.active=1 ORDER BY e.name`).bind(dayStart(today)).all();
    // planlaşdırılmış bitmə saatı (rəhbər gedişi qeyd edəndə standart dəyər): vəzifədən, yoxdursa öz saatından
    const endOf = (r) => { if (r.ps_end) return r.ps_end; if (!r.pa_start) return null; const t = (+r.pa_start.slice(0, 2) * 60 + +r.pa_start.slice(3) + Math.round(r.pa_hours * 60)) % 1440; return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
    // work: bu gün iş günüdür (true) / istirahətdir (false) / cədvəl yoxdur (null)
    return json({ now: Date.now(), today, rows: results.map(({ ps_start, ps_end, pa_start, pa_hours, ...r }) => ({ ...r, end: endOf({ ps_end, pa_start, pa_hours }), state: state(r.type), stale: !['out', null].includes(r.type) && Date.now() - r.ts > STALE_MS, work: r.week ? isWorkDay(r.week, today) : null })) });
  }

  if (p === '/api/admin/report') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return err('Tarix aralığı səhvdir');
    if (dayStart(to) - dayStart(from) > 92 * 86400e3) return err('Ən çox 3 ay seçin');
    // gecə növbəsi üçün sonuncu gündən sonra 24 saat da oxunur
    const { results } = await db.prepare('SELECT ev.id, emp_id, type, ts, ae.event_id adm, ph.event_id ph FROM events ev LEFT JOIN admin_events ae ON ae.event_id=ev.id LEFT JOIN photos ph ON ph.event_id=ev.id WHERE ts>=? AND ts<? ORDER BY ts, ev.id')
      .bind(dayStart(from), dayStart(to) + 2 * 86400e3).all();
    const names = Object.fromEntries((await db.prepare('SELECT id, name, role FROM employees').all()).results.map((e) => [e.id, e]));
    const byId = new Map(results.map((e) => [e.id, { id: e.id, type: e.type, ts: e.ts, adm: !!e.adm, photo: !!e.ph }]));
    const rows = shifts(results).filter((s) => s.date >= from && s.date <= to)
      .map((s) => ({ ...s, evs: s.ids.map((id) => byId.get(id)), outAdmin: !!byId.get(s.outId)?.adm, name: names[s.emp_id]?.name ?? '?', role: names[s.emp_id]?.role ?? '' }));
    return json({ rows });
  }

  // ---- Həftəlik cədvəl
  if (p === '/api/admin/schedule' && m === 'GET') {
    const { results } = await db.prepare('SELECT e.id, e.name, e.role, sc.week FROM employees e LEFT JOIN schedule sc ON sc.emp_id=e.id WHERE e.active=1 ORDER BY e.name').all();
    return json(results);
  }
  const scm = p.match(/^\/api\/admin\/schedule\/(\d+)$/);
  if (scm && m === 'POST') {
    if (body.week !== null && !validWeek(body.week)) return err('Cədvəl səhvdir');
    if (!await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(+scm[1]).first()) return err('İşçi tapılmadı', 404);
    if (body.week === null) await db.prepare('DELETE FROM schedule WHERE emp_id=?').bind(+scm[1]).run();
    else await db.prepare('INSERT INTO schedule(emp_id, week) VALUES(?, ?) ON CONFLICT(emp_id) DO UPDATE SET week=excluded.week').bind(+scm[1], body.week).run();
    return json({ ok: true });
  }

  // ---- Vəzifələr və iş saatları
  if (p === '/api/admin/positions' && m === 'GET') {
    const { results } = await db.prepare(`SELECT ps.id, ps.name, ps.start, ps.end, (SELECT COUNT(*) FROM employees e WHERE e.role=ps.name AND e.active=1) n
      FROM positions ps ORDER BY ps.name`).all();
    return json(results.map((x) => ({ ...x, hours: shiftHours(x.start, x.end) })));
  }
  const posm = p.match(/^\/api\/admin\/positions(?:\/(\d+))?$/);
  if (posm && m === 'POST') {
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) return err('Vəzifənin adını yazın');
    if (!validHHMM(body.start) || !validHHMM(body.end)) return err('Saatları 09:00 kimi yazın');
    if (!shiftHours(body.start, body.end)) return err('Başlama və bitmə saatı eyni ola bilməz');
    const dup = await db.prepare('SELECT id FROM positions WHERE name=? COLLATE NOCASE').bind(name).first();
    if (dup && dup.id !== +posm[1]) return err('Bu adda vəzifə artıq var');
    if (!posm[1]) {
      await db.prepare('INSERT INTO positions(name, start, end, created_at) VALUES(?, ?, ?, ?)').bind(name, body.start, body.end, Date.now()).run();
      return json({ ok: true });
    }
    const old = await db.prepare('SELECT name FROM positions WHERE id=?').bind(+posm[1]).first();
    if (!old) return err('Vəzifə tapılmadı', 404);
    // ad dəyişəndə həmin vəzifədəki işçilər də yeni ada keçir
    await db.batch([
      db.prepare('UPDATE positions SET name=?, start=?, end=? WHERE id=?').bind(name, body.start, body.end, +posm[1]),
      db.prepare('UPDATE employees SET role=? WHERE role=?').bind(name, old.name),
    ]);
    return json({ ok: true });
  }
  const posd = p.match(/^\/api\/admin\/positions\/(\d+)\/delete$/);
  if (posd && m === 'POST') {
    const ps = await db.prepare('SELECT name FROM positions WHERE id=?').bind(+posd[1]).first();
    if (!ps) return err('Vəzifə tapılmadı', 404);
    const { n } = await db.prepare('SELECT COUNT(*) n FROM employees WHERE role=? AND active=1').bind(ps.name).first();
    if (n) return err(`Bu vəzifədə ${n} işçi var. Əvvəl onlara başqa vəzifə seçin.`, 409);
    await db.prepare('DELETE FROM positions WHERE id=?').bind(+posd[1]).run();
    return json({ ok: true });
  }

  // ---- Əməkhaqqı
  if (p === '/api/admin/pay' && m === 'GET') {
    const month = url.searchParams.get('month');
    if (!validMonth(month)) return err('Ay səhvdir');
    const { grace, break_min, rows, deductions, leaves } = await payMonth(db, month);
    return json({ month, grace, break_min, rows: rows.map(({ shifts, ...r }) => r), deductions, leaves });
  }
  if (p === '/api/admin/pay/settings' && m === 'POST') {
    const g = Number(body.grace), bm = Number(body.break_min);
    if (!Number.isInteger(g) || g < 0 || g > 120) return err('Güzəşt 0–120 dəqiqə olmalıdır');
    if (!Number.isInteger(bm) || bm < 0 || bm > 480) return err('Fasilə limiti 0–480 dəqiqə olmalıdır (0 = limitsiz)');
    const old = await settings(db); ctx.old = `güzəşt ${old.grace}, fasilə ${old.break_min}`;
    const up = (k, v) => db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, String(v));
    await db.batch([up('grace', g), up('break_min', bm)]);
    return json({ grace: g, break_min: bm });
  }
  const pm = p.match(/^\/api\/admin\/pay\/emp\/(\d+)$/);
  if (pm && m === 'POST') {
    const salary_q = Math.round(Number(body.salary) * 100), hours = Number(body.hours), days = Number(body.days);
    if (!Number.isFinite(salary_q) || salary_q < 0 || salary_q > 100000000) return err('Maaş səhvdir');
    if (!validHHMM(body.start)) return err('İş başlama saatını 09:00 kimi yazın');
    if (!(hours > 0 && hours <= 24)) return err('Gündəlik iş saatı 1–24 olmalıdır');
    if (!(Number.isInteger(days) && days >= 1 && days <= 31)) return err('Ayda iş günü 1–31 olmalıdır');
    if (!await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(+pm[1]).first()) return err('İşçi tapılmadı', 404);
    const op = await db.prepare('SELECT salary_q, start, hours, days FROM pay WHERE emp_id=?').bind(+pm[1]).first();
    if (op) ctx.old = `${op.salary_q / 100} ₼, ${op.start}-dan ${op.hours} saat, ayda ${op.days} gün`;
    await db.prepare(`INSERT INTO pay(emp_id, salary_q, start, hours, days) VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(emp_id) DO UPDATE SET salary_q=excluded.salary_q, start=excluded.start, hours=excluded.hours, days=excluded.days`)
      .bind(+pm[1], salary_q, body.start, hours, days).run();
    return json({ ok: true });
  }
  // ---- Məzuniyyət / xəstəlik / icazə / bayram
  if (p === '/api/admin/leaves' && m === 'POST') {
    const kind = String(body.kind || ''), from = String(body.from || ''), to = String(body.to || from || ''), note = String(body.note || '').trim().slice(0, 100);
    if (!LEAVE[kind]) return err('Növ seçin');
    if (!validDate(from) || !validDate(to) || to < from) return err('Tarixləri düzgün seçin');
    if (Date.parse(to) - Date.parse(from) > 366 * 864e5) return err('Aralıq bir ildən uzun ola bilməz');
    const empId = kind === 'bay' ? null : +body.emp_id || null;
    if (kind !== 'bay' && !(empId && await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(empId).first())) return err('İşçi seçin');
    await db.prepare('INSERT INTO leaves(emp_id, kind, from_d, to_d, note, created_at) VALUES(?, ?, ?, ?, ?, ?)').bind(empId, kind, from, to, note, Date.now()).run();
    ctx.emp = empId;
    return json({ ok: true });
  }
  const lvd = p.match(/^\/api\/admin\/leaves\/(\d+)\/delete$/);
  if (lvd && m === 'POST') {
    const l = await db.prepare('SELECT l.*, e.name FROM leaves l LEFT JOIN employees e ON e.id=l.emp_id WHERE l.id=?').bind(+lvd[1]).first();
    if (!l) return err('Tapılmadı', 404);
    await db.prepare('DELETE FROM leaves WHERE id=?').bind(l.id).run();
    ctx.old = `${LEAVE[l.kind]}: ${l.name || 'hamı'}, ${l.from_d}${l.to_d !== l.from_d ? ' – ' + l.to_d : ''}`;
    return json({ ok: true });
  }
  if (p === '/api/admin/deductions' && m === 'POST') {
    const amount_q = Math.round(Number(body.amount) * 100), reason = String(body.reason || '').trim().slice(0, 80);
    if (!validMonth(body.month)) return err('Ay səhvdir');
    if (!Number.isFinite(amount_q) || amount_q <= 0 || amount_q > 100000000) return err('Məbləğ səhvdir');
    if (!reason) return err('Səbəbi yazın');
    if (!await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(+body.emp_id).first()) return err('İşçi tapılmadı', 404);
    await db.prepare('INSERT INTO deductions(emp_id, month, amount_q, reason, created_at) VALUES(?, ?, ?, ?, ?)').bind(+body.emp_id, body.month, amount_q, reason, Date.now()).run();
    return json({ ok: true });
  }
  const dm = p.match(/^\/api\/admin\/deductions\/(\d+)\/delete$/);
  if (dm && m === 'POST') {
    const d = await db.prepare('SELECT emp_id, amount_q, reason, month FROM deductions WHERE id=?').bind(+dm[1]).first();
    if (d) { ctx.emp = d.emp_id; ctx.old = `−${d.amount_q / 100} ₼, ${d.reason}, ${d.month}`; }
    await db.prepare('DELETE FROM deductions WHERE id=?').bind(+dm[1]).run(); return json({ ok: true });
  }

  // Unudulmuş qeydi əlavə et (məs. çıxış). ts = unix ms
  if (p === '/api/admin/events' && m === 'POST') {
    const ts = Number(body.ts);
    if (!TYPES.includes(body.type) || !Number.isFinite(ts) || ts > Date.now() + 60e3) return err('Qeyd səhvdir');
    if (!await db.prepare('SELECT 1 FROM employees WHERE id=?').bind(+body.emp_id).first()) return err('İşçi tapılmadı', 404);
    const fe = await fits(db, +body.emp_id, body.type, ts); if (fe) return err(fe);
    const res = await db.prepare('INSERT INTO events(emp_id, type, ts) VALUES(?, ?, ?)').bind(+body.emp_id, body.type, ts).run();
    await db.prepare('INSERT INTO admin_events(event_id, created_at) VALUES(?, ?)').bind(res.meta.last_row_id, Date.now()).run();
    return json({ ok: true });
  }
  // Qeydi sil {delete:true} (istənilən qeyd: işçinin səhv basdığı da) və ya vaxtını düzəlt {ts} (yalnız rəhbərin daxil etdiyi;
  // işçinin üz təsdiqli qeydinin vaxtı dəyişdirilmir). Hamısı jurnala köhnə dəyəri ilə yazılır.
  const evm = p.match(/^\/api\/admin\/events\/(\d+)$/);
  if (evm && m === 'POST') {
    const ev = await db.prepare('SELECT ev.id, ev.emp_id, ev.type, ev.ts, ae.event_id adm FROM events ev LEFT JOIN admin_events ae ON ae.event_id=ev.id WHERE ev.id=?').bind(+evm[1]).first();
    if (!ev) return err('Qeyd tapılmadı', 404);
    ctx.emp = ev.emp_id; ctx.old = `${LABEL[ev.type]} ${hhmmd(ev.ts)}${ev.adm ? ', rəhbər daxil etmişdi' : ', işçinin öz qeydi'}`;
    if (body.delete) {
      const prev = await db.prepare('SELECT type FROM events WHERE emp_id=? AND (ts<? OR (ts=? AND id<?)) ORDER BY ts DESC, id DESC LIMIT 1').bind(ev.emp_id, ev.ts, ev.ts, ev.id).first();
      const next = await db.prepare('SELECT type, ts FROM events WHERE emp_id=? AND (ts>? OR (ts=? AND id>?)) ORDER BY ts, id LIMIT 1').bind(ev.emp_id, ev.ts, ev.ts, ev.id).first();
      if (next && !ALLOWED[state(prev?.type)].includes(next.type)) return err(`Bunu silmək ardıcıllığı pozur: əvvəl sonrakı qeydi (${hhmmd(next.ts)} ${LABEL[next.type].toLowerCase()}) silin`);
      await db.batch(['DELETE FROM events WHERE id=?', 'DELETE FROM admin_events WHERE event_id=?', 'DELETE FROM photos WHERE event_id=?'].map((q) => db.prepare(q).bind(ev.id)));
      return json({ ok: true });
    }
    if (!ev.adm) return err('İşçinin özünün (üz təsdiqli) qeydinin vaxtı dəyişdirilmir. Səhvdirsə, silib düzgün vaxtla yenisini əlavə edin.', 403);
    const ts = Number(body.ts);
    if (!Number.isFinite(ts) || ts > Date.now() + 60e3) return err('Vaxt səhvdir');
    const e = await fits(db, ev.emp_id, ev.type, ts, ev); if (e) return err(e);
    await db.batch([db.prepare('UPDATE events SET ts=? WHERE id=?').bind(ts, ev.id), db.prepare('UPDATE admin_events SET edited_at=? WHERE event_id=?').bind(Date.now(), ev.id)]);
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
