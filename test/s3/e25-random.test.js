'use strict';
const test = require('node:test'), assert = require('node:assert');
const { randomTimes, lastAtOrBefore, controlRows } = require('../../backtest-s3/e25-random');

test('e25 random control: deterministic times in 09:20..15:00 IST, P0 from last tick, unmeasured without prior tick', () => {
  const day = '2026-11-10', a = randomTimes(day, 50), b = randomTimes(day, 50);
  assert.deepStrictEqual(a, b);
  const lo = Date.parse(day + 'T03:50:00Z'), hi = Date.parse(day + 'T09:30:00Z');
  for (const t of a) { assert.ok(t >= lo && t <= hi); assert.strictEqual((t - lo) % 60000, 0); }
  const ticks = [{ t: 1, ltp: 10 }, { t: 5, ltp: 0 }, { t: 9, ltp: 12 }];
  assert.strictEqual(lastAtOrBefore(ticks, 6), 10);
  assert.strictEqual(lastAtOrBefore(ticks, 0), null);
  const T = randomTimes(day, 1)[0];
  const tk = new Map([['NSE_FNO:1', [{ t: T - 1000, ltp: 100 }, { t: T + 60000, ltp: 160 }, { t: T + 120000, ltp: 90 }]]]);
  const [r] = controlRows(day, [{ id: 'x', rule: 'milestone 2X', key: 'NSE_FNO:1' }], tk);
  assert.strictEqual(r.P0, 100); assert.strictEqual(r.hit50, true); assert.strictEqual(r.fallMin, 2);
  const [u] = controlRows(day, [{ id: 'y', rule: 'cand2x', key: 'NSE_FNO:9' }], tk);
  assert.strictEqual(u.unmeasured, 'NO_TICK_BEFORE_T');
});
