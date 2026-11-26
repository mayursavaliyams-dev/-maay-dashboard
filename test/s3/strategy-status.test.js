'use strict';
const test = require('node:test'), assert = require('node:assert');
const { build } = require('../../backtest-s3/strategy-status.js');
test('every config strategy has a status and evidence rows resolve', () => {
  const o = build();
  assert.ok(o.strategies.length >= 10);
  for (const s of o.strategies) assert.ok(s.status);
  assert.equal(o.strategies.find(s => s.id === 'ONE-SIDE').status, 'NO EDGE');
  assert.equal(o.strategies.find(s => s.id === 'RANDOM').status, 'BASELINE');
  assert.ok(o.strategies.find(s => s.id === 'LATE11').evidence.length === 1);
});
