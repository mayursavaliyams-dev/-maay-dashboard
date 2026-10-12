#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/chain.js — run S3 fetch jobs ONE AT A TIME (S3-LOOP rule: one worker, no parallel fetch).
 * Optionally waits for a running PID first. Each job stops itself outside 16:00–08:00 IST or at the night budget
 * (backtest-s3/dhan-s3.js), so the chain ends cleanly at 08:00 and resumes from the stored files next time.
 *   node backtest-s3/chain.js [--after <pid>]
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const S = require('./dhan-s3.js');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const after = args.includes('--after') ? Number(args[args.indexOf('--after') + 1]) : null;
const JOBS = [
  ['fetch-underlying.js', 'index'],
  ['fetch-underlying.js', 'stocks', 'data-s3/fetch-spec-stocks.json', '--win', '30'],
  ['fetch-options.js', 'index', '--part', '0/1'],
];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (after) { while (alive(after)) await sleep(30000); console.log(new Date().toISOString(), `pid ${after} finished`); }
  for (const j of JOBS) {
    if (!S.inWindow()) { console.log(new Date().toISOString(), 'outside 16:00–08:00 IST — chain stops'); return; }
    const log = path.join(ROOT, 'data-s3', 'logs', `chain-${j[0].replace('.js', '')}-${j[1]}-${new Date(Date.now() + 19800e3).toISOString().slice(0, 10)}.log`);
    console.log(new Date().toISOString(), 'start', j.join(' '));
    const r = spawnSync(process.execPath, [path.join(__dirname, j[0]), ...j.slice(1)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
    fs.appendFileSync(log, (r.stdout || '') + (r.stderr || ''));
    console.log(new Date().toISOString(), 'end', j[0], j[1], 'exit', r.status, (r.stdout || '').trim().split('\n').pop());
  }
})();
