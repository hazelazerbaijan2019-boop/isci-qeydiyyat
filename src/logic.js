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
    else if (e.type === 'out') { out.push(finish(s, e.ts, now)); open.delete(e.emp_id); }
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
