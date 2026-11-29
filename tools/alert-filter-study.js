'use strict';
/**
 * alert-filter-study — P2 of the Improvement Task (owner 30-11): "CALL and PUT behave differently — keep only the side that
 * works or add a market-trend filter". For every backtestable alert rule, compare the filters of tools/alert-backtest.js
 * (EMA50 side, day move, 20-day trend, market breadth, two combinations) on TWO separate periods:
 *   LEARN  = held data before --split (default 2026-10-01): the filter is CHOSEN here
 *   TEST   = from --split on: the chosen filter is only MEASURED here (never chosen on it)
 * A filter counts as "helps" only when it beats "no filter" in BOTH periods. Same scoring as the scorecard.
 * Writes data/alert-report/filter-study.json (Alert Report → Improvement). INFO_ONLY, 0 broker / AI calls, nothing live changes.
 * CLI: node tools/alert-filter-study.js [--split 2026-10-01] [--rules ema3,ema5,ema15,st-ema]
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const B = require(path.join(ROOT, 'tools', 'alert-backtest.js'));
const OUT = path.join(ROOT, 'data', 'alert-report', 'filter-study.json');
const HZ = ['15', '30', '60', 'close'];
const MIN_TRADES = 200;   // a filter with fewer trades in a period is not judged there

function block(trades) {
  const s = B.summarize(trades, HZ), pick = (S) => ({ n: S.n, h60: brief(S.h['60']), close: brief(S.h.close) });
  return { all: pick(s.all), CALL: pick(s.side.CALL), PUT: pick(s.side.PUT) };
}
function brief(b) { return { right: b.correctPct, wrong: b.wrongPct, unclear: b.breakevenPct, edge: b.edge, z: b.z, opt: b.optMedianPct }; }

function study(rule, range, split) {
  const r = B.run({ rule, from: range.min, to: range.max });
  const learn = r.trades.filter((t) => t.day < split), test = r.trades.filter((t) => t.day >= split);
  const rows = [];
  for (const [key, F] of Object.entries(B.FILTERS)) {
    const L = learn.filter(F.keep), T = test.filter(F.keep);
    rows.push({ filter: key, name: F.name, learn: block(L), test: block(T), keptLearn: learn.length ? +(L.length / learn.length * 100).toFixed(1) : null, keptTest: test.length ? +(T.length / test.length * 100).toFixed(1) : null });
  }
  /* side-only choices (P2 also says "keep only the side that works") */
  for (const side of ['CALL', 'PUT']) {
    const L = learn.filter((t) => t.side === side), T = test.filter((t) => t.side === side);
    rows.push({ filter: side.toLowerCase() + '-only', name: side + ' alerts only', learn: block(L), test: block(T), keptLearn: learn.length ? +(L.length / learn.length * 100).toFixed(1) : null, keptTest: test.length ? +(T.length / test.length * 100).toFixed(1) : null });
  }
  const base = rows[0];
  const ok = (x) => x.learn.all.n >= MIN_TRADES && x.test.all.n >= MIN_TRADES;
  const beats = (x, p) => x[p].all.close.edge != null && base[p].all.close.edge != null && x[p].all.close.edge > base[p].all.close.edge;
  rows.forEach((x) => { x.judged = ok(x); x.helpsLearn = x.judged && beats(x, 'learn'); x.helpsTest = x.judged && beats(x, 'test'); x.helpsBoth = x.helpsLearn && x.helpsTest; });
  const best = rows.filter((x) => x.filter !== 'none' && x.judged).sort((a, b) => b.learn.all.close.edge - a.learn.all.close.edge)[0] || null;   // chosen on LEARN only
  const verdict = !best ? 'NO FILTER JUDGED'
    : best.helpsBoth && best.test.all.close.z >= 2 ? 'HELPS (learn and test)'
    : best.helpsBoth ? 'HELPS A LITTLE (both periods better, test z < 2)'
    : 'DOES NOT HOLD (better on learn, not on test)';
  /* the most ROBUST filter: the largest gain over no filter in its WORSE period (a filter that only helps one period scores low) */
  const gain = (x, p) => x[p].all.close.edge - base[p].all.close.edge;
  const robust = rows.filter((x) => x.filter !== 'none' && x.judged && x.helpsBoth).sort((a2, b2) => Math.min(gain(b2, 'learn'), gain(b2, 'test')) - Math.min(gain(a2, 'learn'), gain(a2, 'test')))[0] || null;
  return { rule, ruleName: B.RULES[rule].name, robust: robust && robust.filter, robustName: robust && robust.name, robustGain: robust ? { learn: +gain(robust, 'learn').toFixed(1), test: +gain(robust, 'test').toFixed(1) } : null, learnDays: new Set(learn.map((t) => t.day)).size, testDays: new Set(test.map((t) => t.day)).size,
    learnTrades: learn.length, testTrades: test.length, best: best && best.filter, bestName: best && best.name, verdict, rows };
}

function main() {
  const a = process.argv.slice(2), arg = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const split = arg('split') || '2026-10-01', rules = (arg('rules') || Object.keys(B.RULES).join(',')).split(',').filter((r) => B.RULES[r]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(split)) throw new Error('--split YYYY-MM-DD');
  const range = B.heldRange(), t0 = Date.now(), res = [];
  if (!range.min || !(range.min < split && split <= range.max)) throw new Error('split ' + split + ' is outside the held range ' + range.min + '…' + range.max);
  for (const rule of rules) { res.push(study(rule, range, split)); const z = res[res.length - 1]; console.log('[filter-study] ' + rule + ' → best on learn ' + z.best + ': ' + z.verdict + ' · most robust ' + z.robust + ' ' + JSON.stringify(z.robustGain)); }
  const out = { builtAt: new Date().toISOString(), secs: Math.round((Date.now() - t0) / 1000), split, range, minTrades: MIN_TRADES,
    method: 'The filter is chosen on LEARN (before ' + split + ') by edge at close, then only measured on TEST (from ' + split + '). "Helps" = better than no filter in both periods.',
    limits: ['Breadth = share of the held F&O stocks above their own day open (NIFTY 1-min is not held) — a proxy for market direction.',
      'Two periods of ' + range.min + '…' + range.max + ' only; one market phase can still dominate both.', 'Underlying move only (scorecard rule); option median is premium % without costs.'],
    rules: res };
  fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT + '.tmp', JSON.stringify(out, null, 1)); fs.renameSync(OUT + '.tmp', OUT);
  console.log('[filter-study] done ' + out.secs + ' s → ' + path.relative(ROOT, OUT));
}
if (require.main === module) { try { main(); } catch (e) { console.error('[filter-study] FAILED ' + e.message); process.exit(1); } }
module.exports = { study, block };
