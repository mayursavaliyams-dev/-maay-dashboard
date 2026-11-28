'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { verdict, FROZEN } = require('../../backtest-s3/e20-run');
test('verdict NO TRADES and frozen seed/gate', () => {
  assert.strictEqual(verdict([], [], null).verdict, 'NO TRADES');
  assert.strictEqual(FROZEN.seed, 1420);
  assert.strictEqual(FROZEN.gate.pf, 1.3);
  assert.strictEqual(FROZEN.gate.buildPf, 1.1);
});
test('verdict with trades but no p95 cannot be PROMISING', () => {
  const t = [{ net: 1, day: '2026-06-01' }, { net: -0.5, day: '2026-06-02' }];
  const v = verdict(t, t, null);
  assert.notStrictEqual(v.verdict, 'PROMISING');
  assert.ok(v.fails.includes('not>random p95'));
});
