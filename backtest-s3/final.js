#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/final.js — foreground sequencer for the closing runs once the night fetch is over (0 Dhan calls):
 *   T190  ORB+EMA v1 final run (stocks + index, options 2020+) → reports/s3/orb-ema-<date>.md
 *   T191/T192 squeeze + H2 re-run with the fetched premiums      → reports/s3/squeeze-h2-<date>.md
 * Same frozen rules (STRATEGY-S3 v1, STRATEGY-S3-SQUEEZE v1); nothing is tuned here.
 * Scheduled runs have a hard stop: a step starts only if its expected duration (last measured in
 * data-s3/final-timings.json, else EST below) still ends before --deadline (HH:MM IST); otherwise the script
 * prints the command to resume with (--from <step>). Refuses while data-s3/chain.lock holds a live pid (the data is
 * still being fetched) unless --force.
 *   node backtest-s3/final.js [--date YYYY-MM-DD] [--from <step>] [--deadline 18:05] [--dry] [--force]
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DATE = opt('--date', new Date(Date.now() + 19800e3).toISOString().slice(0, 10));
const OUT = (t) => `data-s3/out/${t}`;
const T = `final-${DATE}`, SA = `squeeze-A-${DATE}-final`, SB = `squeeze-B-${DATE}-final`;
const NODE = [process.execPath, '--max-old-space-size=8000'];

/* last three = sensitivity (2026-10-13 data audit): the same runs with the weekend mock/test sessions dropped
   (S3_DROP_MOCK=1, calendar-s3.js); they run after every primary step, so a deadline cut loses only them */
const DROP = { S3_DROP_MOCK: '1' };
/* T194 sensitivity: stock bars back-adjusted before each exchange-VERIFIED split/bonus (corp-actions.js → data-s3/corp-actions.json) */
const ADJ = { S3_ADJUST_CA: '1' };
const DQ = `reports/s3/data-quality-${DATE}`;
const STEPS = [
  { id: 'eta', cmd: ['backtest-s3/eta.js'] },
  { id: 'audit', cmd: ['backtest-s3/audit-data.js', '--out', `${DQ}.md`] },
  { id: 'corpActions', cmd: ['backtest-s3/corp-actions.js', '--in', `${DQ}.json`] },
  { id: 'priceBasis', cmd: ['backtest-s3/price-basis.js', '--all', '--every', '20'] },
  /* T195 follow-up: rebased daily levels vs the 1-min open on every fetched stock (data-s3/rebase-check.json) */
  { id: 'rebaseCheck', cmd: ['backtest-s3/rebase-check.js'] },
  { id: 'run', cmd: ['backtest-s3/run.js', '--sims', '1000', '--tag', T] },
  { id: 'options', cmd: ['backtest-s3/options.js', '--trades', `${OUT(T)}/trades.csv`, '--sims', '1000', '--tag', `${T}-opt`] },
  { id: 'report', cmd: ['backtest-s3/report.js', '--run', OUT(T), '--opt', OUT(`${T}-opt`), '--date', DATE] },
  { id: 'squeezeA', cmd: ['backtest-s3/squeeze.js', '--study', 'A', '--sims', '1000', '--tag', SA] },
  { id: 'squeezeB', cmd: ['backtest-s3/squeeze.js', '--study', 'B', '--sims', '1000', '--tag', SB] },
  { id: 'squeezeReport', cmd: ['backtest-s3/squeeze-report.js', '--A', OUT(SA), '--B', OUT(SB), '--date', DATE] },
  { id: 'nomockRun', cmd: ['backtest-s3/run.js', '--sims', '1000', '--tag', `${T}-nomock`], env: DROP },
  { id: 'nomockSqueezeA', cmd: ['backtest-s3/squeeze.js', '--study', 'A', '--sims', '1000', '--no-options', '--tag', `${SA}-nomock`], env: DROP },
  { id: 'nomockSqueezeB', cmd: ['backtest-s3/squeeze.js', '--study', 'B', '--sims', '1000', '--no-options', '--tag', `${SB}-nomock`], env: DROP },
  { id: 'adjcaRun', cmd: ['backtest-s3/run.js', '--sims', '1000', '--tag', `${T}-adjca`], env: ADJ },
];

/* seconds per step, used until final-timings.json holds a measured one. MEASURED 2026-10-13 22:18–22:29 on the night's data
   (smoke tags smoke-timing-*): options 71 (index trades), squeezeA 145, squeezeB 51, audit 103, rebaseCheck 72; run = 22 of 110
   stocks 88 s → all 110 + index ≈ 540 (Estimated); the rest Estimated. Sum ≈ 40 min. */
