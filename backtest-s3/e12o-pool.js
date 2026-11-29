#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e12o-pool.js - T286B step 4: pool the per-day E12O-<day>.json files (offline, 0 Dhan calls).
 * Reads the per-leg rows written by e12o-run.js (`legs`) and recomputes, per sub, the underlying PF and the option PF
 * over OPT1M legs only (STALE / ESTIMATE counted, never mixed in). Context only: no OOS split, no edge claim.
 *   node backtest-s3/e12o-pool.js [--dir reports/s3]
 */
const fs = require('fs');
const path = require('path');

const pfOf = (xs) => {
  let w = 0, l = 0;
  for (const x of xs) { if (x > 0) w += x; else l -= x; }
  return l > 0 ? +(w / l).toFixed(3) : null;
};
const mean = (xs) => (xs.length ? +(xs.reduce((a, x) => a + x, 0) / xs.length).toFixed(3) : null);

/** files = parsed E12O day objects; returns pooled rows per sub id (sub order kept from the first file). */
function pool(files) {
  const by = new Map();
  const days = [];
  let missingLegs = 0;
  for (const f of files) {
    days.push(...((f.window && f.window.days) || []));
    for (const r of f.result || []) {
      if (!by.has(r.id)) by.set(r.id, { id: r.id, def: r.def, legs: [] });
      if (!Array.isArray(r.legs)) { missingLegs++; continue; }
      by.get(r.id).legs.push(...r.legs);
    }
  }
  const rows = [...by.values()].map(({ id, def, legs }) => {
    const und = legs.map((x) => x.und).filter(Number.isFinite);
    const real = legs.filter((x) => x.label === 'OPT1M' && Number.isFinite(x.net)).map((x) => x.net);
    const cnt = (lab) => legs.filter((x) => x.label === lab).length;
    // random-direction baseline (same symbol / minutes, coin-flip CE/PE); legs without rnd fields -> not counted
    const rnd = legs.filter((x) => x.rndLabel === 'OPT1M' && Number.isFinite(x.rndNet)).map((x) => x.rndNet);
    return { id, def, n: legs.length, und: { pf: pfOf(und), meanNet: mean(und) },
      opt: { OPT1M: real.length, STALE: cnt('STALE'), ESTIMATE: cnt('ESTIMATE'), pf: pfOf(real), meanNet: mean(real) },
      rnd: { OPT1M: rnd.length, pf: pfOf(rnd), meanNet: mean(rnd) } };
  });
  return { days: [...new Set(days)].sort(), filesWithoutLegs: missingLegs, rows };
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--dir');
  const dir = path.resolve(__dirname, '..', i >= 0 ? args[i + 1] : 'reports/s3');
  const names = fs.readdirSync(dir).filter((n) => /^E12O-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  const files = names.map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')));
  const out = { study: 'S3-E12 option rerun pooled (T286B)', sources: names, ...pool(files),
    caveats: ['4 sessions max - context only, no out-of-sample, random baseline = coin-flip CE/PE at the same minutes, no edge claim',
      'only OPT1M legs in option PF; option cost 1 % premium round trip', 'survivorship: current F&O list', 'paper, INFO_ONLY'] };
  fs.writeFileSync(path.join(dir, 'E12O-pooled.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ days: out.days, filesWithoutLegs: out.filesWithoutLegs,
    rows: out.rows.map((r) => [r.id, r.n, r.und.pf, r.opt.OPT1M, r.opt.STALE, r.opt.ESTIMATE, r.opt.pf, r.opt.meanNet, r.rnd.OPT1M, r.rnd.pf, r.rnd.meanNet]) }));
}
if (require.main === module) main();
module.exports = { pool, pfOf };
