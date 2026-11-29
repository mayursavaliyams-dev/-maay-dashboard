/**
 * Test runner — executes every test/*.test.js in its own child process so one
 * failing suite doesn't abort the rest. Exit code is non-zero if any suite fails.
 * Run: npm test
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { guardFileSystemDeletes, removeTempTree } = require('./temp-delete-guard');

guardFileSystemDeletes(fs);
const dir = process.env.TEST_SOURCE_DIR || __dirname;
const deleteGuard = process.env.TEST_DELETE_GUARD_PATH || path.join(__dirname, 'temp-delete-guard.js');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).sort();
if (!files.length) { console.log('no test files found'); process.exit(0); }

/* ── runtime ledgers are redirected away from data/ for the whole run ─────────
 *
 * Measured 2026-09-02: `npm test` overwrote data/pop-book.json — the operator's
 * live paper ledger — reducing it from 8 rows to the 2 that pop-seller.test.js
 * creates, and the safe-write .bak alongside it was overwritten with the same
 * test rows on the next save. A manually opened paper position was lost and
 * could not be recovered from anywhere on disk.
 *
 * The tests were not wrong to write; they were wrong to write THERE. Redirecting
 * here fixes every suite at once, including ones written later that nobody
 * remembers to check. A per-file fix would have to be repeated forever.
 *
 * 2026-09-08: that reasoning was right and the list below had exactly ONE entry
 * for four months, because a redirect only works if the module reads an override
 * — and 50 of the repository's 51 hardcoded `data/` paths did not. Meanwhile
 * `test/confirmed-signals.test.js` was unlinking the real accuracy ledger on every
 * run. Adding a name here is half the fix; the module must resolve its path
 * through `data-paths.js` for the redirect to reach it.
 *
 * `test/data-path-overrides.test.js` counts what is still unprotected. */
