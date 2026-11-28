'use strict';
const test = require('node:test'); const assert = require('node:assert');
const I = require('../../backtest-s3/e21-ib');
const MIN = 60000, d0 = 1e12;
const bars = Array.from({ length: 200 }, (_, k) => ({ t: d0 + k * MIN, o: 100, h: 101, l: 99, c: 100 }));
test('ib range', () => { const x = I.ib(bars, d0); assert.strictEqual(x.hi, 101); assert.strictEqual(x.lo, 99); });
test('ib null when too few bars', () => assert.strictEqual(I.ib(bars.slice(0, 30), d0), null));
test('keep: narrow + break up', () => {
  const b = bars.map((x) => ({ ...x })); b[100].c = 102;
  const r = I.keep({ side: 'UP', entryT: d0 + 101 * MIN }, b, d0, 10); assert.ok(r.keep && r.narrow && r.breaks);
  assert.ok(!I.keep({ side: 'DOWN', entryT: d0 + 101 * MIN }, b, d0, 10).keep);
});
test('keep: wide IB rejected; early entry ineligible', () => {
  const b = bars.map((x) => ({ ...x })); b[100].c = 102;
  assert.ok(!I.keep({ side: 'UP', entryT: d0 + 101 * MIN }, b, d0, 2).keep);
  assert.strictEqual(I.keep({ side: 'UP', entryT: d0 + 50 * MIN }, b, d0, 10).eligible, false);
});
