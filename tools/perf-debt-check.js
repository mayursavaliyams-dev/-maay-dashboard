'use strict';
/**
 * tools/perf-debt-check.js — after a perf-debt batch: re-run the perf ratchet, the repo-integrity test (a fresh
 * clone must still boot: every require target is git-tracked) and any named suites. Exits non-zero on failure.
 *
 *   node tools/perf-debt-check.js [extra test names …]
 */
const { execSync } = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '..');
function run(cmd) {
  try { const out = execSync(cmd, { cwd: ROOT, encoding: 'utf8' }); return { ok: true, out }; }
  catch (e) { return { ok: false, out: String((e.stdout || '') + (e.stderr || e.message)).slice(0, 2000) }; }
}
let okAll = true;
let p = run('node test/perf-budget.test.js');
if (!p.ok) { okAll = false; console.log('PERF-BUDGET FAILED\n' + p.out); } else console.log('perf-budget OK: ' + p.out.trim().split('\n').pop());
p = run('node test/repo-integrity.test.js');
if (!p.ok) { okAll = false; console.log('REPO-INTEGRITY FAILED\n' + p.out); } else console.log('repo-integrity OK');
for (const t of process.argv.slice(2)) {
  p = run(`node test/${t}.test.js`);
  if (!p.ok) { okAll = false; console.log(t + ' FAILED\n' + p.out); } else console.log(t + ' OK');
}
process.exit(okAll ? 0 : 1);