const LEDGER_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-ledgers-'));
const LEDGER_ENV = {
  DATA_DIR: path.join(LEDGER_TMP, 'data'),
  DOTENV_CONFIG_PATH: path.join(LEDGER_TMP, 'dotenv-disabled'),
  SMOKE_BASE: 'http://127.0.0.1:59999',
  STOCK_PAPER_DIR:        path.join(LEDGER_TMP, 'stock-paper'),
  STOCK_REPORTS_DIR:      path.join(LEDGER_TMP, 'stock-reports'),
  STOCK_REPORT_DATA_DIR:  path.join(LEDGER_TMP, 'stock-report-data'),
  STOCK_REPORT_MASTER_FILE: path.join(LEDGER_TMP, 'dhan-master.csv'),
  POP_BOOK_FILE:          path.join(LEDGER_TMP, 'pop-book.json'),
  CONFIRMED_SIGNALS_FILE: path.join(LEDGER_TMP, 'confirmed-signals.json'),
  /* Belt and braces for the per-session books added 2026-09-08. Those engines
     take their path from the CALLER and default to memory-only, so a test that
     does not ask for durability cannot reach data/ at all — these names only
     matter for a suite that deliberately opts in. Listing them means such a
     suite lands in the temp directory by default rather than by remembering. */
  GAMMA_BLAST_OPEN_FILE:  path.join(LEDGER_TMP, 'gamma-blast-open.json'),
  BOUNCE_BOOK_FILE:       path.join(LEDGER_TMP, 'bounce-book.json'),
  LOW_SIGNAL_BOOK_FILE:   path.join(LEDGER_TMP, 'low-signal-book.json'),
  STOCK_AGENTS_FILE:      path.join(LEDGER_TMP, 'stock-agents.json'),
  /* The alerts inbox, not the removed Telegram send-ledger. 2026-09-14: the runner
     redirected ALERTS_LEDGER_FILE and never ALERTS_INBOX_FILE, so suites that
     wrote alerts landed in the REAL data/alerts-inbox.json — which is how rows
     titled "Order win" and "r0".."r11" reached the operator's inbox panel. */
  ALERTS_INBOX_FILE:      path.join(LEDGER_TMP, 'alerts-inbox.json'),
  FO_MONITOR_FILE:        path.join(LEDGER_TMP, 'fo-monitor.json'),
  /* The FORECAST ledger and the watch state, added 2026-09-16. fo-watch.js
     defaults ledgerFile to null, which means fo-calibration's own default path
     - the operator's real data/fo-calibration.json. A suite that constructs
     FoWatch without passing a ledger file and ticks would append live forecasts
     to it, which is the same class of defect that put rows titled "Order win"
     in the real inbox. */
  FO_CALIBRATION_FILE:    path.join(LEDGER_TMP, 'fo-calibration.json'),
  FO_WATCH_FILE:          path.join(LEDGER_TMP, 'fo-watch.json'),
  IV_CONTEXT_FILE:        path.join(LEDGER_TMP, 'iv-context.jsonl'),
  FO_ELIGIBILITY_DIR:     path.join(LEDGER_TMP, 'fo-eligibility'),
  CATALYST_CALENDAR_FILE: path.join(LEDGER_TMP, 'catalyst-calendar.json'),
  /* 2026-10-10 (PROGRESS-S1): test/margin-layer.test.js scores one fixture basket
     through MarginCalculator.record(), which rewrote the REAL
     data/margin-reconciliation.json on every run — the file on disk held exactly
     that fixture row (tag "t", at 1970-01-01). */
  MARGIN_RECONCILIATION_FILE: path.join(LEDGER_TMP, 'margin-reconciliation.json'),
  /* 2026-10-11: config-guard.js (startup check of config files vs their change logs). Its suite passes
     its own temp paths; these catch any suite that mounts the alerts engine in production mode. */
  CONFIG_GUARD_FILE:           path.join(LEDGER_TMP, 'config-guard', 'fingerprints.json'),
  CONFIG_GUARD_INCIDENTS_FILE: path.join(LEDGER_TMP, 'config-guard', 'incidents.jsonl'),
  /* 2026-10-11: control-auth.js writes every gated request to data/audit/config-audit-<day>.jsonl
     (docs/206 §9). Every suite that builds a real ControlAuth gate would otherwise append fake rows
     to the owner's evidence file. */
  CONFIG_AUDIT_DIR:            path.join(LEDGER_TMP, 'audit'),
  /* 2026-10-12 (T15): the paid-AI spend ledger. A suite that drives claude-ai.js / pine-converter.js with a
     stubbed response would otherwise append fake ₹ rows to the owner's data/api-spend/<YYYY-MM>.jsonl. */
  API_SPEND_DIR:               path.join(LEDGER_TMP, 'api-spend'),
  /* 2026-10-12 (T85): the raw tick archive (tick-archive.js, data/ticks/<day>/). test/dhan-tick-feed.test.js drives
     the process-wide feed with a local fake server; its packets must never land in the owner's tick files. */
  TICK_ARCHIVE_DIR:            path.join(LEDGER_TMP, 'ticks'),
  /* 2026-10-13 (T130): the shared paper risk gate's ledger (paper-gate.js, data/paper-gate/). A suite that takes the
     default gate must never consume the owner's real daily slots (max 6 entries/day) or write fake gated trades. */
  PAPER_GATE_DIR:              path.join(LEDGER_TMP, 'paper-gate'),
  /* 2026-10-13 (T158): the shared Dhan daily call counter (api-calls.js, data/api-calls/<day>.json). dhan-rate counts
     every quote/chain/data lane job there; suites that drive the lanes with fake fetches must never add calls to the
     owner's real count (it is the budget S3 and the tools are refused against). */
  API_CALLS_DIR:               path.join(LEDGER_TMP, 'api-calls'),
};
console.log(`ledgers redirected to ${LEDGER_TMP}`);

/* ── PASS, FAIL and UNEVALUABLE are three outcomes, never two ────────────────
 *
 * This loop used to read `r.status !== 0` and nothing else, so every suite that
 * exited 0 was counted as a pass. Four of them exit 0 after announcing, in their
 * own output, that they verified nothing — route-smoke, capture-wiring,
 * route-guard-install and greek-provenance all need a server on :3000 and skip
 * their live checks without one. route-smoke's own words: "{n} routes were NOT
 * checked. This is not a pass; it is an absence of evidence."
 *
 * The summary line then said "121/121 suites passed", which is the exact merge
 * this project refuses everywhere else. On CI, or on any machine where the
 * operator ran `npm test` with the bot stopped, the suite built specifically to
 * catch dead routes checked zero routes and was reported green.
 *
 * EXIT 3 now means UNEVALUABLE. It is counted, named and printed separately, and
 * it never appears in the passed count.
 *
 * It does NOT fail the run by default: on a developer machine with the server
 * down, an unevaluable live check is expected, and making it fatal would train
 * people to ignore it. Set REQUIRE_EVALUABLE=true — a release check, or CI once
 * it starts a server — to make an absence of evidence an error. */
const UNEVALUABLE = 3;
const REQUIRE_EVALUABLE = String(process.env.REQUIRE_EVALUABLE || 'false').toLowerCase() === 'true';

