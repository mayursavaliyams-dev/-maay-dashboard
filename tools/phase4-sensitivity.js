'use strict';
/**
 * tools/phase4-sensitivity.js — read only, 0 Dhan calls. Re-states every Phase 4 family WITHOUT the sessions that
 * tools/phase4-spot-strike-check.js flags as spot/strike scale mismatches (a data defect, rule fixed before its effect
 * was looked at). A sensitivity line, never the decision: the decision stays on the as-run numbers.
 *
 *   node tools/phase4-sensitivity.js [--out-dir bt-data/phase4/out] [--check bt-data/phase4/spot-strike-check-2026-10-11.json]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const R = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-run.js');
const H = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4.js');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function run({ outDir, check }) {
  const C = JSON.parse(fs.readFileSync(check, 'utf8'));
  const bad = new Set(); for (const [sym, days] of Object.entries(C.perSym || {})) for (const d of days) bad.add(`${sym}|${d}`);
  const T = new Map(), B = new Map(); let dropped = 0;
  for (const f of fs.readdirSync(outDir).filter((x) => x.endsWith('.json.gz'))) {
    const r = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(outDir, f))));
    if (r.error || r.excluded) continue;
    r.trades.forEach((t, i) => {
      if (!(H.foldOf(t.day) > 0)) return;
      if (bad.has(`${t.sym}|${t.day}`)) { dropped++; return; }
      t.b0Net = r.b0.slice(i * 20, i * 20 + 20).map((b) => (isNum(b.netRs) ? b.netRs : null));
      if (!T.has(t.family)) T.set(t.family, []); T.get(t.family).push(t);
      if (!B.has(t.family)) B.set(t.family, []); for (const b of r.b0.slice(i * 20, i * 20 + 20)) B.get(t.family).push(b);
    });
  }
  const fam = {};
  for (const [id, list] of [...T.entries()].sort()) {
    const s = R.famStats(list), b = R.b0Stats(B.get(id) || []);
    const ok = list.filter((t) => t.sim && !t.sim.skipped && isNum(t.sim.netRs));
    fam[id] = { n: s.n, winPct: s.winPct, pf: s.pf, exp: s.exp, b0pf: b.pf, b0exp: b.exp, days: s.days, decision: H.decide({ n: s.n, pf: s.pf, exp: s.exp, days: s.days }, b).decision, vsRandomPct: R.b0Percentile(ok, s.pf, 1000).pct };
  }
  return { rule: C.rule, sessionsExcluded: bad.size, oosTradesDropped: dropped, families: fam };
}
if (require.main === module) {
  const a = process.argv.slice(2); const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  console.log(JSON.stringify(run({ outDir: path.resolve(ROOT, arg('--out-dir', 'bt-data/phase4/out')), check: path.resolve(ROOT, arg('--check', 'bt-data/phase4/spot-strike-check-2026-10-11.json')) }), null, 1));
}
module.exports = { run };
