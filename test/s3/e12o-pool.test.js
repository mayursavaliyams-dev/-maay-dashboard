'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { pool, pfOf } = require('../../backtest-s3/e12o-pool');

test('pool: legs from several days; option PF only from OPT1M legs', () => {
  const day = (d, legs) => ({ window: { days: [d] }, result: [{ id: 'X', def: 'x', legs }] });
  const p = pool([
    day('2026-11-25', [{ und: 1, label: 'OPT1M', net: 10 }, { und: -1, label: 'STALE', net: 99 }]),
    day('2026-11-26', [{ und: 2, label: 'OPT1M', net: -5 }, { und: -2, label: 'ESTIMATE', net: null }]),
  ]);
  assert.deepStrictEqual(p.days, ['2026-11-25', '2026-11-26']);
  const r = p.rows[0];
  assert.strictEqual(r.n, 4);
  assert.deepStrictEqual(r.opt, { OPT1M: 2, STALE: 1, ESTIMATE: 1, pf: 2, meanNet: 2.5 });
  assert.strictEqual(r.und.pf, 1);
  assert.strictEqual(p.filesWithoutLegs, 0);
});

test('pool: old file without legs is counted, not silently pooled; pfOf no loss -> null', () => {
  const p = pool([{ window: { days: ['2026-11-23'] }, result: [{ id: 'X', def: 'x', opt: {} }] }]);
  assert.strictEqual(p.filesWithoutLegs, 1);
  assert.strictEqual(p.rows[0].n, 0);
  assert.strictEqual(pfOf([1, 2]), null);
});