/* ── A SUITE THAT NEVER EXITS USED TO HANG THE WHOLE RUN, FOREVER ────────────
 *
 * `spawnSync` with no `timeout` waits without bound. On 2026-09-08 three
 * `npm test` runs were found alive simultaneously — started 13:25, 13:57 and
 * 16:30 — each stopped at the same suite, each holding a child that had printed
 * its results and then failed to exit. They had been accumulating on the machine
 * for hours, and the only symptom was "the suite seems slow today".
 *
 * The cause was one test leaving a piped child alive; that is fixed at its own
 * site. This is the structural half: no single suite may be able to do it again.
 *
 * 300s is deliberately generous. The slowest legitimate suite here runs in about
 * 30 seconds, and route-smoke waits on a live server; a timeout that trips on a
 * merely slow machine would train people to raise it.
 *
 * HUNG IS ITS OWN OUTCOME, not a plain failure. "It asserted something false" and
 * "it never came back" need different fixes, and reporting them the same way
 * sends the reader to the wrong place. Same reasoning as UNEVALUABLE above. */
const SUITE_TIMEOUT_MS = Number(process.env.SUITE_TIMEOUT_MS) || 300000;
const POLICY_BLOCKED = new Map([
  ['charges.test.js', '.env and .env.example are read directly'],
  ['env-example.test.js', '.env.example is read directly'],
  ['estate-boundary.test.js', 'tracked .env.example files are read directly'],
  ['greek-provenance.test.js', 'queries the live bot option-chain route and may trigger Dhan data access'],
  ['readiness.test.js', '.env.example is read directly'],
  ['secret-scan.test.js', 'the tracked-tree scan reads .env.example'],
]);

let failed = 0;
const failedNames = [];
const unevaluable = [];
const hung = [];
for (const f of files) {
  console.log(`\n── ${f} ──`);
  if (POLICY_BLOCKED.has(f)) {
    unevaluable.push(f);
    console.error(`? ${f} UNEVALUABLE — blocked by secret-file safety policy: ${POLICY_BLOCKED.get(f)}`);
    continue;
  }
  const guardNodeOption = `--require="${deleteGuard.replace(/\\/g, '/')}"`;
  const nodeOptions = [process.env.NODE_OPTIONS, guardNodeOption].filter(Boolean).join(' ');
  const r = spawnSync(process.execPath, ['--require', deleteGuard, path.join(dir, f)],
    { stdio: 'inherit', env: { ...process.env, ...LEDGER_ENV, NODE_OPTIONS: nodeOptions },
      timeout: SUITE_TIMEOUT_MS, killSignal: 'SIGKILL' });

  /* A killed child reports status null with error ETIMEDOUT — and `status === null`
     on its own is not proof of a timeout, so both are checked. */
  const timedOut = (r.error && r.error.code === 'ETIMEDOUT')
    || (r.status === null && r.signal === 'SIGKILL');

  if (timedOut) {
    hung.push(f); failed++;
    console.error(`⏱ ${f} HUNG — killed after ${SUITE_TIMEOUT_MS / 1000}s. It did not fail an `
      + 'assertion; it never exited. Look for a child process or an open handle, not a bad assert.');
  } else if (r.status === UNEVALUABLE) {
    unevaluable.push(f);
    console.error(`? ${f} UNEVALUABLE — it ran, it did not fail, and it checked nothing`);
  } else if (r.status !== 0) {
    failed++; failedNames.push(f);
    console.error(`✗ ${f} FAILED`);
  }
}
try { removeTempTree(fs, LEDGER_TMP); } catch (_) { /* a leftover temp dir is not a failure */ }

const passed = files.length - failed - unevaluable.length;
console.log(`\n${passed}/${files.length} suites passed`
  + (unevaluable.length ? ` · ${unevaluable.length} UNEVALUABLE` : '')
  + (hung.length ? ` · ${hung.length} HUNG` : '')
  + (failed - hung.length ? ` · ${failed - hung.length} FAILED` : ''));
if (hung.length) {
  console.log(`  HUNG (never exited, killed at ${SUITE_TIMEOUT_MS / 1000}s): ${hung.join(', ')}`);
  console.log('  A hung suite leaves a process behind. Check for orphans before re-running.');
}
if (unevaluable.length) {
  console.log(`  UNEVALUABLE (checked nothing, NOT counted as passing): ${unevaluable.join(', ')}`);
  console.log('  Start the server and run again, or set REQUIRE_EVALUABLE=true to make this an error.');
}
if (failedNames.length) console.log(`  FAILED: ${failedNames.join(', ')}`);
process.exit(failed || (REQUIRE_EVALUABLE && unevaluable.length) ? 1 : 0);
