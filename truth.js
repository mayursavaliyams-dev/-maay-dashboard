'use strict';
/**
 * truth — one command that runs every check that can catch this system lying.
 *
 *     npm run truth
 *
 * docs/150 #100. Until now the high/low audit, the paper-ledger audit, the
 * market-open preflight and the ratchet tests were four separate commands, and
 * the one nobody ran was the one that would have caught the defect (docs/130:
 * the audit existed for weeks before anyone ran it on an expiry day).
 *
 * Each step's exit code is reported as PASS / FAIL / UNEVALUABLE. UNEVALUABLE
 * (exit 2 from a step, or a step that needs a market session or a running bot)
 * is never counted as PASS. The overall exit is 1 if any step FAILED.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = __dirname;
const STEPS = [
  { name: 'paper-ledger audit', cmd: ['bt-paper-audit.js'], note: 'withholds any total that fails plausibility' },
  { name: 'high/low archive audit', cmd: ['bt-hl-audit.js', '--archive'], note: 'tracker vs candles, every day on disk' },
  { name: 'invented-low repair (dry run)', cmd: ['bt-hl-audit.js', '--repair-invented'], note: 'lists what --write would change; writes nothing' },
  { name: 'market-open preflight', cmd: ['preflight-market-open.js'], note: 'needs the bot running; session checks need 09:15-15:30 IST' },
  { name: 'news archive integrity + retention (dry run)', cmd: ['news-retention.js'], note: 'every stored line parses; files older than 90 days listed for compression, nothing deleted' },
  { name: 'ratchets: data truth', cmd: ['test/data-truth.test.js'] },
  { name: 'ratchets: invented chain', cmd: ['test/invented-chain-ratchet.test.js'] },
  { name: 'ratchets: high/low resolver', cmd: ['test/hl-resolve.test.js'] },
  { name: 'ratchets: document numbering', cmd: ['test/doc-numbering.test.js'] },
  { name: 'ratchets: perf budget (raw writes, unvalidated reads, silent catches)', cmd: ['test/perf-budget.test.js'] },
];

const rows = [];
let fails = 0;
for (const s of STEPS) {
  const r = spawnSync(process.execPath, s.cmd.map((c) => path.join(ROOT, c)), { cwd: ROOT, encoding: 'utf8', timeout: 900000 });
  const status = r.error ? 'UNEVALUABLE' : r.status === 0 ? 'PASS' : r.status === 2 ? 'UNEVALUABLE' : 'FAIL';
  if (status === 'FAIL') fails++;
  const tail = String(r.stdout || '').trim().split('\n').filter((l) => l.trim()).slice(-2).map((l) => l.trim()).join(' · ');
  rows.push({ status, name: s.name, tail: r.error ? r.error.message : tail, note: s.note || '' });
}

console.log('\n  truth — every check that can catch this system lying\n');
for (const r of rows) {
  console.log(`  ${r.status.padEnd(12)} ${r.name}`);
  if (r.tail) console.log(`               ${r.tail.slice(0, 160)}`);
  if (r.status !== 'PASS' && r.note) console.log(`               (${r.note})`);
}
const un = rows.filter((r) => r.status === 'UNEVALUABLE').length;
console.log(`\n  ${rows.length - fails - un} PASS · ${fails} FAIL · ${un} UNEVALUABLE (not counted as pass)\n`);
process.exit(fails ? 1 : 0);
