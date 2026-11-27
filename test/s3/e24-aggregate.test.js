'use strict';
const test = require('node:test'), assert = require('node:assert');
const { aggregate } = require('../../backtest-s3/e24-aggregate');

const tr = (s, state, rv, entryT, net, day) => ({ s, state, rv, entryT, net, R: net, optPct: net * 10, day });
test('E24 aggregate: first qualifying event per symbol/day, halves, gate never PROMISING without random', () => {
  const days = {
    '2026-01-05': { trades: [tr('A', 'RUNNING', null, 2, -1, '2026-01-05'), tr('A', 'STARTING', 3.5, 1, 2, '2026-01-05'), tr('B', 'STARTING', 1.6, 3, -0.5, '2026-01-05')] },
    '2026-02-05': { trades: [tr('A', 'STARTING', 2.2, 1, 1, '2026-02-05'), tr('C', 'RUNNING', 0.4, 2, 0.3, '2026-02-05')] },
  };
  const r = aggregate(days);
  assert.strictEqual(r.days, 2); assert.strictEqual(r.split, '2026-02-05');
  assert.strictEqual(r.variants.V3.n, 1); assert.strictEqual(r.variants.V2.n, 2); assert.strictEqual(r.variants.V15.n, 3);
  assert.strictEqual(r.variants.VRUN.n, 4); // A earliest STARTING (entryT 1), not later RUNNING
  assert.strictEqual(r.variants.VRUN.build.n, 2); assert.strictEqual(r.variants.VRUN.decide.n, 2);
  for (const v of Object.values(r.variants)) { assert.strictEqual(v.random, null); assert.notStrictEqual(v.verdict, 'PROMISING'); }
  assert.strictEqual(r.variants.V3.verdict, 'INSUFFICIENT_N');
});
