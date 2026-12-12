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
