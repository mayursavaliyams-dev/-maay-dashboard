'use strict';
/**
 * tools/phase4-train-coverage.js — read only, 0 Dhan calls. For every F&O stock: how many of its planned rollingoption
 * windows that start BEFORE the first out-of-sample-run day (default 2026-03-10, the "train months") are in the
 * Phase 4 cache — now, and as the cache stood at --asof (file mtime ≤ asof). Used by docs/218 re-runs to state which
 * underlyings lacked train-month data at run time (it only feeds the IV history: no threshold is fitted on train).
 *
 *   node tools/phase4-train-coverage.js [--before 2026-03-10] [--asof 2026-10-10T13:25:00Z] [--json]
 */
const fs = require('fs');
const F = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/tools/phase4-fetch.js');

function coverage({ before = '2026-03-10', asof = null } = {}) {
  const asOfMs = asof ? Date.parse(asof) : null;
  const per = new Map();
  for (const kind of ['ro-stock', 'ro-stock2']) {
    for (const t of F.tasks(kind)) {
      if (!(t.w.from < before)) continue;
      const p = per.get(t.sym) || { sym: t.sym, planned: 0, now: 0, asOf: 0 };
      p.planned++;
      let st = null; try { st = fs.statSync(t.file); } catch (_) { st = null; }
      if (st) { p.now++; if (asOfMs === null || st.mtimeMs <= asOfMs) p.asOf++; }
      per.set(t.sym, p);
    }
  }
  const rows = [...per.values()].sort((a, b) => a.sym.localeCompare(b.sym));
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const bucket = (k) => ({ complete: rows.filter((r) => r[k] === r.planned).length, partial: rows.filter((r) => r[k] > 0 && r[k] < r.planned).length, none: rows.filter((r) => r[k] === 0).length });
  return { before, asof, stocks: rows.length, planned: sum('planned'), cachedNow: sum('now'), cachedAsOf: sum('asOf'), now: bucket('now'), atAsOf: bucket('asOf'), rows };
}
if (require.main === module) {
  const a = process.argv.slice(2); const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const r = coverage({ before: arg('--before', '2026-03-10'), asof: arg('--asof', null) });
  if (a.includes('--json')) console.log(JSON.stringify(r, null, 1));
  else { const { rows, ...s } = r; console.log(JSON.stringify(s)); console.log('stocks with NO train window at asof:', rows.filter((x) => x.asOf === 0).length, '| none now:', rows.filter((x) => x.now === 0).map((x) => x.sym).join(',') || '—'); }
}
module.exports = { coverage };
