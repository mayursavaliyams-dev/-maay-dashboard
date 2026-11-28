'use strict';
// @test:unit @test:regression
/* A8 / A12 (2026-10-11): the frozen liquid-25 list is intact, and the gate never enables a family (INFO_ONLY even on a pass). */
const assert = require('assert');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = require('path').resolve(__dirname, '..').replace(/\\/g, '/');
const RUN = require(ROOT + '/bt-phase4-run.js');
const H = require(ROOT + '/bt-phase4.js');
const { evaluate, TRIALS } = require(ROOT + '/tools/a8-liquid25.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };

ok('frozen list hash matches its canonical JSON (25 names, window before 2026-04-10)', () => {
  const f = ROOT + '/bt-data/phase4/a8/liquid25.json';
  if (!fs.existsSync(f)) return;
  const F = JSON.parse(fs.readFileSync(f, 'utf8'));
  const canon = JSON.stringify({ rule: F.rule, window: F.window, excludedBadScale: F.excludedBadScale, list: F.list });
  assert.strictEqual(crypto.createHash('sha256').update(canon).digest('hex'), F.sha256);
  assert.strictEqual(F.list.length, 25);
  assert.ok(F.window.to < '2026-04-10');
});

/* synthetic trades: a family that clears PF / n / days / B0 must still come out INFO_ONLY */
function mk(family, i, net, b0net) {
  return { family, sym: `S${i % 40}`, day: `2026-05-${String(1 + (i % 28)).padStart(2, '0')}`, t: i, fold: 1, kind: 'stock', sim: { netRs: net, R: net / 1000, skipped: null }, b0Net: Array(20).fill(b0net) };
}
ok('a passing family is reported, never enabled', () => {
  const tr = []; const b0 = [];
  for (let i = 0; i < 60; i++) { const net = i % 3 === 0 ? -500 : 1000; tr.push(mk('F2', i, net, i % 2 ? -800 : 300)); for (let k = 0; k < 20; k++) b0.push({ family: 'F2', fold: 1, netRs: i % 2 ? -800 : 300 }); }
  const e = evaluate(tr, b0, RUN, H);
  assert.ok(/INFO_ONLY/.test(e.families.F2.decision), e.families.F2.decision);
  assert.notStrictEqual(e.families.F2.decision, 'PAPER ON');
});
ok('a losing family is INFO ONLY; trials = cuts × 14', () => {
  const tr = []; for (let i = 0; i < 40; i++) tr.push(mk('F3', i, i % 4 ? -900 : 500, 0));
  const e = evaluate(tr, [], RUN, H);
  assert.strictEqual(e.families.F3.decision, 'INFO ONLY');
  assert.strictEqual(e.trials.nTrials, TRIALS.cutsSoFar.length * 14);
});
console.log(`\na8-a12: ${n} checks passed`);
