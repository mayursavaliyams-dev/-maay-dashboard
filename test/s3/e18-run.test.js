'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../../early915/rules');
const { dayTrades, verdict, FROZEN } = require('../../backtest-s3/e18-run');
const MIN = 60000;
function mk(day, base, brk) {
  const d0 = R.istMs(day, 555), bars = [];
  for (let k = 0; k < 375; k++) { const c = k < 5 ? base : k < 8 ? base + brk : base + brk * 2; bars.push({ t: d0 + k * MIN, o: c, h: c + 0.2, l: c - 0.2, c, v: 100 }); }
  return bars;
}
test('dayTrades skips stocks with fewer than 14 prior sessions', () => {
  const day = '2026-06-01', byDay = { A: { [day]: mk(day, 100, 1) } };
  assert.deepStrictEqual(dayTrades(day, [day], ['A'], { A: 2 }, byDay, { A: { [day]: 500 } }), []);
});
test('dayTrades trades a high-RVOL breakout', () => {
  const sessions = []; for (let i = 1; i <= 15; i++) sessions.push('2026-05-' + String(i).padStart(2, '0'));
  const day = '2026-06-01', byDay = { A: { [day]: mk(day, 100, 1) } }, vol = {}; for (const s of sessions) vol[s] = 100; vol[day] = 500;
  const out = dayTrades(day, sessions.concat(day), ['A'], { A: 5 }, byDay, { A: vol });
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0].side, 'UP');
});
test('verdict NO TRADES and frozen seed', () => {
  assert.strictEqual(verdict([], [], null).verdict, 'NO TRADES');
  assert.strictEqual(FROZEN.seed, 1418);
});
