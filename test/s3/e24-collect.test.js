'use strict';
const test = require('node:test'), assert = require('node:assert');
const { VARIANTS, pick } = require('../../backtest-s3/e24-collect');
test('pick = first qualifying event per symbol, variants nested', () => {
  const ev = [{ s: 'A', state: 'STARTING', rv: 1.6 }, { s: 'A', state: 'STARTING', rv: 3.5 }, { s: 'B', state: 'RUNNING', rv: null }, { s: 'C', state: 'STARTING', rv: 2.2 }];
  assert.deepStrictEqual(pick(ev, VARIANTS.V3).map((e) => e.s), ['A']);
  assert.deepStrictEqual(pick(ev, VARIANTS.V2).map((e) => e.s), ['A', 'C']);
  assert.deepStrictEqual(pick(ev, VARIANTS.V15).map((e) => e.s), ['A', 'C']);
  assert.deepStrictEqual(pick(ev, VARIANTS.VRUN).map((e) => e.s), ['A', 'B', 'C']);
});
