'use strict';
// S3 STEP 2A: build reports/s3/strategy-status.json from COMPLETED result files only (offline, 0 Dhan).
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const rd = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const pick = (file, key, id) => {
  const j = rd(file); const rows = j.result || j.hypotheses || [];
  // E24-AGGREGATE.json keeps its rows in a keyed `variants` object (V3/V2/V15/VRUN); verdict judged on DECIDE half.
  const r = key === 'variant' ? (j.variants && j.variants[id]) : rows.find(x => (x[key]) === id);
  if (!r) return null;
  return { file, row: id, n: r.n, pf: r.pf == null ? null : +r.pf.toFixed(3), verdict: r.verdict || null, gateFails: r.gateFails || [] };
};
function build() {
  const strategies = rd('config/strategies.json').strategies;
  const map = {
    'ONE-SIDE': [['reports/s3/E12b-result.json', 'id', 'E12-01'], ['reports/s3/E12b-result.json', 'id', 'E12-02'], ['reports/s3/E12b-result.json', 'id', 'E12-03'], ['reports/s3/E12b-result.json', 'id', 'E12-15']],
    'LATE ONE-SIDE': [['reports/s3/E24-AGGREGATE.json', 'variant', 'V3'], ['reports/s3/E12b-result.json', 'id', 'E12-17'], ['reports/s3/E16-RESULT.json', 'id', 'E16-H1']],
    'LATE3': [['reports/s3/E12b-result.json', 'id', 'E12-04'], ['reports/s3/E12b-result.json', 'id', 'E12-05'], ['reports/s3/E12b-result.json', 'id', 'E12-06'], ['reports/s3/E12b-result.json', 'id', 'E12-07'], ['reports/s3/E12b-result.json', 'id', 'E12-08']],
    'LATE11': [['reports/s3/E12b-result.json', 'id', 'E12-05']],
    'E20_NIFTY': [['reports/s3/E20-result.json', 'cell', 'main 0.03%']],
    'E18_ORB': [['reports/s3/E18-result.json', 'cell', 'all']],
    'E19_NOISE': [['reports/s3/E19-result.json', 'cell', 'A']],
  };
  const out = { createdAt: new Date().toISOString(), note: 'completed studies only; evidence strength, not a trade signal; none wired live', strategies: [] };
  for (const s of strategies) {
    const ev = (map[s.id] || []).map(a => pick(...a)).filter(Boolean);
    let status = 'NOT TESTED';
    if (s.id === 'RANDOM') status = 'BASELINE';
    else if (s.id === 'EARLY 9:15') { status = 'NO EDGE'; ev.push({ file: 'reports/s3/e14-early915-2026-11-24.md', row: 'T1/T4/T6', verdict: 'NO EDGE' }); }
    else if (ev.length) {
      const key = ev.find(e => e.verdict === 'PROMISING' && s.id === 'LATE11');
      status = key ? 'PROMISING (single cell, unconfirmed: 1 of 18 E12b lanes, n 362)' : (ev.every(e => e.verdict === 'NO EDGE') ? 'NO EDGE' : 'MIXED');
    }
    if (s.id === 'LATE3') status += ' (hours 10-14 are separate lanes)';
    if (s.id === 'LATE ONE-SIDE') status += ev.some(e => e.file.includes('E24'))
      ? ' (E24 V3 = live window 10:00-15:00 rv>=3, 247 days 2025-11-24..2026-11-23)'
      : ' (nearest lanes, not identical window)';
    out.strategies.push({ id: s.id, status, evidence: ev });
  }
  return out;
}
if (require.main === module) {
  const o = build();
  fs.writeFileSync(path.join(ROOT, 'reports/s3/strategy-status.json'), JSON.stringify(o, null, 1));
  console.log(o.strategies.map(s => s.id + ': ' + s.status).join('\n'));
}
module.exports = { build };
