'use strict';
/* best-of-best.mount.js — "BEST OF BEST" dashboard facilities (owner order 2026-10-24).
   Read-only routes over S3 report JSON + S1 alerts-engine scorecard. 0 Dhan calls.
   Run: node test/best-of-best.mount.test.js */
// @test:unit @test:regression
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'best-of-best.mount'));

let N = 0;
const ok = (c, m) => { N++; assert.ok(c, m); };

console.log('best-of-best.mount');

// ── no-repaint ─────────────────────────────────────────────────────────────
const nr = M.noRepaint();
if (nr.ok) {
  ok(typeof nr.censusDay === 'string', 'no-repaint censusDay is string');
  ok(Array.isArray(nr.rows), 'no-repaint rows is array');
  ok(nr.aggregate != null, 'no-repaint aggregate present');
  ok(nr.perRule != null, 'no-repaint perRule present (or null if scorecard absent)');
  ok(typeof nr.asOf === 'string', 'no-repaint asOf present');
  ok(typeof nr.source === 'string', 'no-repaint source path present');
  // per-day rows: sampled days have recallEarly + lead minutes
  const sampled = nr.rows.filter(r => r.bars === 'sampled');
  ok(sampled.length >= 0, 'no-repaint sampled-day rows count readable');
  for (const r of sampled.slice(0, 3)) {
    ok(typeof r.day === 'string', 'row day is string');
    ok(r.moves2x != null, 'row moves2x present');
  }
  if (nr.perRule) {
    const keys = Object.keys(nr.perRule);
    ok(keys.length >= 1, 'perRule has >= 1 rule');
    /* A rule with no measured trade has NO PF - null, never 0. The empty
       build (only ops rules fired, all 0 trades) is the honest case. */
    for (const k of keys) {
      const g = nr.perRule[k];
      ok(g.n != null, 'perRule rule n present (trades)');
      if (g.n > 0) {
        ok(g.pf != null, 'perRule rule pf present when it has trades');
        ok(g.randomB0 != null, 'perRule rule randomB0 present');
        ok(g.pct2x != null, 'perRule rule pct2x present (2X reach)');
        ok(g.pct5x != null, 'perRule rule pct5x present (5X reach)');
      } else {
        ok(g.pf === null, 'perRule rule with 0 trades has pf = null');
      }
    }
  }
} else {
  ok(typeof nr.error === 'string', 'no-repaint 404 carries an error code');
  ok(typeof nr.hint === 'string', 'no-repaint 404 carries a hint');
}

// ── ticks ──────────────────────────────────────────────────────────────────
const tk = M.ticks();
if (tk.ok) {
  ok(typeof tk.day === 'string', 'ticks day is string');
  ok(Array.isArray(tk.days), 'ticks days is array');
  ok(tk.days.length >= 1, 'ticks has ≥ 1 day');
  const d0 = tk.days[0];
  ok(typeof d0.day === 'string', 'tick day row has day');
  ok(d0.manifest && typeof d0.manifest.totalDrops === 'number', 'tick manifest totalDrops present');
  ok(d0.tickCheck != null, 'tick per-tick sample check present');
  ok(typeof tk.anyFail === 'boolean', 'ticks anyFail is boolean');
} else {
  ok(tk.error === 'NO_TICK_REPORT', 'ticks 404 code correct');
}

// ── ai-agents ──────────────────────────────────────────────────────────────
const aa = M.aiAgents();
if (aa.ok) {
  ok(typeof aa.day === 'string', 'ai-agents day is string');
  ok(typeof aa.totalTrades === 'number', 'ai-agents totalTrades present');
  ok(Array.isArray(aa.rows), 'ai-agents rows present (closed trades)');
  ok(aa.summary != null, 'ai-agents summary present');
  ok(Array.isArray(aa.pipeline), 'ai-agents pipeline present');
  ok(aa.pipeline.length === 5, 'ai-agents pipeline has exactly 5 stages');
  ok(aa.pipeline[0].name === 'NEWS SCOUT', 'pipeline stage 1 = NEWS SCOUT');
  ok(aa.pipeline[4].name === 'EXECUTOR', 'pipeline stage 5 = EXECUTOR');
  ok(aa.params != null, 'ai-agents params disclosed');
  ok(aa.params.tpPct === 40, 'ai-agents params tpPct = 40');
  ok(aa.params.slPct === 20, 'ai-agents params slPct = 20');
  ok(aa.params.minProb === 65, 'ai-agents params minProb = 65');
  // ledger live: may be null when data/ai-agents-trades.json is absent
  if (aa.ledgerLive) {
    ok(typeof aa.ledgerLive.total === 'number', 'ledgerLive total is number');
    ok(Array.isArray(aa.ledgerLive.last5), 'ledgerLive last5 is array');
  }
  // row shape (160 closed trades)
  if (aa.rows.length) {
    const r0 = aa.rows[0];
    ok(r0.inst && r0.side && r0.strike != null, 'ai-agents row has inst/side/strike');
    ok(typeof r0.exitType === 'string', 'ai-agents row has exitType');
    ok(r0.factors != null, 'ai-agents row has factors (oi/news/pcr/greeks/iv)');
  }
} else {
  ok(aa.error === 'NO_AI_AGENTS_REPORT', 'ai-agents 404 code correct');
}

// ── mount shape ────────────────────────────────────────────────────────────
ok(typeof M.mount === 'function', 'mount is exported');

console.log(`best-of-best.mount: ${N} checks passed`);
