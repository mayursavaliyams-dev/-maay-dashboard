#!/usr/bin/env node
'use strict';
/**
 * scripts/overnight-report.js — the 08:40 morning file reports/overnight-<date>.md (owner 2026-11-24 "run all night").
 * LOCAL, no Claude call, no broker call. Reads only what the night left on disk:
 *   logs/sessions/runs.jsonl (EF5X loop / fixed runs: ran, skipped + reason, failed, timed out, usage-limited)
 *   git log since the previous evening 15:40 (commits made overnight)
 *   MAILBOX.md lines dated today, data/logs/watchdog.log + boot-reasons (restarts overnight)
 * Window: previous day 15:40 IST → now. Missing inputs are written as "ડેટા મળ્યો નથી", never guessed.
 *   node scripts/overnight-report.js [--date YYYY-MM-DD]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const IST = 330 * 60e3;
const now = Date.now();
const day = arg('--date') || new Date(now + IST).toISOString().slice(0, 10);
const prev = new Date(Date.parse(day + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);
const from = Date.parse(`${prev}T15:40:00+05:30`), to = arg('--date') ? Date.parse(`${day}T08:40:00+05:30`) : now;
const NO = 'ડેટા મળ્યો નથી';
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch (_) { return null; } };
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);

const L = [`# Overnight report — ${day}`, '', `Window: ${prev} 15:40 → ${day} ${hm(to)} IST · local summary (no AI, no broker call) · INFO_ONLY`, ''];

/* 1. EF5X runs */
const runs = (readLines(path.join(ROOT, 'logs', 'sessions', 'runs.jsonl')) || []).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
  .filter((r) => r && Date.parse(r.start || r.queued || r.end || 0) >= from && Date.parse(r.start || r.queued || r.end || 0) <= to);
L.push('## 1. Session runs (EF5X)', '| Session | Ran | OK | Failed | Timed out | Usage-limited | Skipped (reason) |', '|---|---|---|---|---|---|---|');
if (!runs.length) L.push(`| — | ${NO} | | | | | |`);
for (const s of ['S1', 'S2', 'S3']) {
  const xs = runs.filter((r) => r.session === s);
  if (!xs.length) continue;
  const ran = xs.filter((r) => !r.skipped);
  const skip = {};
  for (const r of xs.filter((y) => y.skipped)) skip[r.skippedReason || '?'] = (skip[r.skippedReason || '?'] || 0) + 1;
  L.push(`| ${s} | ${ran.length} | ${ran.filter((r) => r.exitCode === 0 && !r.timedOut).length} | ${ran.filter((r) => r.exitCode && r.exitCode !== 0).length} | ${ran.filter((r) => r.timedOut).length} | ${xs.filter((r) => r.usageLimited).length} | ${Object.entries(skip).map(([k, v]) => `${k} ${v}`).join(', ') || '—'} |`);
}
L.push('');

/* 2. commits */
let commits = null;
try { commits = execFileSync('git', ['log', `--since=${new Date(from).toISOString()}`, '--format=%h %ad %s', '--date=format:%H:%M'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean); } catch (_) { commits = null; }
L.push('## 2. Commits overnight', ...(commits === null ? [NO] : commits.length ? commits.map((c) => `- ${c}`) : ['- none']), '');

/* 3. bot restarts */
const boots = (readLines(path.join(ROOT, 'data', 'logs', 'boot-reasons.jsonl')) || []).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
  .filter((b) => b && Date.parse(b.at) >= from && Date.parse(b.at) <= to);
L.push('## 3. Bot restarts', ...(boots.length ? boots.map((b) => `- ${hm(Date.parse(b.at))} pid ${b.pid} — ${(b.launcherBanner && b.launcherBanner.reason) || b.startedBy || 'reason unknown'}`) : ['- none']), '');
const wd = (readLines(path.join(ROOT, 'data', 'logs', 'watchdog.log')) || []).filter((l) => { const t = Date.parse(l.slice(0, 19).replace(' ', 'T') + '+05:30'); return t >= from && t <= to; });
L.push('## 4. Watchdog', ...(wd.length ? wd.slice(-10).map((l) => `- ${l}`) : ['- no action (bot answered every check)']), '');

/* 5. MAILBOX today */
const mb = (readLines(path.join(ROOT, 'MAILBOX.md')) || []).filter((l) => l.startsWith(day) || l.startsWith(prev + ' 1') || l.startsWith(prev + ' 2'));
L.push('## 5. MAILBOX headlines', ...(mb.length ? mb.slice(-15).map((l) => `- ${l.slice(0, 160)}`) : ['- none']), '');

L.push('## આગળનું પગલું', '- 09:00 પહેલાં: bot health, Dhan token, EARLY 9:15 / ONE-SIDE levels તૈયાર છે તે જુઓ (/api/early915/status, /api/continuous/status).');
const out = path.join(ROOT, 'reports', `overnight-${day}.md`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, L.join('\n') + '\n');
console.log(JSON.stringify({ ok: true, file: path.relative(ROOT, out).replace(/\\/g, '/'), runs: runs.length, commits: commits ? commits.length : null, restarts: boots.length }));
