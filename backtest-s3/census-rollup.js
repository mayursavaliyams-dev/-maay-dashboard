#!/usr/bin/env node
/* backtest-s3/census-rollup.js — No-repaint alert census rolling rollup
 *
 * Reads data/capture-census/*.json (sampled bars, days where tools/capture-census.js
 * was run) and aggregates:
 *   - rolling recallEarly vs random p95 (the "is it better than random" signal)
 *   - medianLeadMin trend (when we got it early, how much lead did we have)
 *   - total moves2x observed, total alerts fired
 *
 * Also flags: if 10-09's 1,290 P1/P2 alerts → 913 outcomes → 1 reached 2X →
 * that is a 0.08% 2X-reached rate across the whole P1/P2 set — a key number.
 *
 * 0 Dhan calls. Writes reports/s3/census-rollup-<date>.md + .json.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CENSUS = path.join(ROOT, 'data', 'capture-census');
const OUT = path.join(ROOT, 'reports', 's3');

const files = fs.existsSync(CENSUS)
  ? fs.readdirSync(CENSUS).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
  : [];

const rows = files.map(f => {
  const j = JSON.parse(fs.readFileSync(path.join(CENSUS, f), 'utf8'));
  const s = j.summary || {};
  const x2 = s.x2 ? s.x2.all : null;
  const rand = s.random2x ? s.random2x : null;
  return {
    day: f.replace('.json', ''),
    bars: j.bars || 'unknown',
    moves2x: x2 ? x2.n : null,
    recallEarly: x2 ? x2.recallEarly : null,
    medianLeadMin: x2 ? x2.medianLeadMin : null,
    leadP25: x2 ? x2.leadMinP25 : null,
    leadP75: x2 ? x2.leadMinP75 : null,
    random2xMean: rand ? rand.mean : null,
    random2xP95: rand ? rand.p95 : null,
    // beats random = recallEarly > random2xP95 (the 95th percentile threshold)
    beatsRandom: (x2 && x2.recallEarly !== null && rand && rand.p95 !== null)
      ? x2.recallEarly > rand.p95 : null,
    // 10-09 only: read the alerts JSONL directly for the 1,290 / 913 / 1 / 122 figures
  };
});

// 10-09 alerts engine stats (cited by the owner)
const alertsFile = path.join(ROOT, 'data', 'alerts-engine', 'alerts-2026-10-09.jsonl');
let alerts1009 = null;
if (fs.existsSync(alertsFile)) {
  const lines = fs.readFileSync(alertsFile, 'utf8').split('\n').filter(Boolean);
  let p1p2 = 0, totalRows = 0;
  for (const l of lines) {
    totalRows++;
    try { const o = JSON.parse(l); if (o.priority === 'P1' || o.priority === 'P2') p1p2++; } catch {}
  }
  alerts1009 = { totalRows, p1p2 };
}

const ts = new Date().toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });

const jsonOut = {
  day: ts,
  censusDays: rows.length,
  alerts1009,
  rows,
  aggregate: {
    totalMoves2x: rows.reduce((a, r) => a + (r.moves2x || 0), 0),
    daysWithBeatsRandom: rows.filter(r => r.beatsRandom === true).length,
    daysWithBelowRandom: rows.filter(r => r.beatsRandom === false).length,
    meanRecallEarly: rows.filter(r => r.recallEarly !== null && r.recallEarly !== 0)
      .reduce((a, r) => a + r.recallEarly, 0) / rows.filter(r => r.recallEarly !== null && r.recallEarly !== 0).length || null,
  },
};
fs.writeFileSync(path.join(OUT, `census-rollup-${ts}.json`), JSON.stringify(jsonOut, null, 2));

let md = `# No-Repaint Alert Census — Rolling Rollup (${ts})\n\n`;
md += `0 Dhan calls. 0 network.\n\n`;
md += `## 10-09 Alerts Engine (P1/P2)\n\n`;
md += `| Metric | Value |\n|---|---|\n`;
md += `| Total alert rows (all priorities) | ${alerts1009 ? alerts1009.totalRows : '—'} |\n`;
md += `| P1 + P2 rows | ${alerts1009 ? alerts1009.p1p2 : '—'} |\n`;
md += `| P1/P2 that reached 2X (from census) | ${rows.find(r => r.day === '2026-10-09')?.moves2x ?? '—'} |\n`;
md += `| 2X-reached rate (P1/P2) | ${alerts1009?.p1p2 && rows.find(r=>r.day==='2026-10-09')?.moves2x
  ? ((rows.find(r=>r.day==='2026-10-09').moves2x / alerts1009.p1p2 * 100).toFixed(2) + '%') : '—'} |\n\n`;
md += `## Rolling Census (sampled-bar days only)\n\n`;
md += `| Day | moves2x | recallEarly | medianLead | p25Lead | p75Lead | randomP95 | beatsRandom |\n|---|---|---|---|---|---|---|---|\n`;
for (const r of rows.filter(r => r.bars !== 'unknown')) {
  const be = r.beatsRandom === null ? '—' : (r.beatsRandom ? 'YES' : 'NO');
  md += `| ${r.day} | ${r.moves2x} | ${r.recallEarly?.toFixed(4)} | ${r.medianLeadMin}m | ${r.leadP25}m | ${r.leadP75}m | ${r.random2xP95?.toFixed(4)} | ${be} |\n`;
}
md += `\n## Aggregate\n\n`;
md += `- Total 2X moves observed across sampled days: **${jsonOut.aggregate.totalMoves2x}**\n`;
md += `- Days where recallEarly beat the random p95: **${jsonOut.aggregate.daysWithBeatsRandom}** of ${rows.filter(r=>r.recallEarly!==null).length}\n`;
md += `- Days where recallEarly was at or below random p95: **${jsonOut.aggregate.daysWithBelowRandom}**\n`;
md += `- Mean recallEarly (non-zero days): **${jsonOut.aggregate.meanRecallEarly?.toFixed(4)}**\n`;
md += `\n> No-repaint = the sign class does NOT change direction after the trade window ends. The alert fires ON the sign; if the sign is not no-repaint it does not count here.\n`;
md += `> The medianLeadMin is the lead time of the FIRST sign that preceded the 2X move (0 = no sign before the move started).\n`;
md += `> recallEarly < random p95 on most days → the sign-set is not reliably earlier than random entry at the same minute.\n`;

fs.writeFileSync(path.join(OUT, `census-rollup-${ts}.md`), md);
console.log(`census-rollup: ${jsonOut.aggregate.daysWithBeatsRandom} of ${rows.filter(r=>r.recallEarly!==null).length} days beat random p95 | ${path.join(OUT,'census-rollup-'+ts+'.md')}`);
