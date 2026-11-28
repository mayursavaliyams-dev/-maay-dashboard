'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { P, moveProfile, noiseAt, simNoise } = require('../../backtest-s3/e19-noise.js');
const MIN = 60000, d0 = 1e12;
const mk = (f, n = 361) => Array.from({ length: n }, (_, k) => { const c = f(k); return { t: d0 + k * MIN, o: k === 0 ? 100 : f(k - 1), h: Math.max(c, k === 0 ? 100 : f(k - 1)) + 0.01, l: Math.min(c, k === 0 ? 100 : f(k - 1)) - 0.01, c, v: 100 }; });
const prior = (n, amp) => Array.from({ length: n }, () => { const p = new Array(361).fill(amp); return p; });

test('moveProfile abs move from open', () => {
  const p = moveProfile(mk((k) => 100 - k * 0.01), d0);
  assert.ok(Math.abs(p[10] - 0.1) < 1e-9); assert.strictEqual(p.length, 361);
});
test('noiseAt needs >=14 prior', () => {
  assert.strictEqual(noiseAt(prior(13, 1), 40), null);
  assert.strictEqual(noiseAt(prior(14, 1), 40), 1);
});
test('no signal inside band; <14 prior -> none', () => {
  assert.strictEqual(simNoise(mk(() => 100.5), d0, prior(14, 1), 'A'), null);
  assert.strictEqual(simNoise(mk((k) => 100 + k * 0.05), d0, prior(13, 1), 'A'), null);
});
test('break up at m>=30, entry next open, exit B back inside band', () => {
  const f = (k) => (k < 40 ? 100 + (k >= 30 ? 2 : 0) : k < 60 ? 102 : 100.2);
  const r = simNoise(mk(f), d0, prior(14, 1), 'B');
  assert.strictEqual(r.side, 'UP'); assert.strictEqual(r.entryT, d0 + 31 * MIN); assert.strictEqual(r.how, 'BAND');
  assert.strictEqual(r.exit, 100.2); // bar 60 close inside -> exit bar 61 open = f(60)
});
test('no signal before 09:45 (m<30)', () => {
  const r = simNoise(mk((k) => (k < 20 ? 103 : 100)), d0, prior(14, 1), 'B');
  assert.strictEqual(r, null);
});
test('exit A VWAP cross for a short and time exit at 15:15', () => {
  const f = (k) => (k < 30 ? 100 : 97 - (k - 30) * 0.005);
  const r = simNoise(mk(f), d0, prior(14, 1), 'A');
  assert.strictEqual(r.side, 'DOWN'); assert.strictEqual(r.how, 'TIME');
  assert.ok(r.net > 1.0 && r.gross - r.net > 0.0599 && r.gross - r.net < 0.0601);
});
test('cost applied', () => { assert.strictEqual(P.costPct, 0.06); });
