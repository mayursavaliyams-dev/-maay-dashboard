'use strict';
/**
 * scripts/range-report.js — S1 T280 STEP 6: the 18:45 Gujarati range report.
 *
 * Reads data/range/latest.json (or a given snapshots/<day>.json) and writes
 * reports/range/YYYY-MM-DD.md with the owner's 8-section layout:
 *   1. સામંવેસ (day, coverage, live/stale)
 *   2. 52W high પરથી સૌથી વધુ નીચે — top 20 table
 *   3. Bucket A list (UP + ≥25 % below 52W high)
 *   4. Bucket B list (DOWN + below 200DMA)
 *   5. CALL WATCH (INFO_ONLY)
 *   6. PUT WATCH (INFO_ONLY)
 *   7. અવેરિફાઇડ લિસ્ટ (missing history/results/OI)
 *   8. ડેટા સ્વાસ્થ્ય (coverage, stale, OI asOf, crash days, unverified splits)
 *
 * The score is INFO_ONLY: no alerts, no order code, until the S3 E-RANGE study
 * says PROMISING (the order's standing condition). 0 Dhan calls.
 */
const fs = require('fs');
const path = require('path');
const ROOT = __dirname + '/..';
const guDate = (iso) => {
  const d = new Date(iso + 'T00:00:00');
  const m = ['જાન્ય', 'ફેબ્ર', 'માર્ચ', 'એપ્રિલ', 'મે', 'જૂન', 'જુલાઈ', 'એગ્', 'સેપ્ટ', 'ઑક્ટ', 'નવે', 'ડિસે'];
  return String(d.getUTCDate()).padStart(2, '0') + '-' + m[d.getUTCMonth()] + '-' + d.getUTCFullYear();
};
const fmt = (n, p = 1) => (n == null ? '—' : Number(n).toFixed(p));
const IN = 'INFO_ONLY — live VWAP/OI/IV confirmation જોઈએ';

