'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { tiredTime, verdict, FROZEN } = require('../../backtest-s3/e17-run');
test('tiredTime picks first TIRING/ENDED after entry for the symbol', () => {
  const ev = [{ symbol: 'A', state: 'ENDED', closeT: 500 }, { symbol: 'A', state: 'TIRING', closeT: 300 }, { symbol: 'B', state: 'TIRING', closeT: 200 }, { symbol: 'A', state: 'RUNNING', closeT: 150 }, { symbol: 'A', state: 'TIRING', closeT: 100 }];
  assert.strictEqual(tiredTime(ev, 'A', 100), 300);
  assert.strictEqual(tiredTime(ev, 'C', 0), null);
});
test('verdict: no trades and gate failures', () => {
  assert.strictEqual(verdict([], [], null).verdict, 'NO TRADES');
  const t = Array.from({ length: 3 }, () => ({ day: '2026-06-01', net: -1, R: -1, optPct: 0 }));
  const v = verdict(t, [], 1); assert.strictEqual(v.verdict, 'NO EDGE'); assert.ok(v.fails.includes('n<100'));
});
test('frozen window and 12 cells', () => { assert.strictEqual(FROZEN.lanes.length * FROZEN.exits.length, 12); assert.strictEqual(FROZEN.seed, 1417); });
