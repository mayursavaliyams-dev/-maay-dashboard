'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   phase4-fetch-supervisor — runs the remaining Phase 4 fetch unattended
   (docs/218 §3). Meant to be started DETACHED (Win32_Process.Create, see
   tools/phase4-fetch-detached.ps1) so a closed session cannot kill it.

   - waits until --not-before (IST "YYYY-MM-DD HH:MM", default 2026-10-11 00:05)
   - starts worker processes of tools/phase4-fetch.js (cache-aware → resumable:
     after a crash / reboot simply start the supervisor again)
   - cross-process rate: slot scheme of phase4-dhan.js (≤ 5 starts per second)
   - day budget: each worker stops at PHASE4_DAY_STOP (36,000 of THIS job's calls
     per IST day, the owner's 40,000 minus room for the live bot); when tasks are
     left and the day is spent it waits for the next IST day (00:05)
   - never runs 08:55-15:35 IST on a weekday (phase4-dhan refuses as well)
   - logs to bt-data/phase4/logs/supervisor.log; exits when nothing is left or
     at --until (IST, default 2026-10-12 08:30)
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..'); // was old-PC hardcoded path
const LOG = path.join(ROOT, 'bt-data', 'phase4', 'logs', 'supervisor.log');
const IST = 330 * 60000;
const istNow = () => new Date(Date.now() + IST).toISOString().slice(0, 16).replace('T', ' ');
const log = (s) => { const l = `${istNow()} IST ${s}`; fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, l + '\n'); console.log(l); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

function remaining() {
  delete require.cache[require.resolve(path.join(ROOT, 'tools', 'phase4-fetch.js'))];
  const F = require(path.join(ROOT, 'tools', 'phase4-fetch.js'));
  const out = {};
  for (const k of ['ro-index', 'ro-stock', 'ro-stock2', 'spot']) out[k] = F.tasks(k).filter((t) => !fs.existsSync(t.file)).length;
  return out;
}
function runWorkers(plan) {
  const N = plan.length;
  return Promise.all(plan.map(([kind, w, of], j) => new Promise((res) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'tools', 'phase4-fetch.js'), 'run', '--kind', kind, '--worker', String(w), '--of', String(of), '--gap', '2000', '--slot', `${j}/${N}`, '--yes-call-dhan'],
      { cwd: ROOT, stdio: 'ignore', windowsHide: true });
    p.on('exit', (code) => res(code));
  })));
}
async function main() {
  const notBefore = arg('--not-before', '2026-10-11 00:05'), until = arg('--until', '2026-10-12 08:30');
  log(`supervisor start (pid ${process.pid}); not before ${notBefore}, until ${until}; remaining ${JSON.stringify(remaining())}`);
  while (istNow() < notBefore) await sleep(60e3);
  for (let round = 1; round <= 6 && istNow() < until; round++) {
    const rem = remaining();
    const left = rem['ro-stock'] + rem['ro-stock2'] + rem['ro-index'] + rem.spot;
    if (!left) { log('nothing left — done'); break; }
    const plan = [];
    if (rem['ro-stock']) for (let w = 0; w < 10; w++) plan.push(['ro-stock', w, 10]);
    if (rem['ro-stock2']) for (let w = 0; w < 8; w++) plan.push(['ro-stock2', w, 8]);
    if (rem['ro-index']) plan.push(['ro-index', 0, 1]);
    if (rem.spot) plan.push(['spot', 0, 1]);
    log(`round ${round}: ${left} windows left ${JSON.stringify(rem)} → ${plan.length} workers`);
    const codes = await runWorkers(plan);
    const after = remaining();
    log(`round ${round} ended (exit codes ${[...new Set(codes)].join(',')}); left ${JSON.stringify(after)}`);
    const leftAfter = Object.values(after).reduce((a, b) => a + b, 0);
    if (!leftAfter) { log('nothing left — done'); break; }
    /* workers exit on the day budget or on errors: retry the same day once after 10 min if progress was made,
       otherwise wait for the next IST day */
    if (leftAfter < left && round % 2 === 1) { await sleep(10 * 60e3); continue; }
    const today = istNow().slice(0, 10);
    log(`waiting for the next IST day after ${today}`);
    while (istNow().slice(0, 10) === today || istNow().slice(11) < '00:05') { if (istNow() >= until) break; await sleep(60e3); }
  }
  log(`supervisor exit; remaining ${JSON.stringify(remaining())}`);
}
main().catch((e) => { log(`FATAL ${e.stack || e.message}`); process.exitCode = 1; });
