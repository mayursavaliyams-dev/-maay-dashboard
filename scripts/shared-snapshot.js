#!/usr/bin/env node
'use strict';
/**
 * scripts/shared-snapshot.js — the owner's shared-files rule (2026-10-15, TEAM-PROTOCOL §2):
 * S1 commits the shared files once a day at the 21:00 push-gate job, only when no session lock is held,
 * with the message "[S1] shared files daily snapshot". Sessions never commit shared files themselves.
 *
 *   node scripts/shared-snapshot.js            → commit (or SKIP with the reason)
 *   node scripts/shared-snapshot.js --dry-run  → say what it would do, change nothing
 *
 * A lock = a file locks/*.lock (not locks/stale/) younger than StaleLockMin (scripts/schedule.psd1, 75 min; an older
 * one is the scheduler's stale lock). The calling run's own lock is named by EF5X_OWN_LOCK (set by run-session.ps1)
 * or --own <file> and is not counted. Only the six shared files are staged (`git add -- <file>`), never anything else;
 * a commit is made only when one of them changed. Exit 0 committed / nothing to commit · 2 skipped (lock held) · 1 error.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SHARED = ['TASKS.md', 'MAILBOX.md', 'APPROVALS.md', 'IDEAS.md', 'WORKLOCK.md', 'DAILY-REPORT.md'];
const MESSAGE = '[S1] shared files daily snapshot';

function staleLockMin(root = ROOT) {
  try { const m = /StaleLockMin\s*=\s*(\d+)/.exec(fs.readFileSync(path.join(root, 'scripts', 'schedule.psd1'), 'utf8')); if (m) return Number(m[1]); }
  catch (e) { /* the default below is the scheduler's own default */ }
  return 75;
}

/** held locks other than `own`: [{ name, ageMin }] */
function heldLocks({ dir, own = null, staleMin, now = Date.now() }) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.lock') || f === own) continue;
    const st = fs.statSync(path.join(dir, f));
    if (!st.isFile()) continue;
    const ageMin = (now - st.mtimeMs) / 60e3;
    if (ageMin < staleMin) out.push({ name: f, ageMin: +ageMin.toFixed(1) });
  }
  return out;
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function run({ root = ROOT, own = process.env.EF5X_OWN_LOCK || null, dryRun = false, now = Date.now(), gitFn = git } = {}) {
  const locks = heldLocks({ dir: path.join(root, 'locks'), own, staleMin: staleLockMin(root), now });
  if (locks.length) return { ok: true, action: 'SKIP', why: `session lock held: ${locks.map((l) => `${l.name} (${l.ageMin} min)`).join(', ')}` };
  const present = SHARED.filter((f) => fs.existsSync(path.join(root, f)));
  const changed = gitFn(['status', '--porcelain', '--', ...present], root).split(/\r?\n/).filter(Boolean).map((l) => l.slice(3).trim());
  if (!changed.length) return { ok: true, action: 'NOTHING', why: 'no shared file changed since the last commit' };
  if (dryRun) return { ok: true, action: 'WOULD_COMMIT', files: changed };
  gitFn(['add', '--', ...changed], root);
  /* commit ONLY these paths — whatever else is staged stays staged and out of this commit */
  gitFn(['commit', '-m', `${MESSAGE}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, '--', ...changed], root);
  const id = gitFn(['rev-parse', '--short', 'HEAD'], root).trim();
  return { ok: true, action: 'COMMITTED', commit: id, files: changed };
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--own');
  try {
    const r = run({ dryRun: a.includes('--dry-run'), own: i >= 0 ? a[i + 1] : undefined });
    console.log(`shared-snapshot: ${r.action}${r.commit ? ' ' + r.commit : ''}${r.files ? ' [' + r.files.join(', ') + ']' : ''}${r.why ? ' — ' + r.why : ''}`);
    process.exit(r.action === 'SKIP' ? 2 : 0);
  } catch (e) { console.error('shared-snapshot: ERROR ' + String(e.stderr || e.message).slice(0, 300)); process.exit(1); }
}
module.exports = { run, heldLocks, staleLockMin, SHARED, MESSAGE };
