#!/usr/bin/env node
'use strict';
/** backtest-s3/e14-report.js — renders reports/s3/e14-early915-<date>.md (Gujarati tables) from e14-run.js's JSON. Offline.
 *  node backtest-s3/e14-report.js [path to e14-early915-<date>.json] */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const dir = path.join(ROOT, 'reports', 's3');
const file = process.argv[2] || fs.readdirSync(dir).filter((f) => /^e14-early915-.*\.json$/.test(f)).sort().pop();
const j = JSON.parse(fs.readFileSync(path.isAbsolute(file) ? file : path.join(dir, file), 'utf8'));
const f = (v, d = 2) => (v === null || v === undefined ? '—' : v === Infinity ? '∞' : Number(v).toFixed(d));
const NAMES = { T1: 'T1 બધા WATCH', T2: 'T2 UP', T3: 'T3 DOWN', T4: 'T4 A5 RVOL કાઢ્યું', T5: 'T5 A7 VWAP કાઢ્યું', T6: 'T6 C1 buildup કાઢ્યું', T7: 'T7 ONE-SIDE 09:30–10:00' };
const A = j.arms, ks = Object.keys(A);
const row = (k, a) => `| ${NAMES[k] || k} | ${a.n} | ${f(a.win, 1)} | ${f(a.pf)} | ${f(a.avgR)} | ${f(a.avgNet, 3)} | ${a.monthsPos === null ? '—' : Math.round(a.monthsPos * 100) + '%'} |`;
const L = [];
L.push(`# E14 EARLY 9:15 — બેકટેસ્ટ પરિણામ (${j.window.from} → ${j.window.to}, ${j.window.sessions} સત્ર)`, '',
  `Frozen: \`${j.frozen}\` · INFO_ONLY · ફક્ત underlying (option = ESTIMATE) · ખર્ચ 0.06% · બનાવ્યું ${j.createdAt}`, '',
  '## 1. નિર્ણય કોષ્ટક', '', '| Arm | n | Win % | PF | Avg R | Avg net % | મહિના + | random p95 PF | random કરતાં સારું | ચુકાદો |', '|---|---|---|---|---|---|---|---|---|---|');
for (const k of ks) { const a = A[k]; L.push(`| ${NAMES[k]} | ${a.n} | ${f(a.win, 1)} | ${f(a.pf)} | ${f(a.avgR)} | ${f(a.avgNet, 3)} | ${a.monthsPos === null ? '—' : Math.round(a.monthsPos * 100) + '%'} | ${f(a.random.p95Pf)} | ${a.beatsRandom ? 'હા' : 'ના'} | **${a.verdict}** |`); }
L.push('', 'GATE: PF ≥ 1.3 · n ≥ 100 · random p95 કરતાં વધુ · ≥ 70% મહિના પોઝિટિવ → PROMISING, નહીંતર NO EDGE (n < 30 → "—"). ચુકાદો ફરી ટ્યુન થતો નથી.', '',
  '| Arm | નાપાસ થયેલ GATE શરતો |', '|---|---|', ...ks.map((k) => `| ${NAMES[k]} | ${A[k].gateFails.join(', ') || 'બધી પાસ'} |`), '');
L.push('## 2. UP / DOWN અને expiry અઠવાડિયું', '', '| Arm | UP n / PF | DOWN n / PF | Expiry-week n / PF | સામાન્ય n / PF |', '|---|---|---|---|---|',
  ...ks.map((k) => { const a = A[k]; const c = (x) => `${x.n} / ${f(x.pf)}`; return `| ${NAMES[k]} | ${c(a.up)} | ${c(a.down)} | ${c(a.expWeek)} | ${c(a.normal)} |`; }), '');
