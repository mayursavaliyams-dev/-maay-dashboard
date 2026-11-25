'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { verdict, FROZEN } = require('../../backtest-s3/e21-run');
const tr = (net, day) => ({ net, day, R: net, optPct: 0 });
test('INSUFFICIENT_N when n<100', () => {
  const dec = Array.from({ length: 10 }, (_, i) => tr(i % 3 ? 1 : -0.5, '2026-06-0' + (i % 9 + 1)));
  const v = verdict(dec, [tr(1, '2026-01-05'), tr(-0.5, '2026-01-06')], [tr(0.1, '2026-06-01')], 1);
  assert.strictEqual(v.verdict, 'INSUFFICIENT_N'); assert.ok(v.fails.includes('n<100'));
});
test('no trades', () => assert.strictEqual(verdict([], [], [], null).verdict, 'NO TRADES'));
test('frozen seed/gate', () => { assert.strictEqual(FROZEN.seed, 1421); assert.strictEqual(FROZEN.gate.n, 100); });
