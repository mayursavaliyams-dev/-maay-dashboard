#!/usr/bin/env node
'use strict';
/** backtest-s3/e13-report.js — Gujarati report reports/s3/E13-result.md from e13-gate.js JSON (+ the kit's STRATEGY-MATRIX.md). Offline.
 *  node backtest-s3/e13-report.js [--kit data-s3/e13-out-chunked] */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const KIT = path.resolve(ROOT, args.includes('--kit') ? args[args.indexOf('--kit') + 1] : 'data-s3/e13-out-chunked');
const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 's3', 'E13-result.json'), 'utf8'));
const f = (v, d = 2) => (v === null || v === undefined ? '—' : v === Infinity ? '∞' : Number(v).toFixed(d));
const t = (b) => (b ? '✅' : '❌');
const c = (x) => (x.n < 30 ? `— (${x.n})` : `${f(x.pf)} (${x.n})`);
const S = j.strategies;
const L = [`# E13 Strategy matrix — કઈ strategy ક્યારે ચાલે છે (${j.window.from} → ${j.window.to}, ${j.window.sessions} સત્ર)`, '',
  `Frozen: \`${j.frozen}\` (+ DATA NOTE) · kit strategies.js READ-ONLY · stock underlying gate · net trendR (R) · ખર્ચ 0.06% · random ${j.runs} runs seed ${j.GATE.seed} · ${j.createdAt}`, '',
  '## 1. ચુકાદો કોષ્ટક (stocks)', '', '| Strategy | n | PF | Win % | Avg R | મહિના + | random p95 | PF≥1.3 | n≥100 | >p95 | મહિના≥70% | ચુકાદો |', '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...S.map((s) => `| ${s.name} | ${s.n} | ${f(s.pf)} | ${f(s.win, 1)} | ${f(s.meanR, 3)} | ${s.monthsPos === null ? '—' : Math.round(s.monthsPos * 100) + '%'} | ${f(s.randomP95)} | ${t(s.pf >= 1.3)} | ${t(s.n >= 100)} | ${t(s.beatsRandom)} | ${t(s.monthsPos >= 0.7)} | **${s.verdict}** |`), '',
  'GATE: PF ≥ 1.3 · n ≥ 100 · random p95 કરતાં વધુ · ≥ 70% મહિના પોઝિટિવ → PROMISING (EDGE નહીં = નફાનો દાવો નહીં). n < 30 → "—".', '',
  '## 2. 19-દિવસની hypothesis ની ચકાસણી (descriptive, ચુકાદો નહીં)', '', '| Strategy | 10:00 પહેલાં PF (n) | 10:00 પછી PF (n) | Expiry week PF (n) | સામાન્ય PF (n) | Option est. median % (n) |', '|---|---|---|---|---|---|',
  ...S.map((s) => `| ${s.name} | ${c(s.before10)} | ${c(s.after10)} | ${c(s.expiryWeek)} | ${c(s.normal)} | ${f(s.option.median, 1)} (${s.option.n}) |`), '',
  '## 3. NIFTY 10:00 વાગ્યે (live માં વાપરી શકાય)', '', '| Strategy | UP | DOWN | FLAT |', '|---|---|---|---|',
  ...S.map((s) => `| ${s.name} | ${c(s.nifty10.UP)} | ${c(s.nifty10.DOWN)} | ${c(s.nifty10.FLAT)} |`), '',
  '## 4. મહિના પ્રમાણે (કુલ trendR)', ''];
const months = [...new Set(S.flatMap((s) => Object.keys(s.months)))].sort();
L.push(`| Strategy | ${months.join(' | ')} |`, `|---|${months.map(() => '---').join('|')}|`, ...S.map((s) => `| ${s.name} | ${months.map((m) => f(s.months[m], 1)).join(' | ')} |`), '',
  '## 5. LATE lane (10:00 પછી STARTING + RVOL ≥ 3), કલાક પ્રમાણે', '', 'Frozen §4 પ્રમાણે E12 lane ડેટામાંથી: n 0–2 → "—" (ડેટા અપૂરતો).', '',
  '## 6. ચેતવણી', '', '- Splits descriptive છે: જોયા પછી સારો cell પસંદ કરવો એ hindsight છે. ચુકાદો ફક્ત 13 આખી strategies પર.',
  '- Option = ESTIMATE (kit formula, પાછલા દિવસનો NSE bhav close); option કોલમ gate માં નથી. Universe = આજની F&O યાદી (survivorship).',
  `- Kit નું આખું matrix (NIFTY day, WITH/AGAINST, time buckets, index): \`${path.relative(ROOT, path.join(KIT, 'STRATEGY-MATRIX.md')).replace(/\\/g, '/')}\``, '');
fs.writeFileSync(path.join(ROOT, 'reports', 's3', 'E13-result.md'), L.join('\n')); console.log('wrote reports/s3/E13-result.md');
