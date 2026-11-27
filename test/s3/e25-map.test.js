'use strict';
const test = require('node:test'), assert = require('node:assert');
const { buildMap, coverDay, ruleOf } = require('../../backtest-s3/e25-map');

test('E25 map: same-day plan map, conflict, coverage reasons', () => {
  const r = (strike, key) => ({ sym: 'NIFTY', type: 'CE', strike, expiry: '2026-11-17', key });
  const m = buildMap([JSON.stringify({ rows: [r(25600, 'NSE_FNO:1'), r(25650, 'NSE_FNO:2')] }), 'bad json', JSON.stringify({ rows: [r(25600, 'NSE_FNO:1'), r(25650, 'NSE_FNO:9')] })]);
  assert.strictEqual(m.get('NIFTY|CE|25600|2026-11-17'), 'NSE_FNO:1'); assert.strictEqual(m.get('NIFTY|CE|25650|2026-11-17'), 'CONFLICT');
  const al = (strike, extra) => ({ rule: 'milestone', title: '2X from day low', price: 3, contract: { sym: 'NIFTY', type: 'CE', strike, expiry: '2026-11-17' }, ...extra });
  const c = coverDay([al(25600), al(25650), al(25700), al(25600, { price: null, fields: {} }), { rule: 'news' }], m, true);
  assert.deepStrictEqual(c['milestone-2'], { n: 4, mappable: 1, noTicks: 0, noPlan: 0, unmapped: 1, conflict: 1, noPrice: 1 });
  assert.strictEqual(coverDay([al(25600)], m, false)['milestone-2'].noTicks, 1);
  assert.strictEqual(coverDay([al(25600)], null, true)['milestone-2'].noPlan, 1);
  assert.strictEqual(ruleOf({ rule: 'milestone', title: '1.5X from day low' }), 'milestone-1.5'); assert.strictEqual(ruleOf({ rule: 'cand5x' }), 'cand5x');
});
