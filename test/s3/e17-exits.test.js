'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { simExit } = require('../../backtest-s3/e17-exits');
const M = 60000, T0 = 1000 * M;
const bar = (i, o, h, l, c) => ({ t: T0 + i * M, o, h, l, c });
const flat = (n, p) => Array.from({ length: n }, (_, i) => bar(i, p, p, p, p));
const EX = T0 + 200 * M;

test('X1 target hit exits at target; same-bar target+stop counts STOP', () => {
  const b = flat(5, 100); b[2] = bar(2, 100, 100.6, 99.9, 100.4);
  const r = simExit('X1', b, 'UP', T0, 1, EX); assert.strictEqual(r.how, 'TARGET'); assert.strictEqual(r.exit, 100.5);
  const b2 = flat(40, 100); b2[2] = bar(2, 100, 100.6, 99.4, 100);
  assert.strictEqual(simExit('X1', b2, 'UP', T0, 1, EX).how, 'STOP');
});
test('X1 DOWN side mirrors', () => {
  const b = flat(40, 100); b[3] = bar(3, 100, 100.1, 99.4, 99.6);
  const r = simExit('X1', b, 'DOWN', T0, 1, EX); assert.strictEqual(r.how, 'TARGET'); assert.strictEqual(r.exit, 99.5);
});
test('X2 exits 60 min after entry at that bar open', () => {
  const b = flat(100, 100); b[60] = bar(60, 100.2, 100.2, 100.2, 100.2);
  const r = simExit('X2', b, 'UP', T0, 1, EX); assert.strictEqual(r.how, 'TIME'); assert.strictEqual(r.holdMin, 60); assert.strictEqual(r.exit, 100.2);
});
test('X3 trail: +0.3 ATR moves stop to entry (next bar), later pullback exits at >= entry', () => {
  const b = flat(60, 100); b[2] = bar(2, 100, 100.35, 100, 100.3); b[3] = bar(3, 100.3, 100.3, 99.9, 100);
  const r = simExit('X3', b, 'UP', T0, 1, EX); assert.strictEqual(r.how, 'STOP'); assert.ok(r.exit >= 100 - 1e-9, 'exit ' + r.exit);
});
test('X3 no same-bar look-ahead: trigger bar itself cannot stop out at new level', () => {
  const b = flat(60, 100); b[2] = bar(2, 100, 100.4, 99.95, 100.1);
  const r = simExit('X3', b, 'UP', T0, 1, EX); assert.strictEqual(r.holdMin, 3); /* stop raised after bar 2 closes, hit on bar 3 not bar 2 */
});
test('X4 exits at the first bar open at/after tired time', () => {
  const b = flat(60, 100); b[10] = bar(10, 100.1, 100.1, 100.1, 100.1);
  const r = simExit('X4', b, 'UP', T0, 1, EX, { tiredT: T0 + 10 * M }); assert.strictEqual(r.how, 'STATE'); assert.strictEqual(r.exit, 100.1);
});
test('invalid atr/entry returns null', () => {
  assert.strictEqual(simExit('X1', flat(5, 100), 'UP', T0, 0, EX), null);
  assert.strictEqual(simExit('X1', flat(5, 100), 'UP', T0 + 999, 1, EX), null);
});
