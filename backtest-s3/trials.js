#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/trials.js — GLOBAL trials ledger across every S3 study (owner order 2026-10-13 ~23:2x).
 * A trial = one decision row evaluated on data (a rule variant × group × instrument class), INCLUDING sensitivity
 * re-runs (conservative: anything that was looked at counts). data-s3/trials.json is the ledger;
 * reports/s3/TRIALS.md is rendered from it. DSR for any S3 study uses N = total() at the time of its run.
 *   node backtest-s3/trials.js            render the report
 *   require: add({ study, run, rows, note }) (idempotent per study+run), total()
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data-s3', 'trials.json');
const MD = path.join(ROOT, 'reports', 's3', 'TRIALS.md');

const SEED = [
  { study: 'ORB+EMA v1', run: 'interim-index-2026-10-13 underlying index', rows: 6, note: '6 variants (ORB 3/15/30 × A/B), index group' },
  { study: 'Squeeze A', run: 'squeeze-A-2026-10-13 underlying', rows: 4, note: 'tf 5 / tf 3 × 5 indices / live-3 subset' },
  { study: 'Squeeze A', run: 'squeeze-A-2026-10-13 options', rows: 4, note: 'same rows, ATM options 2020+ (partial premiums)' },
  { study: 'Squeeze A', run: 'squeeze-A-2026-10-13-nomock (sensitivity)', rows: 4, note: 'weekend mock sessions dropped' },
  { study: 'Squeeze A', run: 'squeeze-A-2026-10-13-session (sensitivity)', rows: 4, note: 'whole-session events' },
  { study: 'H2 index', run: 'squeeze-B-2026-10-13 underlying', rows: 2, note: '0.5 % × 5 indices / live-3' },
  { study: 'H2 index', run: 'squeeze-B-2026-10-13 options', rows: 2, note: 'partial premiums (n 7)' },
  { study: 'H2 index', run: 'squeeze-B-2026-10-13 0.25 % sensitivity', rows: 1, note: 'pre-registered sensitivity, not decisive' },
  { study: 'H2 index', run: 'squeeze-B-2026-10-13-cls (sensitivity)', rows: 2, note: 'scheduled-run sensitivity' },
  { study: 'H2 index', run: 'squeeze-B-2026-10-13-nomock (sensitivity)', rows: 2, note: 'weekend mock sessions dropped' },
];

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return { created: new Date().toISOString(), rule: 'every evaluated decision row counts, sensitivities included', entries: SEED.map((e) => ({ ...e, at: '2026-10-13 (seeded from the run folders)' })) }; }
}
function save(j) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(j, null, 1)); }
function total(j = load()) { return j.entries.reduce((a, e) => a + e.rows, 0); }
function add(e) {
  const j = load();
  const i = j.entries.findIndex((x) => x.study === e.study && x.run === e.run);
  const row = { ...e, at: new Date(Date.now() + 19800e3).toISOString().slice(0, 16).replace('T', ' ') + ' IST' };
  if (i >= 0) j.entries[i] = row; else j.entries.push(row);
  save(j); render(j); return total(j);
}
/* Entries written by e8-oneside.js before 2026-11-24 lack `study` (source 's3-e8'); name them, total unchanged. */
function studyOf(e) { return e.study || (e.source === 's3-e8' ? 'S3-E8 oneside' : (e.source || 'unnamed')); }
function render(j = load()) {
  j.entries.forEach((e) => { if (!e.study) e.study = studyOf(e); });
  const by = {}; for (const e of j.entries) by[e.study] = (by[e.study] || 0) + e.rows;
  const L = ['# S3 global trials ledger', '', `Rule: ${j.rule}. Deflated Sharpe of any S3 study uses N = the total at the time of its run.`, '',
    `**Total trials: ${total(j)}**`, '', '| Study | Trials |', '|---|---|', ...Object.entries(by).map(([k, v]) => `| ${k} | ${v} |`), '',
    '| Study | Run | Rows | Note | Logged |', '|---|---|---|---|---|', ...j.entries.map((e) => `| ${e.study} | ${e.run} | ${e.rows} | ${e.note || ''} | ${e.at} |`), ''];
  fs.mkdirSync(path.dirname(MD), { recursive: true }); fs.writeFileSync(MD, L.join('\n'));
}
if (require.main === module) { const j = load(); save(j); render(j); console.log('total trials', total(j)); }
module.exports = { add, total, load, render };
