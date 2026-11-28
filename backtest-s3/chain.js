#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/chain.js — S3 night fetch supervisor.
 * Owner order 2026-10-13 17:xx: up to 3 requests in parallel (≤ 5 req/s total, ≤ 15,000 S3 calls/day, 16:00–08:00 only,
 * shared counter via api-calls.js, back off on 429/errors); option priority tiers (fetch-options.js planTasks);
 * stocks underlying in parallel. So: 3 workers —
 *   W0 stocks 1-min (fetch-underlying.js stocks, 30-day windows)
 *   W1, W2 index options (fetch-options.js index --part 0/2, 1/2 — both walk the same priority list)
 * Rate: each worker keeps phase4-dhan's 1.5 s gap and its own 200 ms start slot (PHASE4_SLOT j/3) → ≤ 2 req/s total.
 * A worker that stops (S3_STOP: counter refused / budget / window) or ends with failures is restarted after a pause
 * while the night window is open; the chain exits at 08:00 IST or when every worker reports no work left.
 * One chain at a time: data-s3/chain.lock holds the pid (a stale lock of a dead pid is taken over).
 *   node backtest-s3/chain.js [--after <pid>] [--workers 3]
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const S = require('./dhan-s3.js');
const ROOT = path.join(__dirname, '..');
const LOCK = path.join(ROOT, 'data-s3', 'chain.lock');
const args = process.argv.slice(2);
const after = args.includes('--after') ? Number(args[args.indexOf('--after') + 1]) : null;
const NW = Math.min(3, Number(args.includes('--workers') ? args[args.indexOf('--workers') + 1] : 3));
const JOBS = [
  { name: 'stocks', argv: ['fetch-underlying.js', 'stocks', 'data-s3/fetch-spec-stocks.json', '--win', '30'] },
  { name: 'ro-0', argv: ['fetch-options.js', 'index', '--part', '0/2'] },
  { name: 'ro-1', argv: ['fetch-options.js', 'index', '--part', '1/2'] },
].slice(0, NW);
const PAUSE_STOP_MS = 10 * 60e3, PAUSE_FAIL_MS = 3 * 60e3, MAX_FAIL_RERUNS = 3;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date(Date.now() + 19800e3).toISOString().slice(11, 19);
const day = () => new Date(Date.now() + 19800e3).toISOString().slice(0, 10);
/* detached (no console): the chain's own lines go to data-s3/logs/chain-main-<day>.log too */
const log = (...a) => { const line = [now(), ...a].join(' '); console.log(line); try { fs.appendFileSync(path.join(ROOT, 'data-s3', 'logs', `chain-main-${day()}.log`), line + '\n'); } catch (_) { /* log dir */ } };
/** the open window has an end: 08:00 IST after the night — or, over a weekend / NSE holiday, the 08:00 of the next
    trading day (owner 2026-11-28: S3 may use Dhan all day when there is no session). Outside: the next window's end. */
const nightEnd = S.openUntil();

function takeLock() {
  try { const pid = Number(fs.readFileSync(LOCK, 'utf8').split(/\s/)[0]); if (pid && pid !== process.pid && alive(pid)) return pid; } catch (_) { /* no lock */ }
  fs.writeFileSync(LOCK, `${process.pid} ${new Date().toISOString()}\n`); return null;
}
function runOnce(job, slot) {
  return new Promise((resolve) => {
    const out = path.join(ROOT, 'data-s3', 'logs', `chain-${job.name}-${day()}.log`);
    const fd = fs.openSync(out, 'a');
    fs.writeSync(fd, `\n=== ${new Date().toISOString()} start ${job.argv.join(' ')} (slot ${slot}/${NW})\n`);
    const p = spawn(process.execPath, [path.join(__dirname, job.argv[0]), ...job.argv.slice(1)], { cwd: ROOT, env: { ...process.env, PHASE4_SLOT: `${slot}/${NW}` }, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const take = (d) => { fs.writeSync(fd, d); tail = (tail + d.toString()).slice(-2000); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    p.on('close', (code) => { fs.closeSync(fd); resolve({ code, tail }); });
  });
}
async function worker(job, slot) {
  let failReruns = 0, waitWhy = null;
  for (;;) {
    if (Date.now() >= nightEnd) { log(job.name, 'night window over — worker ends'); return; }
    if (!S.inWindow()) { log(job.name, 'outside the S3 window (trading day 08:00–16:00) — waiting'); await sleep(PAUSE_STOP_MS); continue; }
    /* read-only counter look first: no spawn (and no refused entry in the shared counter) while the day is full */
    let why; try { why = S.counterWait(require(path.join(ROOT, 'api-calls.js')).status()); } catch (e) { why = `counter check failed (${e.message})`; }
    if (why) { if (why.replace(/\d+/g, '#') !== waitWhy) log(job.name, 'waiting —', why); waitWhy = why.replace(/\d+/g, '#'); await sleep(PAUSE_STOP_MS); continue; }
    waitWhy = null;
    const r = await runOnce(job, slot);
    const last = r.tail.trim().split('\n').pop();
    log(job.name, 'exit', r.code, last.slice(0, 220));
    if (/^STOP/m.test(r.tail)) { await sleep(PAUSE_STOP_MS); continue; }              // counter refused / budget / window
    const m = /FINAL (\{.*\})/.exec(r.tail); const st = m ? JSON.parse(m[1]) : null;
    if (st && !st.failed) { log(job.name, 'complete — no work left'); return; }
    if (++failReruns > MAX_FAIL_RERUNS) { log(job.name, `still failing after ${MAX_FAIL_RERUNS} reruns — leaving the rest to the next night`); return; }
    await sleep(PAUSE_FAIL_MS);
  }
}
(async () => {
  const held = takeLock();
  if (held) { console.log(`another chain is running (pid ${held}) — exit`); return; }
  try {
    if (after) { while (alive(after)) await sleep(30000); log(`pid ${after} finished`); }
    log(`chain start: ${JOBS.map((j) => j.name).join(', ')}; ends ${new Date(nightEnd + 19800e3).toISOString().slice(0, 16)} IST`);
    await Promise.all(JOBS.map((j, i) => worker(j, i)));
    log('chain end');
  } finally { try { if (fs.readFileSync(LOCK, 'utf8').startsWith(String(process.pid))) fs.renameSync(LOCK, LOCK + '.done'); } catch (_) { /* gone */ } }
})();
