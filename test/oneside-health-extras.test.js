'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const H = require('../oneside/health-extras');
test('pct nearest-rank, nulls stay null', () => {
  assert.strictEqual(H.pct([], 0.5), null);
  assert.strictEqual(H.pct([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.5), 50);
  assert.strictEqual(H.pct([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9), 90);
  assert.strictEqual(H.pct([null, 'x', 5], 0.9), 5);
});
test('build ages and delays', () => {
  const now = Date.parse('2026-11-25T10:00:30Z');
  const r = H.build({ now, lastTickIso: '2026-11-25T10:00:00Z', lastWriteMs: now - 75e3, delays: [1000, 2000, 3000, 4000], gitHead: 'abc' });
  assert.strictEqual(r.lastTickAgeSec, 30);
  assert.strictEqual(r.barLagSec, 75);
  assert.strictEqual(r.alertDelayMs.n, 4);
  assert.strictEqual(r.alertDelayMs.p50, 2000);
  assert.strictEqual(r.alertDelayMs.p90, 4000);
  assert.strictEqual(r.gitHead, 'abc');
  assert.strictEqual(r.wsSockets, null);
});
test('build exposes bar coverage in health extras', () => {
  const barCoverage = { status: 'GAP', cutoff: '09:20 IST', expected: 2, withBars: 1, zeroBars: 1, missingSymbols: ['ACUTAAS'] };
  const r = H.build({ now: 1, barCoverage });
  assert.deepEqual(r.barCoverage, barCoverage);
});
test('build with nothing -> nulls, falls back to alerts delayMs', () => {
  const r = H.build({ now: 1, alerts: [{ delayMs: 7 }] });
  assert.strictEqual(r.lastTickAgeSec, null);
  assert.strictEqual(r.barLagSec, null);
  assert.strictEqual(r.alertDelayMs.p50, 7);
  const e = H.build({ now: 1 });
  assert.strictEqual(e.alertDelayMs.p50, null);
});
