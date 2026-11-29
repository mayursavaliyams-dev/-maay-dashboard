'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { atr14, rvolAt, inIst, report } = require('../../backtest-s3/e29-run.js');

const T0 = Date.UTC(2026, 10, 23, 3, 45); // 09:15 IST
const at = (min) => T0 + min * 60000;
const day = (vol) => Array.from({ length: 60 }, (_, k) => ({ t: at(k), o: 1, h: 1, l: 1, c: 1, v: vol }));

test('atr14 = mean true range of 14 prior sessions, needs 15 dailies', () => {
  const d = Array.from({ length: 15 }, (_, i) => ({ h: 102, l: 100, c: 101 }));
  assert.strictEqual(atr14(d), 2);
  assert.strictEqual(atr14(d.slice(1)), null);
  const gap = d.map((x, i) => (i === 14 ? { h: 106, l: 105, c: 105.5 } : x)); // gap up: TR = 106 - 101 = 5
  assert.ok(Math.abs(atr14(gap) - (13 * 2 + 5) / 14) < 1e-12);
});

test('rvolAt compares same-time cumulative volume to the 20 prior days; < 20 days = null', () => {
  const prior = Array.from({ length: 20 }, () => day(10));
  assert.strictEqual(rvolAt(day(30), at(30), prior), 3);
  assert.strictEqual(rvolAt(day(30), at(30), prior.slice(1)), null);
  assert.strictEqual(rvolAt(day(30), at(30), Array.from({ length: 20 }, () => day(0))), null);
});

test('inIst guards 09:00-15:40 IST', () => {
  assert.strictEqual(inIst(at(-15)), true); // 09:00
  assert.strictEqual(inIst(at(385)), true); // 15:40
  assert.strictEqual(inIst(at(386)), false); // 15:41
  assert.strictEqual(inIst(at(-16)), false); // 08:59
});

test('report renders one row per trial with missing values as a dash', () => {
  const md = report({ from: 'a', to: 'b', sessions: 1, split: 's', universe: 2, missing: [], randomPoolN: 0, runs: 1, caveats: ['x'], createdAt: 'now', runtimeSec: 0,
    rows: [{ id: 'HAMMER_A', dir: 'UP', buildN: 0, buildPf: null, decideN: 0, decidePf: null, randomP95: null, win: null, monthsPos: null, hit15Pct: null, verdict: 'INSUFFICIENT_N' }] });
  assert.match(md, /\| HAMMER_A \| UP \| 0 \/ — \|/);
  assert.match(md, /INSUFFICIENT_N/);
});
