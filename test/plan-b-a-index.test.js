'use strict';
// @test:unit @test:regression
/* T20 (2026-10-13): PLAN-B option A index-only re-cut keeps only index trades of the 5 indices, counts itself as one more
   Bonferroni trial, and never enables a family. */
const assert = require('assert');
const fs = require('fs');
const ROOT = require('path').resolve(__dirname, '..'); // was old-PC hardcoded path
const H = require(ROOT + '/bt-phase4.js');
const { indexUniverse, collect, TRIALS_A } = require(ROOT + '/tools/plan-b-a-index.js');
const { TRIALS } = require(ROOT + '/tools/a8-liquid25.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };

ok('universe = kind index minus excluded, sorted', () => {
  const res = { coverage: { excluded: [{ sym: 'FINNIFTY' }], perUnderlying: [{ sym: 'NIFTY', kind: 'index' }, { sym: 'FINNIFTY', kind: 'index' }, { sym: 'ABB', kind: 'stock' }, { sym: 'BANKNIFTY', kind: 'index' }] } };
  assert.deepStrictEqual(indexUniverse(res), ['BANKNIFTY', 'NIFTY']);
});
ok('collect keeps index trades + their B0 draws only, skips error / excluded files', () => {
  const nb = 2;
  const t = (kind, day) => ({ family: 'F2', kind, day, sim: { netRs: 1 } });
  const results = [
    { trades: [t('index', '2026-05-04'), t('stock', '2026-05-05')], b0: [{ netRs: 1, kind: 'index', day: '2026-05-04' }, { netRs: 2, kind: 'index', day: '2026-05-04' }, { netRs: 3, kind: 'stock', day: '2026-05-05' }, { netRs: null, kind: 'stock', day: '2026-05-05' }] },
    { error: 'x', trades: [t('index', '2026-05-06')], b0: [] },
    { excluded: true, trades: [t('index', '2026-05-07')], b0: [] },
  ];
  const c = collect(results, H, nb);
  assert.strictEqual(c.trades.length, 1);
  assert.deepStrictEqual(c.trades[0].b0Net, [1, 2]);
  assert.strictEqual(c.b0.length, 2);
  assert.ok(c.b0.every((b) => b.kind === 'index'));
  assert.strictEqual(c.trades[0].fold, H.foldOf('2026-05-04'));
});
ok('this cut is one more Bonferroni trial; the A8 trial list is not changed', () => {
  assert.strictEqual(TRIALS_A.cutsSoFar.length, TRIALS.cutsSoFar.length + 1);
  assert.ok(!TRIALS.cutsSoFar.includes('PLAN-B A index-only'));
});
ok('stored result (if present): 0 Dhan calls, 5 indices, no family enabled', () => {
  const f = ROOT + '/bt-data/phase4/plan-b-a/result-index.json';
  if (!fs.existsSync(f)) return;
  const R = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(R.dhanCalls, 0);
  assert.deepStrictEqual(R.universe, ['BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTY', 'SENSEX']);
  for (const [k, fam] of Object.entries(R.families)) assert.ok(fam.decision !== 'PAPER ON' && !/ALERTS/.test(fam.decision), k + ' ' + fam.decision);
  assert.strictEqual(R.trials.nTrials, TRIALS_A.cutsSoFar.length * 14);
});
console.log(`\nplan-b-a-index: ${n} checks passed`);
