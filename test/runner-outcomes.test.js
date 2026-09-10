'use strict';
/**
 * runner-outcomes — PASS, FAIL and UNEVALUABLE are three outcomes, never two.
 * Run: node test/runner-outcomes.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:integration @test:characterization @test:rollback @test:security
 *
 * WHAT WENT WRONG
 *
 * `test/run.js` counted a suite as passing on exit code 0, and four suites exit
 * after announcing — in their own output — that they verified nothing:
 * route-smoke, capture-wiring, route-guard-install and greek-provenance all need
 * a server on :3000 and skip their live checks without one. route-smoke says it
 * plainly: "{n} routes were NOT checked. This is not a pass; it is an absence of
 * evidence." The runner then printed "121/121 suites passed".
 *
 * So on CI, or on any machine where `npm test` ran with the bot stopped, the
 * suite built specifically to catch dead routes checked zero routes and was
 * reported green. That is the exact PASS/UNEVALUABLE merge this project refuses
 * everywhere else — in the risk layer, in hl-verify, in the accuracy badge.
 *
 * WHAT THIS FILE PROVES, AND WHY IT HAS TO EXIST
 *
 * The four suites now exit 3 on that branch. With a server running — which is
 * how they are usually run — that branch is not taken, so simply running them
 * proves nothing about it. This file drives the REAL runner with synthetic
 * child suites whose exit codes are chosen, and checks what it counts and what
 * it prints. Nothing else in the repository exercises run.js at all.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('runner-outcomes — what "N/N suites passed" is allowed to mean\n');

/* ── a disposable test directory with a copy of the real runner ───────────────
 *
 * run.js discovers `*.test.js` beside itself, so a copy in a temp directory sees
 * only the synthetic suites written there. The runner itself is NOT reimplemented
 * — it is the real file, byte for byte. A reimplementation would test this file's
 * idea of the runner rather than the runner. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-runner-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} });

fs.copyFileSync(path.join(__dirname, 'run.js'), path.join(TMP, 'run.js'));

const suite = (name, code, msg) =>
  fs.writeFileSync(path.join(TMP, name),
    `console.log(${JSON.stringify(msg)}); process.exit(${code});\n`);

const runRunner = (env = {}) => {
  const r = spawnSync(process.execPath, [path.join(TMP, 'run.js')],
    { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};

/* ── §1 — an unevaluable suite is not a passing suite ────────────────────────*/
console.log('  §1 — counting');

suite('a-pass.test.js', 0, 'ok');
suite('b-unevaluable.test.js', 3, 'UNEVALUABLE — nothing was checked');
suite('c-pass.test.js', 0, 'ok');

let r = runRunner();
ok(/1 UNEVALUABLE/.test(r.out), 'the summary names the unevaluable suite count');
ok(/2\/3 suites passed/.test(r.out),
  'and the passed count EXCLUDES it — 2 of 3, not 3 of 3. This is the whole fix: '
  + 'the old runner printed 3/3 here');
ok(/b-unevaluable\.test\.js/.test(r.out),
  'the unevaluable suite is named, so a reader knows WHICH evidence is missing');
ok(r.status === 0,
  'and by default it does not fail the run — on a developer machine with the server '
  + 'down this is expected, and making it fatal would train people to ignore it');

/* ── §2 — REQUIRE_EVALUABLE makes an absence of evidence an error ────────────*/
console.log('\n  §2 — the release check');

r = runRunner({ REQUIRE_EVALUABLE: 'true' });
ok(r.status === 1,
  'REQUIRE_EVALUABLE=true turns UNEVALUABLE into a failing run — for CI, or a release gate');
ok(/1 UNEVALUABLE/.test(r.out), 'and it still reports the category rather than calling it a failure');

/* ── §3 — a real failure is still a failure, and is not confused with either ─*/
console.log('\n  §3 — failure is unchanged');

fs.writeFileSync(path.join(TMP, 'd-fail.test.js'), 'process.exit(1);\n');
r = runRunner();
ok(r.status === 1, 'a suite exiting 1 fails the run');
ok(/1 FAILED/.test(r.out), 'the failure count is reported');
ok(/1 UNEVALUABLE/.test(r.out), 'alongside — not merged into — the unevaluable count');
ok(/2\/4 suites passed/.test(r.out), 'and the passed count excludes both');
ok(/d-fail\.test\.js/.test(r.out), 'the failing suite is named');

