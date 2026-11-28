#!/usr/bin/env node
'use strict';
/** backtest-s3/e12x-report.js — Gujarati report for the E12 addendum (E12-19/E12-20) from e12x-run.js JSON. Offline.
 *  node backtest-s3/e12x-report.js [reports/s3/e12x-expiry-<date>.json] */
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'reports', 's3');
const file = process.argv[2] || fs.readdirSync(dir).filter((f) => /^e12x-expiry-.*\.json$/.test(f)).sort().pop();
const j = JSON.parse(fs.readFileSync(path.isAbsolute(file) ? file : path.join(dir, path.basename(file)), 'utf8'));
const f = (v, d = 2) => (v === null || v === undefined ? '—' : v === Infinity ? '∞' : Number(v).toFixed(d));
const tick = (b) => (b ? '✅' : '❌');
const A = j.lanes['E12-19'], B = j.lanes['E12-20'];
const gateRows = (a) => [
  ['PF ≥ 1.3', f(a.pf), a.pf >= 1.3], ['n ≥ 100', a.n, a.n >= 100], ['PF > random p95', `${f(a.pf)} vs ${f(a.random.p95Pf)}`, a.beatsRandom],
  ['≥ 70% મહિના +', a.monthsPos === null ? '—' : Math.round(a.monthsPos * 100) + '%', a.monthsPos >= 0.7]];
const L = [`# E12 addendum — ONE-SIDE expiry week vs સામાન્ય (OUT-OF-SAMPLE ${j.window.from} → ${j.window.to}, ${j.window.sessions} સત્ર)`, '',
  `Frozen: \`${j.frozen}\` · INFO_ONLY · ફક્ત underlying gate · option = ESTIMATE · ખર્ચ 0.06% · બનાવ્યું ${j.createdAt}`, '',
  `## ચુકાદો: hypothesis **${j.hypothesis}**`, '', 'નિયમ: E12-19 PROMISING **અને** PF(E12-19) > PF(E12-20) → CONFIRMED, નહીંતર REJECTED.', '',
  '| Lane | n | Win % | PF | Avg R | Avg net % | મહિના + | random p95 PF | ચુકાદો |', '|---|---|---|---|---|---|---|---|---|',
  ...[['E12-19 expiry week (≤3 દિવસ)', A], ['E12-20 સામાન્ય', B]].map(([k, a]) => `| ${k} | ${a.n} | ${f(a.win, 1)} | ${f(a.pf)} | ${f(a.avgR)} | ${f(a.avgNet, 3)} | ${a.monthsPos === null ? '—' : Math.round(a.monthsPos * 100) + '%'} | ${f(a.random.p95Pf)} | **${a.verdict}** |`), '',
  '## GATE (E12-19)', '', '| શરત | મૂલ્ય | |', '|---|---|---|', ...gateRows(A).map(([a, b, c]) => `| ${a} | ${b} | ${tick(c)} |`), '',
  '## GATE (E12-20)', '', '| શરત | મૂલ્ય | |', '|---|---|---|', ...gateRows(B).map(([a, b, c]) => `| ${a} | ${b} | ${tick(c)} |`), '',
  '## UP / DOWN', '', '| Lane | UP n / PF | DOWN n / PF |', '|---|---|---|', ...[['E12-19', A], ['E12-20', B]].map(([k, a]) => `| ${k} | ${a.up.n} / ${f(a.up.pf)} | ${a.down.n} / ${f(a.down.pf)} |`), '',
  '## મહિના પ્રમાણે (કુલ net %)', '', '| મહિનો | E12-19 | E12-20 |', '|---|---|---|',
  ...[...new Set([...Object.keys(A.months), ...Object.keys(B.months)])].sort().map((m) => `| ${m} | ${f(A.months[m])} | ${f(B.months[m])} |`), '',
  '## Option (ESTIMATE — gate માં નહીં)', '', '| Lane | avg option % | option PF |', '|---|---|---|', `| E12-19 | ${f(A.optAvg)} | ${f(A.optPf)} |`, `| E12-20 | ${f(B.optAvg)} | ${f(B.optPf)} |`, '',
  `opt1m દિવસ આ window માં: ${j.data.opt1mDays} (ડેટા મળ્યો નથી) → option = ESTIMATE (delta 0.5, premium 2.25%, theta 4%/દિવસ, ખર્ચ 1%).`, ''];
if (j.insampleContext) {
  const c = j.insampleContext;
  L.push('## In-sample સંદર્ભ (E14 window — hypothesis નો સ્ત્રોત, પુરાવો નથી)', '', '| | n | PF | Avg net % |', '|---|---|---|---|',
    `| expiry week (≤3) | ${c.exp.n} | ${f(c.exp.pf)} | ${f(c.exp.avgNet, 3)} |`, `| સામાન્ય | ${c.normal.n} | ${f(c.normal.pf)} | ${f(c.normal.avgNet, 3)} |`, '');
}
L.push('## ડેટા અને ચેતવણી', '', `- ${j.data.stocks} stocks, warm-up ${j.data.warmupSessions} સત્ર, expiry-week દિવસ ${j.window.expiryWeekDays}, expiries ${j.expiries.join(', ')}`,
  `- છોડેલા: ${JSON.stringify(j.skipped)}`, '- Universe = આજની F&O યાદી (survivorship). એક દિવસના trades એકબીજા સાથે જોડાયેલા છે. નફાનો દાવો નથી; INFO_ONLY.', '');
const out = path.join(dir, path.basename(file).replace(/\.json$/, '.md'));
fs.writeFileSync(out, L.join('\n')); console.log('wrote', out);
