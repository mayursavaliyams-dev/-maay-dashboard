'use strict';
/**
 * T258 — scheduled runs blocked by "Your organization has disabled Claude subscription access for Claude Code"
 * (10-15 20:18 → 10-17 20:18: 35 runs, S1 8 / S2 7 / S3 20, each ended exit 1 in ~5 s) were recorded only as
 * plain failures (usageLimited:false). scripts/kit-usage.js now names them apart: detect → accessBlocked, a row
 * in <logDir>/access-blocked.jsonl, and a count in stats + the local 17:00 report line. It is NOT a usage
 * limit: no reset time, usage-limit.json is never written for it, and the runner's decision is unchanged.
 *
 * @test:unit @test:regression
 *
 * Temp dirs only; never calls claude, never touches logs/sessions or a team file.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const REPO = path.resolve(__dirname, '..');
const K = require(path.join(REPO, 'scripts', 'kit-usage.js'));
const now = K.parseLocal('2026-10-16T10:12:09');
const BLOCK = 'Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead, or ask your admin to enable access\n';
const HEAD = '# session=S1 task=EF5X-S1-LOOP prompt=prompts/S1-LOOP.md\n# command: claude -p "..."\n';

console.log('1. detection');
let x = K.detectUsageLimit({ text: HEAD + BLOCK, exitCode: 1, now });
eq([x.limited, x.accessBlocked], [false, true], 'the 10-16 10:12 run log (exit 1) -> accessBlocked, not a usage limit');
ok(/disabled Claude subscription access/.test(x.message || ''), 'message = the CLI line');
eq(x.resetAt, undefined, 'no reset time is invented for an access block');
x = K.detectUsageLimit({ text: HEAD + BLOCK, exitCode: 0, now });
eq(x, { limited: false }, 'the same words in a run that exited 0 (e.g. quoted in a report) -> nothing');
x = K.detectUsageLimit({ text: "You've hit your session limit · resets 1pm (Asia/Kolkata)\n", exitCode: 1, now });
eq([x.limited, x.accessBlocked], [true, undefined], 'the 10-19 11:36 session-limit wording stays a usage limit (T242 unchanged)');
x = K.detectUsageLimit({ text: 'Error: Dhan daily limit reached\n', exitCode: 1, now });
eq(x, { limited: false }, 'an ordinary failure -> nothing');

console.log('2. CLI detect writes access-blocked.jsonl, never usage-limit.json');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-t258-'));
try {
  const log = path.join(dir, 'S1-20261016-1012.log');
  fs.writeFileSync(log, HEAD + BLOCK, 'utf8');
  const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'kit-usage.js'), 'detect', '--dir', dir, '--log', log, '--exit', '1',
    '--now', '2026-10-16T10:12:09', '--session', 'S1', '--prompt', 'S1-LOOP.md', '--task', 'EF5X-S1-LOOP'], { encoding: 'utf8' });
  const out = JSON.parse(r.stdout.trim());
  eq([r.status, out.limited, out.accessBlocked], [0, false, true], 'detect answers limited:false + accessBlocked:true (the runner only reads limited)');
  ok(/^[\x00-\x7f]*$/.test(r.stdout), 'stdout stays ASCII for PowerShell 5.1');
  eq(fs.existsSync(path.join(dir, 'usage-limit.json')), false, 'usage-limit.json NOT written');
  const rows = K.readAccessBlocked(dir);
  eq(rows.map((q) => [q.at, q.session, q.prompt, q.log]), [['2026-10-16T10:12:09', 'S1', 'S1-LOOP.md', 'S1-20261016-1012.log']], 'one access-blocked row with time, session, prompt, log name');

  console.log('3. counts in stats + the local report line');
  const more = [
    { at: '2026-10-16T17:00:06', session: 'S1' }, { at: '2026-10-16T08:45:00', session: 'S2' },
    { at: '2026-10-17T11:55:37', session: 'S3' }, { at: '2026-10-01T10:00:00', session: 'S1' },
  ];
  const all = rows.concat(more);
  const st = K.computeStats([], '2026-10-17', all);
  eq([st.accessBlocked.today, st.accessBlocked.week], [1, 4], '10-17: today 1, 7 days 4 (the 10-01 row is outside the week)');
  eq(st.accessBlocked.bySession, { S1: 2, S2: 1, S3: 1 }, '7-day count per session');
  eq(K.computeStats([], '2026-10-17').accessBlocked, { today: 0, week: 0, bySession: { S1: 0, S2: 0, S3: 0 } }, 'no access file -> zeros (the file is the record; absence = none detected)');
  ok(/access blocked .*today 1 run\(s\), 7 days 4/.test(K.formatStatsText(st, null, now)), 'stats --text names the access block');
  const rep = K.buildReportSummary({ now, stats: st, state: null, token: null, health: null, parts: [], commits: 0 });
  ok(/Claude access બંધ .*આજે 1 run, 7 દિવસ 4/.test(rep), 'the local 17:00 report has the Gujarati access line');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\nkit-access-blocked-t258: ${n} checks passed`);
