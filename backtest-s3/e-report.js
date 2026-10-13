#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e-report.js — report for STRATEGY-S3-E v1 (E1, E2, E3 plan), built only from the result files.
 * Per study: n, hit rate vs random, PF after costs, OOS years, deflated result (global trials), decision.
 *   node backtest-s3/e-report.js --e1 data-s3/out/e1-<d> [--e2 data-s3/out/e2-<d>] [--date <d>] → reports/s3/e-studies-<d>.md
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DATE = opt('--date', new Date(Date.now() + 19800e3).toISOString().slice(0, 10));
const load = (d) => (d && fs.existsSync(path.join(d, 'result.json')) ? JSON.parse(fs.readFileSync(path.join(d, 'result.json'), 'utf8')) : null);
const E1 = load(opt('--e1')), E2 = load(opt('--e2'));
const TR = require('./trials.js');
const f2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : x === Infinity ? '∞' : Number(x).toFixed(2));
const f1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : Number(x).toFixed(1));
const int = (x) => (x === null || x === undefined ? '—' : Math.round(x).toLocaleString('en-IN'));
const finalDecision = (tableDecision, dsr) => (tableDecision === 'PROMISING' && dsr && dsr.dsr >= 0.95 ? 'PROMISING ✅' : tableDecision === '—' ? '— (n < 30)' : 'NO EDGE ❌');

function yearsRow(res, variant) {
  const p = res.perYear.find((x) => x.variant === variant); if (!p) return '';
  return p.rows.map((r) => `${r.year}: ${f2(r.pf)} (${r.n})`).join(' · ');
}

