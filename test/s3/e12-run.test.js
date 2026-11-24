'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { trade, stats, pfOf, SUB } = require('../../backtest-s3/e12-run');
const K = require('../../vendor/oneside-kit');

test('E12 has 18 frozen sub-lanes', () => assert.strictEqual(SUB.length, 18));
test('pfOf / stats', () => {
  assert.strictEqual(pfOf([2, -1]), 2);
  const s = stats([{ net: 2, r: 1 }, { net: -1, r: -0.5 }]);
  assert.strictEqual(s.n, 2); assert.strictEqual(s.pf, 2); assert.strictEqual(s.win, 50);
});
test('trade: long stopped out, cost applied', () => {
  const t0 = Date.UTC(2026, 10, 23, 4, 0);   // 09:30 IST
  const bars = [{ t: t0, o: 100, h: 100.2, l: 99.9, c: 100 }, { t: t0 + 60e3, o: 100, h: 100, l: 98, c: 98.5 }];
  const x = trade(bars, t0, 1, 2);   // risk 1 -> stop 99
  assert.ok(x && x.how === 'STOP'); assert.ok(Math.abs(x.net - (-1 - 0.06)) < 1e-9);
  assert.strictEqual(typeof K.istHHMM(t0), 'number');
});
