'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { summarize } = require('../../backtest-s3/e12o-run');
const { trade } = require('../../backtest-s3/e12-run');

test('summarize: option PF only from OPT1M legs; STALE/ESTIMATE counted, not mixed in', () => {
  const und = (net) => ({ net, r: net, how: 'EXIT1515' });
  const s = summarize([
    { und: und(1), opt: { label: 'OPT1M', net: 10 } },
    { und: und(-1), opt: { label: 'OPT1M', net: -5 } },
    { und: und(2), opt: { label: 'STALE', net: 50 } },
    { und: und(-2), opt: { label: 'ESTIMATE', net: null } },
  ]);
  assert.deepStrictEqual(s.opt, { OPT1M: 2, STALE: 1, ESTIMATE: 1, total: 4, pf: 2, meanNet: 2.5 });
  assert.strictEqual(s.underlying.n, 4);
  assert.deepStrictEqual(summarize([]).opt, { OPT1M: 0, STALE: 0, ESTIMATE: 0, total: 0, pf: null, meanNet: null });
});

test('e12 trade() also returns entry/exitT for the option leg (net unchanged)', () => {
  const T = Date.UTC(2026, 10, 25, 4, 0);
  const bars = [0, 1, 2].map((i) => ({ t: T + i * 60e3, o: 100 + i, h: 100.5 + i, l: 99.8 + i, c: 100 + i }));
  const r = trade(bars, T, 1, 10);
  assert.strictEqual(r.entry, 100);
  assert.strictEqual(r.entryT, T);
  assert.strictEqual(r.exitT, T + 120e3);
  assert.strictEqual(r.how, 'LASTBAR(15:14)');
  assert.ok(Math.abs(r.net - (2 - 0.06)) < 1e-9);
});
