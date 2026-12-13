// Saf məntiq (D1-siz): keçidlər və hesabat. Test: node scripts/test.mjs
export const TZ_OFFSET = 4 * 3600e3; // Bakı, UTC+4, yay saatı yoxdur

export const ALLOWED = {
  none: ['in'],
  out: ['in'],
  in: ['break_start', 'out'],
  break_start: ['break_end'],
  break_end: ['break_start', 'out'],
};

export const state = (lastType) => lastType || 'none';
export const bakuDate = (ts) => new Date(ts + TZ_OFFSET).toISOString().slice(0, 10);

// events: [{emp_id,type,ts}] artan ts ilə. Növbələri (in…out) qurur; tarix = gəliş günü (gecə növbəsi bölünmür).
export function shifts(events, now = Date.now()) {
  const out = [];
  const open = new Map();
  for (const e of events) {
    let s = open.get(e.emp_id);
    if (e.type === 'in') {
      if (s) { s.missingOut = true; out.push(finish(s, null, now)); }
      s = { emp_id: e.emp_id, in: e.ts, out: null, breakMs: 0, breaks: [], breakAt: null };
      open.set(e.emp_id, s);
    } else if (!s) continue; // gəlişsiz hadisə (hesabat aralığından kənar başlamış növbə)
    else if (e.type === 'break_start') s.breakAt = e.ts;
    else if (e.type === 'break_end' && s.breakAt) { s.breaks.push([s.breakAt, e.ts]); s.breakMs += e.ts - s.breakAt; s.breakAt = null; }
    else if (e.type === 'out') { out.push({ ...finish(s, e.ts, now), outId: e.id }); open.delete(e.emp_id); }
  }
  for (const s of open.values()) out.push(finish(s, null, now));
  return out.sort((a, b) => a.in - b.in);
}

function finish(s, outTs, now) {
  const end = outTs ?? (s.missingOut ? s.in : now);
  let breakMs = s.breakMs;
  if (s.breakAt) { s.breaks.push([s.breakAt, null]); breakMs += Math.max(0, end - s.breakAt); }
  const r = {
    emp_id: s.emp_id, date: bakuDate(s.in), in: s.in, out: outTs, breaks: s.breaks,
    breakMs, workMs: outTs ? Math.max(0, outTs - s.in - breakMs) : null,
    status: outTs ? 'closed' : s.missingOut ? 'missing_out' : 'open',
  };
  return r;
}

// Şəbəkə açarı: IPv4 tam ünvan, IPv6 ilk 64 bit (eyni Wi-Fi-dakı cihazlar fərqli IPv6 alır, prefiks eynidir).
export function netKey(ip) {
  ip = String(ip || '').trim().toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
  const m = ip.match(/^::ffff:(\d{1,3}(\.\d{1,3}){3})$/); if (m) return m[1];
  if (!ip.includes(':')) return null;
  const [a, b = ''] = ip.split('::');
  const head = a ? a.split(':') : [], tail = ip.includes('::') ? (b ? b.split(':') : []) : [];
  const full = ip.includes('::') ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  if (full.length !== 8) return null;
  return full.slice(0, 4).map((h) => (parseInt(h, 16) || 0).toString(16)).join(':') + '::/64';
}

// Üz təsdiqi: face-api 128 ölçülü deskriptor. Eyni adam adətən <0.45, fərqli adamlar >0.6.
export const FACE_MAX_DIST = 0.5;
export const validDesc = (d) => Array.isArray(d) && d.length === 128 && d.every((x) => typeof x === 'number' && Number.isFinite(x));
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
// samples: qeydiyyatda çəkilmiş deskriptorlar; probe: indiki üz. Ən yaxın nümunə həddən kiçikdirsə, eyni adamdır.
export const faceMatch = (samples, probe) => validDesc(probe) && samples.some((s) => dist(s, probe) < FACE_MAX_DIST);

// Üz nümunələri: { base: qeydiyyatda çəkilənlər (bir neçə görünüş, ən çox 20), auto: uğurlu təsdiqlərdən öyrənilən son 5 }
// Köhnə format (sadə massiv) base kimi oxunur.
export const parseFace = (txt) => { if (!txt) return null; const f = JSON.parse(txt); return Array.isArray(f) ? { base: f, auto: [] } : { base: f.base || [], auto: f.auto || [] }; };
export const allSamples = (f) => (f ? [...f.base, ...f.auto] : []);
export const addLook = (f, samples) => ({ base: [...(f?.base || []), ...samples].slice(-20), auto: f?.auto || [] });
// Təsdiqlənmiş üz artıq çox yaxın nümunə ilə üst-üstə düşmürsə, yadda saxlanır (saqqal, saç tədricən dəyişəndə tanınma pozulmasın)
export const learn = (f, probe) => {
  if (!f || !validDesc(probe) || !faceMatch(allSamples(f), probe)) return null;
  if (allSamples(f).some((s) => dist(s, probe) < 0.25)) return null;
  return { base: f.base, auto: [...f.auto, probe].slice(-5) };
};

