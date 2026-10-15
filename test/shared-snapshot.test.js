'use strict';
/**
 * Owner rule 2026-10-15 (TEAM-PROTOCOL §2): S1 commits the six shared files once a day at the 21:00 push gate, only
 * when no session lock is held, message "[S1] shared files daily snapshot"; sessions never commit them.
 *
 * @test:unit
 *
 * Offline: a temp folder with its own `git init`; the real repo is never touched.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('../scripts/shared-snapshot.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-snap-'));
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't'); git('config', 'core.autocrlf', 'false');
fs.mkdirSync(path.join(root, 'scripts')); fs.writeFileSync(path.join(root, 'scripts', 'schedule.psd1'), '  StaleLockMin       = 75\n');
for (const f of [...S.SHARED, 'code.js']) fs.writeFileSync(path.join(root, f), 'v1\n');
git('add', '.'); git('commit', '-q', '-m', 'seed');
fs.mkdirSync(path.join(root, 'locks', 'stale'), { recursive: true });

console.log('rules');
ok(S.SHARED.join() === 'TASKS.md,MAILBOX.md,APPROVALS.md,IDEAS.md,WORKLOCK.md,DAILY-REPORT.md' && S.MESSAGE === '[S1] shared files daily snapshot', 'the six shared files and the exact message');
ok(S.staleLockMin(root) === 75, 'StaleLockMin read from schedule.psd1');
ok(S.run({ root }).action === 'NOTHING', 'nothing changed → no commit');

fs.writeFileSync(path.join(root, 'TASKS.md'), 'v2\n'); fs.writeFileSync(path.join(root, 'MAILBOX.md'), 'v2\n'); fs.writeFileSync(path.join(root, 'code.js'), 'v2\n');
fs.writeFileSync(path.join(root, 'locks', 'S2.lock'), 'pid=1 ');
const sk = S.run({ root, own: 'S1-fixed.lock' });
ok(sk.action === 'SKIP' && /S2\.lock/.test(sk.why), 'another session lock held → SKIP, names the lock');
ok(git('log', '--oneline').trim().split('\n').length === 1, 'SKIP commits nothing');

fs.renameSync(path.join(root, 'locks', 'S2.lock'), path.join(root, 'locks', 'S1-fixed.lock'));
ok(S.run({ root, own: 'S1-fixed.lock', dryRun: true }).action === 'WOULD_COMMIT', 'the caller\'s own lock is not counted; dry-run changes nothing');
const old = path.join(root, 'locks', 'S3.lock'); fs.writeFileSync(old, 'pid=2 ');
const t = (Date.now() - 80 * 60e3) / 1000; fs.utimesSync(old, t, t);
fs.writeFileSync(path.join(root, 'locks', 'stale', 'S2.lock'), 'x');
const r = S.run({ root, own: 'S1-fixed.lock' });
ok(r.action === 'COMMITTED', 'a lock older than StaleLockMin and locks/stale/ do not block');
ok(git('log', '-1', '--format=%s').trim() === S.MESSAGE, 'commit subject is exactly "[S1] shared files daily snapshot"');
const files = git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
ok(files.join() === 'MAILBOX.md,TASKS.md', 'only the changed shared files are in the commit');
ok(/code\.js/.test(git('status', '--porcelain')), 'a non-shared change is left untouched (not committed)');

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nshared-snapshot: ${n} passed`);
