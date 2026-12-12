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