// Canlılıq yoxlaması: hər dəfə təsadüfi 2 fərqli hərəkət
export const MOVES = ['left', 'right', 'mouth', 'blink'];
export const pickMoves = (rnd) => { const a = [...MOVES]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, 2); };

// ---- Əməkhaqqı: aylıq sabit maaş − gecikmə tutulması − əl ilə tutulmalar. Məbləğlər qəpiklə (tam ədəd).
export const validMonth = (ym) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym));
export const validHHMM = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t));
// Ayın ilk və son günü (YYYY-MM-DD)
export const monthRange = (ym) => { const [y, m] = ym.split('-').map(Number); return [`${ym}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)]; };

// Gecikmələr: hər günün İLK gəlişi iş başlama saatından güzəştdən çox gecdirsə, bütün gecikmə dəqiqələri sayılır.
// shiftRows: shifts() nəticəsi (date = Bakı günü, in = ms); start = "09:00"; grace = dəqiqə
export function lates(shiftRows, start, grace) {
  const [h, mi] = start.split(':').map(Number);
  const first = new Map();
  for (const s of shiftRows) if (!first.has(s.date) || s.in < first.get(s.date)) first.set(s.date, s.in);
  const out = [];
  for (const [date, inTs] of first) {
    const due = Date.parse(date + 'T00:00:00Z') - TZ_OFFSET + (h * 60 + mi) * 60e3;
    const min = Math.floor((inTs - due) / 60e3);
    if (min > grace) out.push({ date, min });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Erkən gedişlər: hər günün SON gedişi iş bitmə vaxtından (start + hours) güzəştdən çox tez olubsa, bütün tez getdiyi dəqiqələr.
// Gecə növbəsində bitmə ertəsi günə düşür (start + hours avtomatik keçir). Gedişi olmayan (açıq) növbə sayılmır.
export function earlies(shiftRows, start, hours, grace) {
  const [h, mi] = start.split(':').map(Number);
  const last = new Map();
  for (const s of shiftRows) if (s.out && (!last.has(s.date) || s.out > last.get(s.date))) last.set(s.date, s.out);
  const out = [];
  for (const [date, outTs] of last) {
    const due = Date.parse(date + 'T00:00:00Z') - TZ_OFFSET + (h * 60 + mi) * 60e3 + hours * 3600e3;
    const min = Math.floor((due - outTs) / 60e3);
    if (min > grace) out.push({ date, min });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Dəqiqəlik dərəcə = aylıq maaş / (ayda iş günü × gündəlik iş saatı × 60)
export function payroll({ salary_q, days, hours }, lateList, manual_q, earlyList = []) {
  const ok = salary_q > 0 && days > 0 && hours > 0, q = (min) => (ok ? Math.round(salary_q * min / (days * hours * 60)) : 0);
  const late_min = lateList.reduce((s, l) => s + l.min, 0), early_min = earlyList.reduce((s, l) => s + l.min, 0);
  const late_q = q(late_min), early_q = q(early_min);
  return { late_min, late_q, early_min, early_q, manual_q, net_q: salary_q - late_q - early_q - manual_q };
}

// ---- Vəzifələr: iş saatı start–end (Bakı vaxtı). end < start = gecə növbəsi (ertəsi gün bitir).
export const shiftHours = (start, end) => { const m = (t) => +t.slice(0, 2) * 60 + +t.slice(3); const d = (m(end) - m(start) + 1440) % 1440; return d / 60; };

// ---- Həftəlik cədvəl: 7 simvol, bazar ertəsindən bazara, '1' = iş günü, '0' = istirahət. Hər həftə təkrarlanır.
export const validWeek = (w) => /^[01]{7}$/.test(String(w));
const wdIdx = (date) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7; // B.e. = 0
export const isWorkDay = (week, date) => week[wdIdx(date)] === '1';
const monthDates = (ym) => { const [a, b] = monthRange(ym), n = +b.slice(8); return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`).filter((d) => d >= a); };
export const workDaysInMonth = (week, ym) => monthDates(ym).filter((d) => isWorkDay(week, d)).length;
// Gəlmədiyi iş günləri: bu gündən əvvəlki iş günlərindən gəlişi olmayanlar (bu gün hələ gələ bilər)
export const missedDays = (week, ym, attended, today) => monthDates(ym).filter((d) => d < today && isWorkDay(week, d) && !attended.has(d));
