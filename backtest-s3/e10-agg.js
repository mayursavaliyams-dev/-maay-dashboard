'use strict';
/* E10 aggregate (STRATEGY-S3-E10 sections 6/13/14). Pure read of data-s3/e10/out-<v>-<day>.json, no tuning.
   precision = target-first share of RESOLVED events (out 1 / (1+0)); false% = 1 - precision; unresolved shown.
   minEarlier = median over matched events (V1 only); option PF from opt.pnlRs (after costs, section 4/12), OOS-only data.
   Random baseline (e11 randomBaseline) is a separate step, not here. */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'data-s3', 'e10');
const WINDOWS = { learn: ['2025-11-03', '2026-06-30'], oos: ['2026-07-01', '2026-11-23'] };

function median(xs) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function pf(xs) { let w = 0, l = 0; for (const x of xs) { if (x > 0) w += x; else l -= x; } return l > 0 ? w / l : (w > 0 ? Infinity : null); }
function summarize(rows) {
  let tgt = 0, stp = 0, unres = 0;
  const me = [], pnl = [], byYear = {};
  let unmatched = 0, optUnmeasured = 0;
  for (const r of rows) {
    const y = new Date(r.t + 19800e3).toISOString().slice(0, 4);
    const Y = byYear[y] || (byYear[y] = { n: 0, tgt: 0, stp: 0, optSum: 0, optN: 0 });
    Y.n++;
    if (r.out === 1) { tgt++; Y.tgt++; } else if (r.out === 0) { stp++; Y.stp++; } else unres++;
    if (r.minEarlier === null || r.minEarlier === undefined) unmatched++; else me.push(r.minEarlier);
    if (r.opt && Number.isFinite(r.opt.pnlRs)) { pnl.push(r.opt.pnlRs); Y.optSum += r.opt.pnlRs; Y.optN++; } else optUnmeasured++;
  }
  const res = tgt + stp;
  for (const Y of Object.values(byYear)) { const rr = Y.tgt + Y.stp; Y.precision = rr ? Y.tgt / rr : null; Y.optSign = Y.optN ? Math.sign(Y.optSum) : null; }
  return { n: rows.length, resolved: res, unresolved: unres, precision: res ? tgt / res : null, falsePct: res ? stp / res : null,
    minEarlierMedian: median(me), matched: me.length, unmatched, optN: pnl.length, optUnmeasured, optPf: pf(pnl),
    optNetRs: pnl.reduce((a, b) => a + b, 0), byYear };
}
function loadWindow(variant, win, dir = OUT) {
  const [a, b] = WINDOWS[win], pre = 'out-' + variant.toLowerCase() + '-';
  const rows = [];
  let days = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(pre) && x.endsWith('.json')).sort()) {
    const d = f.slice(pre.length, -5);
    if (d < a || d > b) continue;
    days++;
    rows.push(...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).rows);
  }
  return { days, rows };
}
function main() {
  const win = process.argv[2], variant = (process.argv[3] || 'V0').toUpperCase();
  if (!WINDOWS[win] || !['V0', 'V1'].includes(variant)) { console.log('usage: node backtest-s3/e10-agg.js <learn|oos> [V0|V1]'); return; }
  const { days, rows } = loadWindow(variant, win);
  const s = summarize(rows);
  console.log(JSON.stringify({ window: win, from: WINDOWS[win][0], to: WINDOWS[win][1], variant, days, ...s }));
}
if (require.main === module) main();
module.exports = { summarize, loadWindow, median, pf, WINDOWS };
