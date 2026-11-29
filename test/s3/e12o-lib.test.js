'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../backtest-s3/e12o-lib');

const T0 = Date.UTC(2026, 10, 25, 4, 0); // 09:30 IST
const bars = [
  { t: T0, o: 100, h: 101, l: 99, c: 100, v: 50, oi: 1, firstFromCum: true },
  { t: T0 + 60e3, o: 102, h: 103, l: 101, c: 102, v: 0, oi: 1 },
  { t: T0 + 120e3, o: 110, h: 111, l: 109, c: 110, v: 20, oi: 1 },
];

test('real bar -> OPT1M, firstFromCum -> unverified volume label', () => {
  assert.deepStrictEqual(L.priceAt(bars, T0 + 120e3), { label: 'OPT1M', price: 110 });
  assert.deepStrictEqual(L.priceAt(bars, T0 + 5e3), { label: 'OPT1M_UNVERIFIED_VOL', price: 100 });
});

test('v=0 bar -> STALE, absent minute or no file -> MISSING', () => {
  assert.strictEqual(L.priceAt(bars, T0 + 60e3).label, 'STALE');
  assert.strictEqual(L.priceAt(bars, T0 + 600e3).label, 'MISSING');
  assert.strictEqual(L.priceAt(null, T0).label, 'MISSING');
});

test('optTrade labels and net after cost', () => {
  const r = L.optTrade(bars, T0, T0 + 120e3, 1);
  assert.strictEqual(r.label, 'OPT1M');
  assert.strictEqual(r.net, 9);
  assert.strictEqual(L.optTrade(bars, T0, T0 + 60e3, 1).label, 'STALE');
  const e = L.optTrade(bars, T0, T0 + 900e3, 1);
  assert.strictEqual(e.label, 'ESTIMATE');
  assert.strictEqual(e.net, null);
});
