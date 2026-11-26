'use strict';
const test = require('node:test');
const assert = require('node:assert');
const O = require('../oneside/optflow');

const row = (k, oi, prev, ltp = 10, vol = 100) => ({ symbol: 'X', strike: k, side: 'CE', oi, prevOi: prev, ltp, vol });
test('unusualOi needs +50% and 3x median', () => {
  const rows = [row(1, 1000, 1000), row(2, 1010, 1000), row(3, 990, 1000), row(4, 1600, 1000), row(5, 1400, 1000)];
  const r = O.unusualOi(rows);
  assert.deepStrictEqual(r.map((x) => x.strike), [4]);
  assert.strictEqual(r[0].side_action, 'WAIT');
});
test('unusualOi ignores missing prevOi / decreases', () => {
  assert.deepStrictEqual(O.unusualOi([row(1, 5, null), row(2, 10, 100)]), []);
});
test('premiumSpike needs underlying < 1% and +30%', () => {
  const base = new Map([['X|1|CE', 10]]);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, 0.5).length, 1);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, 1.2).length, 0);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 12.9)], base, 0.5).length, 0);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, null).length, 0);
});
test('volumeSpike 5x own average; no average -> no row', () => {
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 500)], new Map([['X|1|CE', 100]])).length, 1);
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 499)], new Map([['X|1|CE', 100]])).length, 0);
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 500)], new Map()).length, 0);
});
test('buildup four quadrants + null', () => {
  assert.strictEqual(O.buildup(1, 1), 'LONG_BUILDUP');
  assert.strictEqual(O.buildup(-1, 1), 'SHORT_BUILDUP');
  assert.strictEqual(O.buildup(1, -1), 'SHORT_COVERING');
  assert.strictEqual(O.buildup(-1, -1), 'LONG_UNWINDING');
  assert.strictEqual(O.buildup(0, 1), null);
  assert.strictEqual(O.buildup(null, 1), null);
});
test('flatten keeps ATM window and nulls missing fields', () => {
  const rows = [];
  for (let k = 90; k <= 110; k++) rows.push({ strike_price: k, underlying_spot_price: 100,
    call_options: { market_data: { ltp: 1, oi: 2, prev_oi: 1, volume: 3 }, option_greeks: { iv: 20 } }, put_options: { market_data: {} } });
  const f = O.flatten({ ok: true, expiry: '2026-12-29', rows }, 'X', 't', 2);
  assert.strictEqual(f.length, 10);
  assert.strictEqual(f.find((r) => r.side === 'PE').ltp, null);
  assert.deepStrictEqual(O.flatten({ ok: false }, 'X', 't'), []);
});