const months = [...new Set(ks.flatMap((k) => Object.keys(A[k].months)))].sort();
L.push('## 3. મહિના પ્રમાણે (કુલ net %, ટ્રેડ સંખ્યા)', '', `| મહિનો | ${ks.map((k) => k).join(' | ')} |`, `|---|${ks.map(() => '---').join('|')}|`,
  ...months.map((m) => `| ${m} | ${ks.map((k) => (A[k].months[m] === undefined ? '—' : f(A[k].months[m], 2))).join(' | ')} |`), '');
const d = (k) => (A.T1.pf !== null && A[k].pf !== null ? f(A[k].pf - A.T1.pf) : '—');
L.push('## 4. દરેક check કાઢવાની અસર (T1 સામે)', '', '| Arm | n | PF | ΔPF vs T1 | Avg net % |', '|---|---|---|---|---|',
  ...['T1', 'T4', 'T5', 'T6'].map((k) => `| ${NAMES[k]} | ${A[k].n} | ${f(A[k].pf)} | ${k === 'T1' ? '—' : d(k)} | ${f(A[k].avgNet, 3)} |`), '',
  `## 5. ONE-SIDE (T7) વિરુદ્ધ EARLY 9:15 (T1)`, '', `| | stock-દિવસ |`, '|---|---|', `| T1 WATCH | ${j.t7vsT1.t1StockDays} |`, `| T7 ONE-SIDE | ${j.t7vsT1.t7StockDays} |`, `| બંનેમાં સામાન્ય | ${j.t7vsT1.overlap} |`, '',
  '## 6. Random સરખામણી (1,000 runs, seed 1409)', '', '| Arm | random median PF | random p95 PF | random p95 avg net % | દિવસો |', '|---|---|---|---|---|',
  ...ks.map((k) => `| ${NAMES[k]} | ${f(A[k].random.p50Pf)} | ${f(A[k].random.p95Pf)} | ${f(A[k].random.p95Mean, 3)} | ${A[k].random.daysUsed ?? '—'} |`), '',
  '## 7. Option (ESTIMATE — GATE માં નહીં)', '', '| Arm | avg option % | option PF |', '|---|---|---|', ...ks.map((k) => `| ${NAMES[k]} | ${f(A[k].optAvg, 2)} | ${f(A[k].optPf)} |`), '',
  'ધારણા: delta 0.5 · premium = spot ના 2.25% · theta 4%/દિવસ (સમયના પ્રમાણમાં) · ખર્ચ 1% round trip. વાસ્તવિક option bars નથી વપરાયા.', '',
  '## 8. ડેટા કવરેજ અને ચેતવણીઓ', '', `- 1-min ફાઇલો: ${j.data.m1Files} (${j.data.stocksWithM1} stocks) · futures 5-min ફાઇલો: ${j.data.futFiles}`,
  `- C1 (futures OI) ચકાસી શકાયું: ${j.data.c1TestableDays} દિવસ ${j.data.c1Span ? '(' + j.data.c1Span.join(' → ') + ')' : ''}. Dhan માં expired futures = 0 bars, તેથી જૂના દિવસોમાં C1 "ચકાસી ન શકાય" (પાસ પણ નહીં, ફેલ પણ નહીં) — C1 વાળા arms (T1–T5) ફક્ત આ દિવસોમાં. T6 બધા દિવસે.`,
  `- C2 UNTESTED (option bid/ask/OI ઇતિહાસ નથી) = પાસ ગણ્યું. C3 PARTIAL (IV ઇતિહાસ નથી → ≥3% gap ફેલ).`,
  `- છોડેલા: ${JSON.stringify(j.skipped)}`,
  '- Universe = આજની 218 F&O યાદી (survivorship); 6 મહિના, એક જ regime; ખર્ચ 0.06% ઓછો છે; નફાનો દાવો નથી; INFO_ONLY.', '');
fs.writeFileSync(path.join(dir, path.basename(file).replace(/\.json$/, '.md')), L.join('\n'));
console.log('wrote', file.replace(/\.json$/, '.md'));
