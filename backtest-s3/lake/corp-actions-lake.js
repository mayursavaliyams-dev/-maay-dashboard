#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/lake/corp-actions-lake.js — DATA LAKE L2 corp_actions (DATA-LAKE.md §4): which big overnight moves of
 * F&O stocks 2012 → are EXCHANGE-VERIFIED corporate actions. Same frozen rule as backtest-s3/corp-actions.js (its
 * judge(), not a copy): NSE re-prices the open stock-option ladder by the adjustment factor and OI carries over.
 * Candidates + ladders come from the lake (l2_ladders.py: raw close moved ≥ 15 %, option ladders from opt_daily, every
 * strike). 0 network, 0 Dhan calls.
 *
 * Output: data-s3/lake/l2/corp_actions.json {at, rule, min, counts, rows[]} — rows: sym, ex_date, prev_opt_date,
 * gap_ratio, verdict (VERIFIED / NOT_ADJUSTED / UNCLEAR / NO_FO_DATA), verified, factor, mF, m1, oiKeep, pairs,
 * kind (always null: a factor alone cannot tell a split from a bonus), src. build_l2.py --tables corp_actions → Parquet.
 *
 *   node backtest-s3/lake/corp-actions-lake.js [--min 0.15]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { judge, RULE } = require('../corp-actions.js');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'data-s3', 'lake', 'l2', 'corp_actions.json');

/** one candidate {sym, exDate, prevOpt, gapRatio, before[], ex[]} → one corp_actions row */
function rowOf(c) {
  const j = c.before.length && c.ex.length ? judge(c.before, c.ex, c.gapRatio) : { verdict: 'NO_FO_DATA', factor: null };
  return { sym: c.sym, ex_date: c.exDate, prev_opt_date: c.prevOpt || null, gap_ratio: c.gapRatio, verdict: j.verdict, verified: j.verdict === 'VERIFIED',
    factor: j.factor == null ? null : j.factor, mF: j.mF == null ? null : j.mF, m1: j.m1 == null ? null : j.m1, oiKeep: j.oiKeep == null ? null : j.oiKeep,
    pairs: j.pairs == null ? null : j.pairs, kind: null, src: 'opt_daily re-pricing (corp-actions.js judge)' };
}

function main() {
  const i = process.argv.indexOf('--min'); const min = i > 0 ? process.argv[i + 1] : '0.15';
  const r = spawnSync('python', [path.join(__dirname, 'l2_ladders.py'), '--min', min], { encoding: 'utf8', maxBuffer: 512 << 20 });
  if (r.status !== 0) { console.error((r.stderr || r.error && r.error.message || 'python failed').trim()); process.exitCode = 1; return; }
  const input = JSON.parse(r.stdout);
  const rows = input.rows.map(rowOf);
  const counts = rows.reduce((a, x) => ((a[x.verdict] = (a[x.verdict] || 0) + 1), a), {});
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT + '.tmp', JSON.stringify({ at: new Date().toISOString(), rule: RULE, min: input.min, counts, rows }, null, 0));
  fs.renameSync(OUT + '.tmp', OUT);
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${rows.length} candidates`, JSON.stringify(counts));
}

if (require.main === module) main();
module.exports = { rowOf };