/* ── §4 — everything green means everything green ────────────────────────────*/
console.log('\n  §4 — the clean case still reads cleanly');

fs.unlinkSync(path.join(TMP, 'b-unevaluable.test.js'));
fs.unlinkSync(path.join(TMP, 'd-fail.test.js'));
r = runRunner();
ok(r.status === 0 && /2\/2 suites passed/.test(r.out),
  'with nothing skipped and nothing failing, the summary is unqualified');
ok(!/UNEVALUABLE/.test(r.out),
  'and the word does not appear at all — the category is reported only when it is non-empty');

/* ── §4b — A SUITE THAT NEVER EXITS IS KILLED, AND NAMED ─────────────────────
 *
 * `spawnSync` with no timeout waits without bound. On 2026-09-08 three `npm test`
 * runs were found alive at once — started 13:25, 13:57 and 16:30 — each stopped at
 * the same suite, each holding a child that had printed its results and then
 * failed to exit. They had been accumulating for hours and the only symptom was
 * "the suite seems slow".
 *
 * The runner now passes a timeout. This is where that is proven, because a safety
 * net nobody has dropped anything into is not a safety net. SUITE_TIMEOUT_MS is
 * overridden to 3s so the check costs three seconds rather than five minutes. */
console.log('\n  §4b — a suite that never exits');

fs.writeFileSync(path.join(TMP, 'e-hang.test.js'),
  'console.log("printed everything, now hanging"); setInterval(() => {}, 1000);\n');

r = runRunner({ SUITE_TIMEOUT_MS: '3000' });
ok(/HUNG/.test(r.out),
  'a suite that prints and then never exits is reported as HUNG — the runner is no longer '
  + 'stopped by it');
ok(/e-hang\.test\.js/.test(r.out), 'and it is named, so the reader knows WHICH one to look at');
ok(r.status === 1, 'a hung suite fails the run — it did not pass, and it did not check anything further');
ok(!/e-hang\.test\.js.*asserted|✗ e-hang/.test(r.out),
  'it is NOT reported as a plain assertion failure — "it asserted something false" and '
  + '"it never came back" need different fixes, and sending the reader to the wrong one wastes the hour');
ok(/never exited|open handle|child process/.test(r.out),
  'and the message says where to look: a child process or an open handle, not a bad assert');

fs.unlinkSync(path.join(TMP, 'e-hang.test.js'));

/* The timeout must not fire on a merely slow suite. */
fs.writeFileSync(path.join(TMP, 'f-slow.test.js'),
  'setTimeout(() => { console.log("slow but finished"); process.exit(0); }, 1200);\n');
r = runRunner({ SUITE_TIMEOUT_MS: '6000' });
ok(!/HUNG/.test(r.out) && r.status === 0,
  'a suite that takes 1.2s under a 6s timeout is NOT killed — the limit is for hangs, not for slowness');
fs.unlinkSync(path.join(TMP, 'f-slow.test.js'));

/* ── §5 — the four real suites can actually reach exit 3 ─────────────────────
 *
 * §1-§4 prove the runner. This proves the four suites still have the branch —
 * they are usually run WITH a server, where the branch is not taken, so nothing
 * else would notice it being deleted. Source-level and deliberately so: reaching
 * the branch for real means taking :3000 down, which is the operator's live bot. */
console.log('\n  §5 — the four suites that need a server');

for (const f of ['route-smoke', 'capture-wiring', 'route-guard-install', 'greek-provenance']) {
  const src = fs.readFileSync(path.join(__dirname, `${f}.test.js`), 'utf8');
  ok(/process\.exit\(3\)|process\.exit\([^)]*\?\s*3\s*:|:\s*3\s*:/.test(src),
    `${f}: still exits 3 when it cannot gather its evidence`);
}

/* And the runner must still recognise that code. A constant renamed on one side
   only is exactly how this silently reverts. */
const runnerSrc = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8');
ok(/const UNEVALUABLE = 3;/.test(runnerSrc), 'the runner still defines UNEVALUABLE as 3');
ok(/r\.status === UNEVALUABLE/.test(runnerSrc), 'and still branches on it before the generic failure check');
ok(/timeout: SUITE_TIMEOUT_MS/.test(runnerSrc),
  'and still passes a timeout to spawnSync — without it, one hanging suite stops the whole run forever');
ok(/ETIMEDOUT/.test(runnerSrc),
  'and still recognises the timeout error code rather than inferring a hang from a null status alone');

console.log(`\n${pass} assertions passed`);