const EST = { eta: 10, audit: 120, corpActions: 60, priceBasis: 120, rebaseCheck: 90, run: 600, options: 150, report: 30,
  squeezeA: 170, squeezeB: 70, squeezeReport: 30, nomockRun: 600, nomockSqueezeA: 120, nomockSqueezeB: 60, adjcaRun: 600 };
const TIMINGS = path.join(ROOT, 'data-s3', 'final-timings.json');

/** minutes since IST midnight → is it still before 'HH:MM'? (pure, tested) */
function beforeDeadline(nowMs, hhmm) {
  if (!hhmm) return true;
  const [h, m] = hhmm.split(':').map(Number); const d = new Date(nowMs + 19800e3);
  return d.getUTCHours() * 60 + d.getUTCMinutes() < h * 60 + m;
}
/** does a step of `sec` seconds started now still end by 'HH:MM' IST (same IST day)? (pure, tested) */
function fits(nowMs, hhmm, sec) {
  if (!hhmm) return true;
  const [h, m] = hhmm.split(':').map(Number);
  const dayStart = Math.floor((nowMs + 19800e3) / 86400e3) * 86400e3 - 19800e3;
  const end = dayStart + (h * 60 + m) * 60e3;
  return nowMs < end && nowMs + sec * 1000 <= end;
}
/** last measured duration of a step, else the built-in estimate (pure, tested) */
function estimateOf(id, timings) { const t = timings && timings[id]; return t && Number.isFinite(t.sec) && t.sec > 0 ? t.sec : EST[id]; }
function readTimings() { try { return JSON.parse(fs.readFileSync(TIMINGS, 'utf8')); } catch (_) { return {}; } }
/** steps from id (inclusive); unknown id → [] (pure, tested) */
function stepsFrom(id) { const i = id ? STEPS.findIndex((s) => s.id === id) : 0; return i < 0 ? [] : STEPS.slice(i); }

function chainAlive() {
  try {
    const pid = Number(fs.readFileSync(path.join(ROOT, 'data-s3', 'chain.lock'), 'utf8').split(/\s/)[0]);
    if (!pid) return null; process.kill(pid, 0); return pid;
  } catch (_) { return null; }
}

function main() {
  const todo = stepsFrom(opt('--from', null));
  if (!todo.length) { console.error(`unknown --from; steps: ${STEPS.map((s) => s.id).join(', ')}`); process.exit(2); }
  const pid = chainAlive();
  if (pid && !args.includes('--force') && !args.includes('--dry')) { console.log(`chain pid ${pid} is still fetching (data-s3/chain.lock) — final run waits; nothing started`); return; }
  for (const s of todo) {
    const line = `${s.env ? Object.entries(s.env).map(([k, v]) => `${k}=${v} `).join('') : ''}node ${s.cmd.join(' ')}`;
    if (args.includes('--dry')) { console.log(`[${s.id}] ${line}`); continue; }
    const timings = readTimings(), est = estimateOf(s.id, timings);
    if (!fits(Date.now(), opt('--deadline', null), est)) { console.log(`deadline ${opt('--deadline')}: step ${s.id} (~${Math.round(est / 60)} min${timings[s.id] ? ' measured' : ' estimated'}) would not end before it — resume with: node backtest-s3/final.js --date ${DATE} --from ${s.id}`); return; }
    console.log(`\n[${s.id}] ${line}`);
    const t0 = Date.now();
    const r = spawnSync(NODE[0], [...NODE.slice(1), ...s.cmd], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...(s.env || {}) } });
    const sec = Math.round((Date.now() - t0) / 1000);
    console.log(`[${s.id}] exit ${r.status} in ${sec} s`);
    if (r.status !== 0) { console.log(`stopped — fix, then: node backtest-s3/final.js --date ${DATE} --from ${s.id}`); process.exit(1); }
    try { fs.writeFileSync(TIMINGS, JSON.stringify({ ...readTimings(), [s.id]: { sec, at: new Date().toISOString(), date: DATE } }, null, 1)); } catch (_) { /* timing is advisory */ }
  }
  if (!args.includes('--dry')) console.log('final runs complete');
}

if (require.main === module) main();
module.exports = { STEPS, EST, beforeDeadline, fits, estimateOf, stepsFrom };
