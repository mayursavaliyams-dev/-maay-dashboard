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

const dir = __dirname;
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
 * remembers to check. A per-file fix would have to be repeated forever. */
const LEDGER_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-ledgers-'));
const LEDGER_ENV = {
  POP_BOOK_FILE: path.join(LEDGER_TMP, 'pop-book.json'),
};
console.log(`ledgers redirected to ${LEDGER_TMP}`);

let failed = 0;
for (const f of files) {
  console.log(`\n── ${f} ──`);
  const r = spawnSync(process.execPath, [path.join(dir, f)],
    { stdio: 'inherit', env: { ...process.env, ...LEDGER_ENV } });
  if (r.status !== 0) { failed++; console.error(`✗ ${f} FAILED`); }
}
try { fs.rmSync(LEDGER_TMP, { recursive: true, force: true }); } catch (_) { /* a leftover temp dir is not a failure */ }
console.log(`\n${files.length - failed}/${files.length} suites passed`);
process.exit(failed ? 1 : 0);
