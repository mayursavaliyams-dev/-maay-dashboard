'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { drawCounts, pooled, daySeed } = require('../../backtest-s3/e10-baseline');

const t0 = 1782895440000;
const up = [{ t: t0, h: 100, l: 100, c: 100 }, { t: t0 + 60e3, h: 102, l: 100, c: 101 }];
const dn = [{ t: t0, h: 100, l: 100, c: 100 }, { t: t0 + 60e3, h: 100, l: 98, c: 99 }];

test('drawCounts: same bar time, same dir, deterministic per seed', () => {
  const ev = [{ t: t0, dir: 1 }];
  const a = drawCounts(ev, { A: up, B: dn }, { A: 2, B: 2 }, 7, 50);
  const b = drawCounts(ev, { A: up, B: dn }, { A: 2, B: 2 }, 7, 50);
  assert.deepStrictEqual(a, b);
  for (let d = 0; d < 50; d++) assert.strictEqual(a.tgt[d] + a.stp[d], 1);
  assert.ok(a.tgt.some((x) => x === 1) && a.stp.some((x) => x === 1));
});

test('drawCounts: no bar at event time or ATR missing -> unresolved', () => {
  const c = drawCounts([{ t: t0 + 999, dir: 1 }], { A: up }, { A: 2 }, 1, 5);
  assert.deepStrictEqual(c, { tgt: [0, 0, 0, 0, 0], stp: [0, 0, 0, 0, 0] });
  const z = drawCounts([{ t: t0, dir: 1 }], { A: up }, { A: 0 }, 1, 3);
  assert.deepStrictEqual(z, { tgt: [0, 0, 0], stp: [0, 0, 0] });
});

test('pooled sums per draw across days before precision', () => {
  const p = pooled([{ tgt: [1, 0], stp: [0, 1] }, { tgt: [1, 1], stp: [2, 0] }]);
  // draw0: 2/(2+2)=0.5, draw1: 1/(1+1)=0.5
  assert.strictEqual(p.mean, 0.5);
  assert.strictEqual(p.p95, 0.5);
  assert.strictEqual(pooled([]).mean, null);
});

test('daySeed = 42 + yyyymmdd', () => { assert.strictEqual(daySeed('2026-07-01'), 42 + 20260701); });
