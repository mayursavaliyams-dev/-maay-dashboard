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
test('LATE ONE-SIDE carries the identical-window E24 V3 row', () => {
  const late = build().strategies.find(s => s.id === 'LATE ONE-SIDE');
  const v3 = late.evidence.find(e => e.row === 'V3');
  assert.ok(v3, 'E24 V3 evidence present');
  assert.equal(v3.n, 1345);
  assert.equal(v3.verdict, 'NO EDGE');
  assert.match(late.status, /^NO EDGE \(E24 V3/);
});
