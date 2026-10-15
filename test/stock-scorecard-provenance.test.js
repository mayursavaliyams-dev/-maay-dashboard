'use strict';
/* @test:unit @test:regression — additive selected-series provenance; synthetic bars, no runtime IO or API. */
const assert = require('assert');
const { tradeOn } = require('../alert-scorecard');
const { simulate } = require('../bt-phase4-sim');
const D = '2026-10-09', IST = 330 * 60000;
const t = m => Date.parse(D + 'T00:00:00Z') - IST + m * 60000;
const cfg = { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: 915, tfMin: 1 };
const bars = [
  { t: t(600), m: 600, o: 100, h: 101, l: 99, c: 100 },
  { t: t(601), m: 601, o: 100, h: 101, l: 99, c: 100 },
  { t: t(602), m: 602, o: 100, h: 161, l: 99, c: 160 },
  { t: t(603), m: 603, o: 160, h: 180, l: 159, c: 179 },
];
const ctx = { day: D, sym: 'ABC', DATA: { spreadPct: () => ({ pct: 0 }), sessionsTo: () => 10 },
  lot: 10, capital: 25000, tick: 0.05, slipTicks: 0, staleMin: 3, cfg, spotAt: () => 100, step: 5,
  expiry: '2026-10-27', trail: () => () => false };
const alert = { at: t(601) + 20000 };
const base = { type: 'CE', strike: 100, src: 'Dhan official 1-min OHLC', bars };
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ok ' + name); };
ok('selected expiry is reported even when it differs from intended ctx expiry', () => {
  const r = tradeOn({ ...base, expiry: '2026-11-24' }, alert, ctx, 100);
  assert.strictEqual(r.expiry, '2026-11-24'); assert.strictEqual(r.measuredExpirySource, 'selected-series');
});
ok('unknown series expiry stays unknown and never inherits the intended contract', () => {
  for (const expiry of [undefined, null, '']) {
    const r = tradeOn({ ...base, expiry }, alert, ctx, 100);
    assert.strictEqual(r.expiry, null); assert.strictEqual(r.measuredExpirySource, null);
  }
});
ok('entry and exit timestamps use simulator next-minute entry and final exit candle end', () => {
  const r = tradeOn({ ...base, expiry: '2026-10-27' }, alert, ctx, 100);
  assert.strictEqual(r.entryAt, t(602)); assert.strictEqual(r.exitAt, t(603));
  assert(r.entryAt > alert.at && r.exitAt > r.entryAt);
});
ok('cost amount comes from same simulated trade and financial results are unchanged', () => {
  const r = tradeOn({ ...base, expiry: '2026-10-27' }, alert, ctx, 100);
  const expected = simulate({ path: bars.filter(b => b.m > 601), ref: 100, half: 0, tick: 0.05, slipTicks: 0,
    lot: 10, capital: 25000, cfg, trail: () => false, entryMs: t(602) });
  const round = x => Math.round(x * 100) / 100;
  assert.strictEqual(r.netRs, round(expected.netRs)); assert.strictEqual(r.chargesRs, round(expected.chargesRs));
  assert.strictEqual(r.fill, expected.fill); assert.strictEqual(r.lots, expected.lots); assert.strictEqual(r.exitWhy, expected.exitWhy);
});
ok('zero-lot diagnostic never claims hypothetical charges are actual trade costs', () => {
  const r = tradeOn({ ...base, expiry: '2026-10-27' }, alert, { ...ctx, capital: 500 }, 100);
  assert.strictEqual(r.zeroLot, true); assert.strictEqual(r.netRs, null); assert.strictEqual(r.chargesRs, null);
});
console.log(`stock-scorecard-provenance: ${n} tests passed`);
