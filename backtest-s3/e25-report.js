#!/usr/bin/env node
'use strict';
/* E25 step 3a (PREREG reports/s3/E25-PREREG.md): per-rule buy-window table from data-s3/e25/ckpt.json.
   Measured = ticksAfter > 0. CLEAN = day with no truncated tick file (truncated days reported apart, PREREG: unmeasured after cut).
   Buy window N = floor(p25 fallMin) over CLEAN measured alerts, "never fell" ranks as +Infinity; n < 30 -> null INSUFFICIENT_N.
   Random control (seed 2501, step 3b backtest-s3/e25-random.js -> data-s3/e25/random-ckpt.json) shown per rule as `control`;
   status MEASURED when that file exists, else PRELIMINARY.  node backtest-s3/e25-report.js */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), MIN_N = 30;
const q = (xs, p) => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); const v = s[lo] + (s[hi] - s[lo]) * (i - lo); return Number.isFinite(v) ? v : (v > 0 ? Infinity : null); };
function table(ckDays) {
  const by = {};
  for (const [day, d] of Object.entries(ckDays)) {
    const clean = !(d.truncatedFiles && d.truncatedFiles.length);
    for (const r of d.rows || []) { const o = (by[r.rule] = by[r.rule] || { alerts: 0, measured: 0, truncDay: 0, clean: [] }); o.alerts++; if (!(r.ticksAfter > 0)) continue; o.measured++; if (!clean) { o.truncDay++; continue; } o.clean.push(r); }
  }
  const rows = {};
  for (const [rule, o] of Object.entries(by).sort()) {
    const c = o.clean, fallAll = c.map((r) => (r.fallMin === null ? Infinity : r.fallMin)), fell = c.filter((r) => r.fallMin !== null).map((r) => r.fallMin), hits = c.filter((r) => r.hit50);
    const p25 = q(fallAll, 0.25), n = c.length;
    rows[rule] = { alerts: o.alerts, measured: o.measured, truncatedDayExcluded: o.truncDay, n, neverFellPct: n ? (n - fell.length) / n * 100 : null,
      fallMin: { p25: q(fell, 0.25), median: q(fell, 0.5), p75: q(fell, 0.75) }, hit50Pct: n ? hits.length / n * 100 : null, hit50MedianMin: q(hits.map((r) => r.hit50Min), 0.5),
      buyWindowMin: n >= MIN_N && p25 !== null ? (p25 === Infinity ? null : Math.max(0, Math.floor(p25))) : null, label: n >= MIN_N ? 'PRELIMINARY' : 'INSUFFICIENT_N' };
  }
  return rows;
}
function main() {
  const ck = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-s3', 'e25', 'ckpt.json'), 'utf8')), days = Object.keys(ck.days).sort(), rows = table(ck.days);
  let rc = null; try { rc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-s3', 'e25', 'random-ckpt.json'), 'utf8')); } catch (e) { /* not run */ }
  const ctl = rc ? table(rc.days) : null; if (ctl) for (const k of Object.keys(rows)) rows[k].control = ctl[k] ? { n: ctl[k].n, neverFellPct: ctl[k].neverFellPct, fallMin: ctl[k].fallMin, hit50Pct: ctl[k].hit50Pct, buyWindowMin: ctl[k].buyWindowMin } : null;
  const out = { schema: 1, generatedAt: new Date().toISOString(), status: ctl ? 'MEASURED - random control seed 2501 included (short window, INFO_ONLY)' : 'PRELIMINARY - random control not done', window: { from: days[0], to: days[days.length - 1], days: days.length }, infoOnly: true, rules: rows };
  const f = path.join(ROOT, 'outputs', 'alert-buy-window', 'buy-window.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(out, null, 1));
  const r1 = (x) => (x === null ? '-' : typeof x === 'number' ? (Number.isFinite(x) ? x.toFixed(1) : 'inf') : x);
  for (const [k, v] of Object.entries(rows)) console.log(k, 'alerts', v.alerts, 'n', v.n, 'trunc', v.truncatedDayExcluded, 'fall p25/med/p75', r1(v.fallMin.p25), r1(v.fallMin.median), r1(v.fallMin.p75), 'never%', r1(v.neverFellPct), 'hit50%', r1(v.hit50Pct), 'N', v.buyWindowMin, v.label, v.control ? `| CONTROL n ${v.control.n} fall med ${r1(v.control.fallMin.median)} never% ${r1(v.control.neverFellPct)} hit50% ${r1(v.control.hit50Pct)} N ${v.control.buyWindowMin}` : '');
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { table, q };
