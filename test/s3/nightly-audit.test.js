'use strict';
const test = require('node:test'), assert = require('node:assert');
const { compare, pctDiff } = require('../../backtest-s3/nightly-audit.js');

const ev = (symbol, state, lane = null) => ({ type: 'event', symbol, state, lane });

test('identical live and replay -> MATCH', () => {
  const live = [{ type: 'ctx' }, ev('A', 'STARTING', 'ONE-SIDE'), ev('B', 'RUNNING'), ev('A', 'ENDED')];
  const rep = { events: { STARTING: 1, RUNNING: 1, ENDED: 1 }, phoneAlerts: { 'ONE-SIDE': 1 }, alerts: [{ symbol: 'A', state: 'STARTING', lane: 'ONE-SIDE' }] };
  const o = compare(live, rep);
  assert.equal(o.verdict, 'MATCH');
  assert.equal(o.liveEvents, 3);
  assert.equal(o.alerts.mismatchPct, 0);
});

test('a missing phone alert or count drift > 1 % -> MISMATCH with the symbol named', () => {
  const live = [ev('A', 'STARTING')];
  const rep = { events: { STARTING: 1 }, phoneAlerts: { 'LATE ONE-SIDE': 1 }, alerts: [{ symbol: 'A', state: 'STARTING', lane: 'LATE ONE-SIDE' }] };
  const o = compare(live, rep);
  assert.equal(o.verdict, 'MISMATCH');
  assert.deepEqual(o.alerts.onlyReplay, ['A|STARTING|LATE ONE-SIDE']);
  assert.ok(o.rows.find(r => r.kind === 'lane').flag);
});

test('pctDiff: 100 vs 101 is under 1 %, 100 vs 102 is over', () => {
  assert.ok(pctDiff(100, 101) <= 1);
  assert.ok(pctDiff(100, 102) > 1);
  assert.equal(pctDiff(0, 0), 0);
});