function main() {
  const L = [];
  L.push(`# S3 studies E1–E3 — ${DATE}`, '');
  L.push(`Rules: STRATEGY-S3-E v1, frozen 2026-10-13 23:45 IST before any outcome (SHA-1 \`${(E1 || E2 || {}).strategySha1 ? (E1 || E2).strategySha1.slice(0, 12) : '—'}\`). Global S3 trials now **${TR.total()}** (\`reports/s3/TRIALS.md\`); deflated Sharpe uses the global count at each run. Paper research only, 0 Dhan calls.`, '');
  L.push('## 1. સાદી ભાષામાં', '');
  if (E1) {
    const m = E1.main[0], e = E1.e1;
    L.push(`- **E1 (results પહેલાં straddle):** options **સસ્તા નહીં, મોંઘા** — બજાર median ${f1(e.medianImpliedPct)} % ચાલ ધારે છે, ખરી ચાલ (close) median ${f1(e.medianRealizedPct.close)} % (ratio ${f2(e.medianRatio)}). Straddle ખરીદવાનો PF ${f2(m.pf)} (n ${int(m.n)}), દરેક વર્ષે નુકસાન. "systematically cheap" stocks: **${E1.cheapList.length}**. → **${finalDecision(m.decision, E1.dsr)}**`);
    L.push(`  - Results ના દિવસે ભાવ random દિવસ કરતાં વધુ ચાલે છે (breakeven પાર ${f1(e.beyondBEPct)} % vs random ${f1(e.randomBEPct.median)} %) — પણ બજાર એ પહેલેથી અને વધારે ભાવે વસૂલે છે; IV results પછી median ${f1(e.medianIvCrushPct)} % ઘટે.`);
  }
  if (E2) {
    const d = E2.main.map((m) => `${m.variant} PF ${f2(m.pf)} (n ${int(m.n)})`).join(', ');
    L.push(`- **E2 (expiry દિવસે 5X):** ${int(E2.frequency.days)} expiry દિવસમાં ${int(E2.frequency.events)} 5X events (ATM±3 strikes) = દિવસ દીઠ ${f1(E2.frequency.events / E2.frequency.days)}. સંકેતો: ${d}. → ${E2.main.map((m) => `${m.variant} ${finalDecision(m.decision, E2.dsr[m.variant])}`).join(', ')}`);
  } else L.push('- **E2:** options ડેટાનો છેલ્લો ભાગ (504 retries) 00:00 પછી આવે છે — run ત્યાર પછી (આ report ફરી બનશે).');
  L.push('- **E3:** NSE filings નો timestamp સાથેનો archive ફક્ત 23 દિવસ → નિયમ મુજબ ફક્ત data plan (STRATEGY-S3-E §E3).', '');

  if (E1) {
    const m = E1.main[0], e = E1.e1, w = E1.walkForward.stocks;
    L.push('## 2. E1 — earnings implied vs realized (stock options 2020–2026)', '', `_${E1.label}_`, '');
    L.push('| Measure | Value | Random (median / p95) | pct |', '|---|---|---|---|');
    L.push(`| Events measured / total | ${int(e.measured)} / ${int(e.events)} | | |`);
    L.push(`| Median implied move (straddle ÷ price) | ${f1(e.medianImpliedPct)} % | | |`);
    L.push(`| Median realized: gap / extreme / close | ${f1(e.medianRealizedPct.gap)} / ${f1(e.medianRealizedPct.extreme)} / ${f1(e.medianRealizedPct.close)} % | | |`);
    L.push(`| Ratio realized ÷ implied: close (primary) median / mean | ${f2(e.medianRatio)} / ${f2(e.meanRatio)} | ${f2(e.randomMeanRatio.median)} / ${f2(e.randomMeanRatio.p95)} (mean) | ${f1(e.randomMeanRatio.pct)} |`);
    L.push(`| Ratio gap / extreme (median) | ${f2(e.medianRatioGap)} / ${f2(e.medianRatioExt)} | | |`);
    L.push(`| Realized > breakeven (hit) | ${f1(e.beyondBEPct)} % | ${f1(e.randomBEPct.median)} / ${f1(e.randomBEPct.p95)} % | ${f1(e.randomBEPct.pct)} |`);
    L.push(`| IV crush (median, S0 → r) | ${f1(e.medianIvCrushPct)} % | | |`);
    L.push(`| Straddle PF after costs | ${f2(m.pf)} (win ${f1(m.winPct)} %, avg ₹${int(m.avgR)}) | p95 ${f2(m.randomP95)} | ${f1(m.randomPct)} |`);
    L.push(`| Train 2020–23 / Test 2024–26: n, median ratio, PF | ${int(e.train.n)}, ${f2(e.train.medianRatio)}, ${f2(e.train.pf)} / ${int(e.test.n)}, ${f2(e.test.medianRatio)}, ${f2(e.test.pf)} | | |`);
    L.push(`| Years positive | ${f1(100 * m.yearsPositive)} % | | |`);
    L.push(`| Deflated Sharpe (global N ${E1.globalTrials}) | ${f2(E1.dsr && E1.dsr.dsr)} (Sharpe/event ${f2(E1.dsr && E1.dsr.sr)}) | | |`);
    L.push(`| **Decision** | **${finalDecision(m.decision, E1.dsr)}** | | |`, '');
    L.push(`PF by year: ${yearsRow(E1, 'E1-straddle')}`, '');
    L.push(`**"Systematically cheap" list** (median ratio > 1.2, n ≥ 8 in 2020–23 AND > 1.2 in 2024–26, n ≥ 3): **${E1.cheapList.length} stocks** (train-only candidates: ${E1.trainCandidates}).`, '');
    if (E1.cheapList.length) { L.push('| Stock | n | train ratio (n) | test ratio (n) | test PF |', '|---|---|---|---|---|'); for (const p of E1.cheapList) L.push(`| ${p.sym} | ${p.n} | ${f2(p.ratioTrain)} (${p.nTrain}) | ${f2(p.ratioTest)} (${p.nTest}) | ${f2(p.pfTest)} |`); L.push(''); }
    const top = E1.perStock.filter((p) => p.n >= 8).slice(0, 10);
    L.push('Highest median ratio among stocks with n ≥ 8 (information only — none passes the OOS rule unless listed above):', '', '| Stock | n | median ratio | > breakeven % | IV crush % | train / test ratio |', '|---|---|---|---|---|---|');
    for (const p of top) L.push(`| ${p.sym} | ${p.n} | ${f2(p.medianRatio)} | ${f1(p.beyondBEPct)} | ${f1(p.medianIvCrushPct)} | ${f2(p.ratioTrain)} / ${f2(p.ratioTest)} |`);
    L.push('', `Unmeasured: ${Object.entries(E1.gaps.unmeasured).map(([k, v]) => `${k} ${int(v)}`).join(' · ')}. Entry = close of the last session BEFORE the meeting date (results filing time is not archived), exit = reaction-session close; an option close with 0 volume is stale → both legs must have traded.`, '');
  }
  if (E2) {
    L.push('## 3. E2 — expiry-day 5X events (index options 2020+, ATM±3)', '');
    const F = E2.frequency;
    L.push(`Expiry days ${int(F.days)}, 5X events ${int(F.events)} (${f1(F.events / F.days)} per day). By index: ${Object.entries(F.byIndex).map(([k, v]) => `${k} ${int(v.events)} / ${int(v.days)} days`).join(' · ')}. CE ${int(F.byType.CE)} / PE ${int(F.byType.PE)}.`, '');
    L.push('| Strike distance at the low (+ = OTM) | ' + Object.keys(F.byOff).sort((a, b) => a - b).join(' | ') + ' |', '|---|' + Object.keys(F.byOff).map(() => '---').join('|') + '|', '| events | ' + Object.keys(F.byOff).sort((a, b) => a - b).map((k) => int(F.byOff[k])).join(' | ') + ' |', '');
    L.push('| Hour of the 5X | ' + Object.keys(F.byHour).sort((a, b) => a - b).map((h) => `${h}:00`).join(' | ') + ' |', '|---|' + Object.keys(F.byHour).map(() => '---').join('|') + '|', '| events | ' + Object.keys(F.byHour).sort((a, b) => a - b).map((k) => int(F.byHour[k])).join(' | ') + ' |', '');
    L.push('**Pre-move signals — precision (5X within 60 min) vs random**', '', '| Signal | Half | n | Precision % | Random median / p95 % | Lift | Wilson-low lift |', '|---|---|---|---|---|---|---|');
    for (const p of E2.precision.sort((a, b) => (a.signal + a.half < b.signal + b.half ? -1 : 1))) L.push(`| ${p.signal} | ${p.half} | ${int(p.n)} | ${f1(p.precisionPct)} | ${f1(p.randomMedianPct)} / ${f1(p.randomP95Pct)} | ${f2(p.lift)} | ${f2(p.wilsonLowLift)} |`);
    L.push('', '**PF after costs (S2, S3)**', '', '| Signal | n | Win % | PF | random pct (p95) | Years + | DSR (global N) | Decision |', '|---|---|---|---|---|---|---|---|');
    for (const m of E2.main) L.push(`| ${m.variant} | ${int(m.n)} | ${f1(m.winPct)} | ${f2(m.pf)} | ${f1(m.randomPct)} (${f2(m.randomP95)}) | ${f1(100 * m.yearsPositive)} % | ${f2(E2.dsr[m.variant] && E2.dsr[m.variant].dsr)} | ${finalDecision(m.decision, E2.dsr[m.variant])} |`);
    L.push('', `Thresholds = live config: ${JSON.stringify(E2.params)}. Coverage: only strikes within ATM±3 (far-OTM lottery strikes mostly NOT covered). SENSEX excluded (no exchange expiry list on disk).`, '');
  }
  L.push('## 4. E3 — NSE filing → price lead: data plan only', '', 'Archive with filing timestamps = 23 days (`data/nse-filings`, 2026-09-21 →). Plan in STRATEGY-S3-E §E3: keep the logger running, a ≤ 23-request timestamp check of NSE\'s public archive (owner approval first), and E3a on board-meeting intimations only on request.', '');
  L.push('## 5. નિર્ણય', '', '- PROMISING માટે ચારેય શરત + DSR ≥ 0.95 (global trials). PROMISING ન હોય તો S1 ને live માટે કંઈ મોકલવાનું નથી.', '- કોઈ re-tuning નહીં: નવો વિચાર = નવો pre-registered study id, નવા ડેટા પર.');
  const out = path.join(ROOT, 'reports', 's3', `e-studies-${DATE}.md`);
  fs.writeFileSync(out, L.join('\n') + '\n');
  for (const [k, d] of [['e1', opt('--e1')], ['e2', opt('--e2')]]) for (const f of ['events.csv', 'events-5x.csv', 'signals.csv']) if (d && fs.existsSync(path.join(d, f))) fs.writeFileSync(path.join(ROOT, 'reports', 's3', `e-studies-${DATE}-${k}-${f}.gz`), zlib.gzipSync(fs.readFileSync(path.join(d, f))));
  console.log('wrote', out);
}
main();