function build(dayArg) {
  const day = dayArg || fs.readdirSync(path.join(ROOT, 'data/range/snapshots')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().pop();
  if (!day) throw new Error('no snapshot yet — run `node scripts/range-snapshot.js` first');
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/range/snapshots/' + day), 'utf8'));
  const rows = snap.rows.filter((r) => !r.missing);
  const unverified = snap.rows.filter((r) => r.missing || (r.flags && r.flags.length));
  const cov = snap.coverage || {};
  const buckets = { A: [], B: [], C: [], D: [], E: [] };
  for (const r of rows) (buckets[r.status] || buckets.E).push(r);
  const callWatch = rows.filter((r) => r.side === 'CALL WATCH');
  const putWatch = rows.filter((r) => r.side === 'PUT WATCH');
  const topBelow = rows.filter((r) => r.r52w && r.r52w.pctBelowHigh != null)
    .sort((a, b) => b.r52w.pctBelowHigh - a.r52w.pctBelowHigh).slice(0, 20);

  const L = [];
  L.push(`# RANGE + RESULTS SCANNER — ${guDate(day)}`);
  L.push(`\nસમય: 18:45 IST · source: local NSE bhavcopy (history + OI) + screener.in (results) + Dhan batched LTP · **${IN}**`);
  L.push(`\n## 1) સંખ્યાસંગત`\n`| | |`);
  L.push(`| કુલ stocks | history | results | OI | live |
  |---|---|---|---|---|
  | ${cov.symbols ?? snap.rows.length} | ${cov.history ?? '—'} | ${cov.results ?? '—'} | ${cov.oi ?? '—'} | ${cov.live ?? '—'}${snap.source.live && snap.source.live.stale ? ' (STALE)' : ''} |`);
  L.push(`\n## 2) 52W high પરથી સૌથી વધુ નીચે (top 20)`);
  L.push(`| Stock | 52W High | Price | High માંથી % | 200DMA | Trend |`);
  L.push(`|---|---|---|---|---|---|`);
  for (const r of topBelow) {
    L.push(`| ${r.symbol} | ${fmt(r.r52w.high)} | ${fmt(r.price)} | **${fmt(r.r52w.pctBelowHigh)} %** | ${fmt(r.dma && r.dma.dma200)} | ${r.resultsTrend ? r.resultsTrend.trend : '—'} |`);
  }
  L.push(`\n## 3) Bucket A — UP + 52W high માંથી ≥25 % નીચે (${buckets.A.length})`);
  L.push(`| Stock | Price | High માંથી | 3M | 200DMA vs | NP YoY |`);
  L.push(`|---|---|---|---|---|---|`);
  for (const r of buckets.A) {
    L.push(`| ${r.symbol} | ${fmt(r.price)} | ${fmt(r.r52w && r.r52w.pctBelowHigh)} % | ${fmt(r.returns && r.returns.ret3M && r.returns.ret3M.value)} % | ${fmt(r.dma && r.dma.vs200Pct)} % | ${fmt(r.resultsTrend && r.resultsTrend.yoyLatest && ((r.resultsTrend.yoyLatest - 1) * 100))} % |`);
  }
  L.push(`\n## 4) Bucket B — DOWN + 200DMA નીચે (${buckets.B.length})`);
  L.push(`| Stock | Price | 200DMA vs | 52W range pos | 1Y | OI class |`);
  L.push(`|---|---|---|---|---|---|`);
  for (const r of buckets.B) {
    L.push(`| ${r.symbol} | ${fmt(r.price)} | ${fmt(r.dma && r.dma.vs200Pct)} % | ${fmt(r.r52w && r.r52w.positionInRange)} % | ${fmt(r.returns && r.returns.ret1Y && r.returns.ret1Y.value)} % | ${(r.oi && (r.oi.class5d || r.oi.class1d)) || '—'} |`);
  }
  L.push(`\n## 5) CALL WATCH — score ≥9, direction + (${callWatch.length}) ${IN}`);
  L.push(callWatch.length ? callWatch.map((r) => `| ${r.symbol} | ${r.score} | ${fmt(r.price)} | ${fmt(r.dma && r.dma.vs50Pct)} % | ${fmt(r.dma && r.dma.vs200Pct)} % |`).join('\n').replace(/^\|/gm, '|') : '(આજે કોઈ CALL WATCH નથી — score ≥9 ની પૂરતી aligned signals નથી)');
  if (callWatch.length) { L.push('| Stock | Score | Price | 50DMA vs | 200DMA vs |'); L.push('|---|---|---|---|---|'); L.splice(L.length - 2, 2, '| Stock | Score | Price | 50DMA vs | 200DMA vs |', '|---|---|---|---|---|', ...callWatch.map((r) => `| ${r.symbol} | ${r.score} | ${fmt(r.price)} | ${fmt(r.dma && r.dma.vs50Pct)} % | ${fmt(r.dma && r.dma.vs200Pct)} % |`)); }
  L.push(`\n## 6) PUT WATCH — score ≥9, direction − (${putWatch.length}) ${IN}`);
  if (putWatch.length) {
    L.push('| Stock | Score | Price | 50DMA vs | 200DMA vs |');
    L.push('|---|---|---|---|---|');
    for (const r of putWatch) L.push(`| ${r.symbol} | ${r.score} | ${fmt(r.price)} | ${fmt(r.dma && r.dma.vs50Pct)} % | ${fmt(r.dma && r.dma.vs200Pct)} % |`);
  } else L.push('(આજે કોઈ PUT WATCH નથી)');
  L.push(`\n## 7) અવેરિફાઇડ / ડેટા-છૂટ (list)`);
  const miss = snap.rows.filter((r) => r.missing);
  const flagged = snap.rows.filter((r) => !r.missing && r.flags && r.flags.length);
  L.push(miss.length ? miss.map((r) => `| ${r.symbol} | ${Object.values(r.missing).join(', ')} |`).join('\n') : '(history-છૂટ stock નથી)');
  if (miss.length) { L.unshift(...[]); } // keep order simple
  if (flagged.length) {
    L.push('');
    L.push('flag સાથેની stocks (DEMERGER / STALE_LTP / RESULTS_STANDALONE / NP_LOSS_LATEST / OI_INFLATED_NEW_FNO):');
    L.push('| Stock | flags |');
    L.push('|---|---|');
    for (const r of flagged) L.push(`| ${r.symbol} | ${r.flags.join(', ')} |`);
  }
  L.push(`\n## 8) ડેટા સ્વાસ્થ્ય`);
  L.push(`- history: ${cov.history ?? '?'} stocks · 5-year split-adjusted local bhavcopy (0 Dhan calls)`);
  L.push(`- results: ${cov.results ?? '?'} stocks (screener.in, consolidated/standalone auto-detect)`);
  L.push(`- OI: ${cov.oi ?? '?'} stocks, asOf ${snap.source.oi ? snap.source.oi.asOf : '—'} (local F&O bhavcopy, 19:30 refresh)`);
  L.push(`- live: ${snap.source.live ? snap.source.live.n + ' prices @ ' + snap.source.live.at + (snap.source.live.stale ? ' (STALE >3 min)' : '') : 'not yet fetched'}`);
  L.push(`- crash days (market-wide, NOT adjusted): ${(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/range/history/_audit.json')) || '{}').crashDays || []).join(', ') || '—'}`);
  L.push(`\n**${IN}** — trade signal નથી, S3 E-RANGE study PROMISING કહે ત્યાં સુધી.`);

  fs.mkdirSync(path.join(ROOT, 'reports/range'), { recursive: true });
  const out = path.join(ROOT, 'reports/range', day + '.md');
  fs.writeFileSync(out, L.join('\n'));
  console.log('report →', out, `(${L.length} lines)`);
  return out;
}
if (require.main === module) build(process.argv[2]);
module.exports = { build };
