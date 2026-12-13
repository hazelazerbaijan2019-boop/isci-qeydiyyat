import assert from 'node:assert/strict';
import { shifts, bakuDate, ALLOWED } from '../src/logic.js';
const H = 3600e3, t0 = Date.UTC(2026, 11, 11, 5); // Bakı 09:00
const ev = [
  { emp_id: 1, type: 'in', ts: t0 },
  { emp_id: 1, type: 'break_start', ts: t0 + 4 * H },
  { emp_id: 1, type: 'break_end', ts: t0 + 5 * H },
  { emp_id: 1, type: 'out', ts: t0 + 9 * H },
  { emp_id: 2, type: 'in', ts: t0 + 15 * H }, // Bakı 00:00 → növbəti gün
  { emp_id: 2, type: 'in', ts: t0 + 30 * H }, // çıxışı unudulub
];
const s = shifts(ev, t0 + 31 * H);
assert.equal(s.length, 3);
assert.equal(s[0].workMs, 8 * H); assert.equal(s[0].breakMs, 1 * H); assert.equal(s[0].date, '2026-12-11');
assert.equal(s[1].status, 'missing_out'); assert.equal(s[1].date, '2026-12-12');
assert.equal(s[2].status, 'open'); assert.equal(s[2].workMs, null);
assert.equal(bakuDate(Date.UTC(2026, 11, 11, 20, 30)), '2026-12-12');
assert.deepEqual(ALLOWED.break_start, ['break_end']);
console.log('ok');
import { netKey } from '../src/logic.js';
assert.equal(netKey('85.132.1.2'), '85.132.1.2');
assert.equal(netKey('2a02:4780:0a:c0de::1'), '2a02:4780:a:c0de::/64');
assert.equal(netKey('2a02:4780:a:c0de:1234:5678:9abc:def0'), '2a02:4780:a:c0de::/64');
assert.equal(netKey('::ffff:10.0.0.1'), '10.0.0.1');
assert.equal(netKey('bad'), null);
console.log('net ok');
import { faceMatch, validDesc } from '../src/logic.js';
const A = Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.1);
const near = A.map((x) => x + 0.02), far = A.map((x, i) => x + (i % 2 ? 0.08 : -0.08));
assert.ok(validDesc(A)); assert.ok(!validDesc(A.slice(1))); assert.ok(!validDesc([...A.slice(1), NaN]));
assert.ok(faceMatch([far, A], near)); assert.ok(!faceMatch([far], near)); assert.ok(!faceMatch([A], 'x'));
console.log('face ok');
import { parseFace, allSamples, addLook, learn, pickMoves, MOVES } from '../src/logic.js';
{
  const B = Array.from({ length: 128 }, (_, i) => Math.cos(i) * 0.1);
  const legacy = parseFace(JSON.stringify([B])); assert.equal(legacy.base.length, 1); assert.equal(legacy.auto.length, 0);
  const two = addLook(legacy, [A]); assert.equal(allSamples(two).length, 2); // saqqallı + saqqalsız
  assert.equal(addLook(null, Array(25).fill(B)).base.length, 20);
  assert.equal(learn(two, B.map((x) => x + 0.001)), null);             // demək olar eyni: öyrənmir
  const drift = B.map((x, i) => x + (i % 2 ? 0.03 : -0.03));           // azca dəyişib, amma tanınır
  const l = learn(two, drift); assert.ok(l && l.auto.length === 1);
  assert.equal(learn(two, far.map((x) => x + 0.5)), null);             // başqa adam: öyrənmir
  let f = two; for (let k = 0; k < 8; k++) f = learn(f, B.map((x, i) => x + (i % 2 ? 1 : -1) * (0.026 + k * 0.0001) * ((k % 3) + 1))) || f;
  assert.ok(f.auto.length <= 5);
  for (let k = 0; k < 50; k++) { const m = pickMoves((n) => Math.floor(Math.random() * n)); assert.equal(m.length, 2); assert.notEqual(m[0], m[1]); assert.ok(m.every((x) => MOVES.includes(x))); }
  console.log('looks ok');
}
import { lates, payroll, monthRange, validMonth, validHHMM } from '../src/logic.js';
{
  const M = 60e3, day = (d, hh, mm) => Date.UTC(2026, 11, d, hh - 4, mm); // Bakı vaxtı → UTC ms
  const rows = [
    { date: '2026-12-01', in: day(1, 9, 3) },   // 3 dəq: güzəştdə (5)
    { date: '2026-12-02', in: day(2, 9, 20) },  // 20 dəq gecikmə
    { date: '2026-12-02', in: day(2, 14, 0) },  // eyni günün 2-ci gəlişi sayılmır
    { date: '2026-12-03', in: day(3, 8, 50) },  // tez gəlib
    { date: '2026-12-04', in: day(4, 10, 0) },  // 60 dəq
  ];
  const L = lates(rows, '09:00', 5);
  assert.deepEqual(L, [{ date: '2026-12-02', min: 20 }, { date: '2026-12-04', min: 60 }]);
  assert.deepEqual(lates(rows, '09:00', 30), [{ date: '2026-12-04', min: 60 }]);
  // 1040 AZN, 26 gün × 8 saat → dəqiqəsi 1040/12480 = 0.0833 AZN; 80 dəq = 6.67 AZN
  const p = payroll({ salary_q: 104000, days: 26, hours: 8 }, L, 5000);
  assert.deepEqual(p, { late_min: 80, late_q: 667, early_min: 0, early_q: 0, brk_min: 0, brk_q: 0, manual_q: 5000, net_q: 104000 - 667 - 5000 });
  assert.equal(payroll({ salary_q: 0, days: 26, hours: 8 }, L, 0).late_q, 0);
  assert.deepEqual(monthRange('2026-02'), ['2026-02-01', '2026-02-28']); assert.deepEqual(monthRange('2026-12'), ['2026-12-01', '2026-12-31']);
  assert.ok(validMonth('2026-12') && !validMonth('2026-13') && !validMonth('x'));
  assert.ok(validHHMM('09:00') && validHHMM('23:59') && !validHHMM('24:00') && !validHHMM('9:00'));
  console.log('pay ok');
}
import { shiftHours } from '../src/logic.js';
assert.equal(shiftHours('09:00', '18:00'), 9); assert.equal(shiftHours('22:00', '06:00'), 8); assert.equal(shiftHours('09:30', '13:45'), 4.25); assert.equal(shiftHours('09:00', '09:00'), 0);
console.log('pos ok');
import { validWeek, isWorkDay, workDaysInMonth, missedDays } from '../src/logic.js';
{
  const W = '1111110'; // B.e.–Ş. iş, bazar istirahət
  assert.ok(validWeek(W) && !validWeek('111111') && !validWeek('11111102'));
  assert.ok(isWorkDay(W, '2026-12-14')); // bazar ertəsi
  assert.ok(!isWorkDay(W, '2026-12-13')); // bazar
  assert.equal(workDaysInMonth(W, '2026-12'), 27); // dekabr 2026: 31 gün, 4 bazar
  assert.equal(workDaysInMonth('1111100', '2026-02'), 20);
  // 1–5 dekabr (Ç.a.–Ş.) iş günü; 1, 2, 4 gəlib → 3 və 5 gəlməyib; 6-sı (bazar) bu gündür, sayılmır
  assert.deepEqual(missedDays(W, '2026-12', new Set(['2026-12-01', '2026-12-02', '2026-12-04']), '2026-12-06'), ['2026-12-03', '2026-12-05']);
  console.log('week ok');
}
import { earlies } from '../src/logic.js';
{
  const at = (d, hh, mm) => Date.UTC(2026, 11, d, hh - 4, mm); // Bakı → UTC
  const rows = [
    { date: '2026-12-01', in: at(1, 9, 0), out: at(1, 17, 57) },  // 3 dəq tez: güzəştdə
    { date: '2026-12-02', in: at(2, 9, 0), out: at(2, 12, 0) },   // günorta çıxıb…
    { date: '2026-12-02', in: at(2, 13, 0), out: at(2, 18, 0) },  // …qayıdıb vaxtında gedib: son gediş sayılır
    { date: '2026-12-03', in: at(3, 9, 0), out: at(3, 17, 30) },  // 30 dəq tez
    { date: '2026-12-04', in: at(4, 9, 0), out: null, status: 'open' }, // hələ açıq (18 saat keçməyib) növbə sayılmır
  ].map((r) => ({ breaks: [], ...r }));
  assert.deepEqual(earlies(rows, '09:00', 9, 5, at(4, 20, 0)), [{ date: '2026-12-03', min: 30 }]);
  // «Gedirəm» vurmadan getdi: 18 saat sonra son qeyd anında (fasilə sonu 14:00) getmiş sayılır → 18:00-a 240 dəq
  const gone = [{ date: '2026-12-04', in: at(4, 9, 0), out: null, status: 'open', breaks: [[at(4, 13, 0), at(4, 14, 0)]] }];
  assert.deepEqual(earlies(gone, '09:00', 9, 5, at(5, 8, 0)), [{ date: '2026-12-04', min: 240, noOut: true }]);
  assert.deepEqual(earlies([{ ...gone[0], status: 'missing_out' }], '09:00', 9, 5, at(4, 15, 0)), [{ date: '2026-12-04', min: 240, noOut: true }]);
  // gecə növbəsi 22:00 + 8 saat = 06:00 ertəsi gün; 05:00-da gedib → 60 dəq
  assert.deepEqual(earlies([{ date: '2026-12-05', in: at(5, 22, 0), out: at(6, 5, 0), breaks: [] }], '22:00', 8, 5), [{ date: '2026-12-05', min: 60 }]);
  const p = payroll({ salary_q: 104000, days: 26, hours: 8 }, [], 0, [{ date: 'x', min: 30 }]);
  assert.equal(p.early_q, 250); assert.equal(p.net_q, 104000 - 250);
  console.log('early ok');
}
import { dutyDate, overBreaks, matchFace, consistent, sameDesc } from '../src/logic.js';
{
  const at = (d, hh, mm) => Date.UTC(2026, 11, d, hh - 4, mm);
  // gecə növbəsi 22:00: 00:10-da gələn dünənki növbəyə aiddir → 130 dəq gecikmə
  assert.equal(dutyDate(at(6, 0, 10), '22:00'), '2026-12-05');
  assert.equal(dutyDate(at(5, 21, 50), '22:00'), '2026-12-05');
  assert.equal(dutyDate(at(5, 9, 20), '09:00'), '2026-12-05');
  assert.equal(dutyDate(at(5, 23, 30), '00:30'), '2026-12-06'); // 00:30 növbəsinə tez gəlib
  assert.deepEqual(lates([{ date: dutyDate(at(6, 0, 10), '22:00'), in: at(6, 0, 10) }], '22:00', 5), [{ date: '2026-12-05', min: 130 }]);
  // fasilə limiti 60: 3 saat fasilə → 120 dəq artıq
  const H = 3600e3;
  assert.deepEqual(overBreaks([{ date: 'a', breakMs: 3 * H }, { date: 'b', breakMs: 0.5 * H }, { date: 'b', breakMs: 0.4 * H }], 60), [{ date: 'a', min: 120 }]);
  assert.deepEqual(overBreaks([{ date: 'a', breakMs: 3 * H }], 0), []);
  const p = payroll({ salary_q: 104000, days: 26, hours: 8 }, [], 0, [], [{ date: 'a', min: 120 }]);
  assert.equal(p.brk_q, 1000); assert.equal(p.net_q, 103000);
  // üz: öyrənilmiş nümunələr base-dən uzaqlaşa bilmir
  const B = Array.from({ length: 128 }, (_, i) => Math.cos(i) * 0.1);
  const step = (k) => B.map((x, i) => x + (i % 2 ? 1 : -1) * k / Math.sqrt(128)); // base-dən məsafə = k
  const f = { base: [B], auto: [step(0.55)] };
  assert.ok(matchFace(f, step(0.45)));            // base-ə yaxın
  assert.ok(matchFace(f, step(0.58)));            // auto-ya yaxın, base-ə < 0.6
  assert.ok(!matchFace(f, step(0.7)));            // auto-ya 0.15, amma base-dən 0.7: rədd
  assert.equal(learn(f, step(0.48)), null);       // base-dən 0.45-dən uzaq: öyrənmir
  assert.ok(learn({ base: [B], auto: [] }, step(0.3)));
  // qeydiyyat kadrları eyni adam olmalıdır
  const C = B.map((x, i) => x + (i % 3 ? 0.09 : -0.09));
  assert.ok(consistent([B, step(0.2), step(0.3)])); assert.ok(!consistent([B, step(0.2), C]));
  assert.ok(sameDesc(B, [...B])); assert.ok(!sameDesc(B, step(0.05)));
  console.log('guard ok');
}

// ---- icazəli günlər
{
  const { offDays, validDate } = await import('../src/logic.js');
  const lv = [
    { emp_id: 1, kind: 'mez', from_d: '2026-11-28', to_d: '2026-12-02' },
    { emp_id: null, kind: 'bay', from_d: '2026-12-31', to_d: '2027-01-01' },
    { emp_id: 2, kind: 'xes', from_d: '2026-12-10', to_d: '2026-12-10' },
  ];
  const m = offDays(lv, 1, '2026-12-01', '2026-12-31');
  assert.deepEqual([...m], [['2026-12-01', 'mez'], ['2026-12-02', 'mez'], ['2026-12-31', 'bay']]);
  assert.deepEqual([...offDays(lv, 2, '2026-12-01', '2026-12-31').keys()].sort(), ['2026-12-10', '2026-12-31']);
  assert.ok(validDate('2026-02-28') && !validDate('2026-13-01') && !validDate('x'));
  console.log('leave ok');
}
