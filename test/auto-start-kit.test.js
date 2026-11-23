'use strict';
/**
 * AUTO-START KIT (docs/246 §14) — the load plan in scripts/schedule.psd1 and the usage-limit logic in
 * scripts/kit-usage.js (used by scripts/run-session.ps1).
 *
 * @test:unit @test:regression
 *
 * 1. schedule.psd1 (parsed by PowerShell -> JSON) expanded INDEPENDENTLY in JS: the FULL plan (owner
 *    2026-10-13: unlimited usage) - S1 hourly 07:03-23:03 and S2 hourly 07:33-23:33 every day, S3 hourly
 *    16:18-08:18 every night + 09:18-15:18 on Sat/Sun; never-skip set = TOKEN/REPORT/PLAN.
 * 2. kit-lib.ps1 Get-KitRuns (what setup/status/run-session/catchup use) gives the SAME runs as (1).
 * 3. kit-usage.js pure functions: detection (and its false-positive guards), reset-time parsing, the
 *    decision (retry policy = never skip; old skip policy kept as a switch), run counts.
 * 4. Static: chcp 65001 in every .cmd, ASCII-only PowerShell, stdin from NUL + no-prompt flags.
 * 5. End-to-end (Windows): run-session.ps1 -WhatIfCommand -Now in a TEMP dir: a limit hit -> the next loop
 *    still RUNS (retry) -> the 22:30 plan runs, hits the limit again and also writes its local summary;
 *    a 0.1-min cap is floored at 1 min; team files untouched. Never calls claude, never
 *    touches Task Scheduler, logs/sessions or locks/.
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
const SCRIPTS = path.join(REPO, 'scripts');
const K = require('../scripts/kit-usage.js');
const WIN = process.platform === 'win32';
const ps = (command, timeout = 90000) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8', timeout });

/* ---------- 1. the plan ---------- */
console.log('\nschedule.psd1: the load plan');
let sched = null;
if (WIN) {
  const r = ps(`Import-PowerShellDataFile -LiteralPath '${path.join(SCRIPTS, 'schedule.psd1')}' | ConvertTo-Json -Depth 6 -Compress`);
  ok(r.status === 0 && r.stdout.trim().startsWith('{'), 'schedule.psd1 parses with Import-PowerShellDataFile');
  sched = JSON.parse(r.stdout);
}
if (sched) {
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MKT = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  const dayOk = (days, d) => days === 'Daily' || [].concat(days).includes(WD[d.getDay()]);
  const pad = (x) => String(x).padStart(2, '0');
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // independent JS expansion: runs of the trigger(s) that FIRE on calendar day `day` (a repetition may
  // run past midnight; startsOn() below picks the runs that START on a day)
  const runsFrom = (row, day) => {
    if (!dayOk(row.Days, day)) return [];
    const times = row.Times ? [].concat(row.Times) : [row.At];
    const every = row.EveryHours || 1;
    const k = row.RepeatHours ? Math.floor(row.RepeatHours / every) : 0;
    const out = [];
    for (const t of times) {
      const [h, m] = t.split(':').map(Number);
      for (let i = 0; i <= k; i++) out.push(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h + i * every, m));
    }
    return out.sort((a, b) => a - b);
  };
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const runsOn = (row, day) => [...runsFrom(row, new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1)), ...runsFrom(row, day)]
    .filter((t) => sameDay(t, day)).sort((a, b) => a - b);
  const rows = sched.Tasks;
  const bySession = (s, kind, day) => rows.filter((r) => r.Session === s && r.Kind === kind).flatMap((r) => runsOn(r, day)).sort((a, b) => a - b).map(hm);
  const week = Array.from({ length: 7 }, (_, i) => new Date(2026, 9, 12 + i)); // Mon 12 .. Sun 18 Oct 2026
  const mkt = week.filter((d) => MKT.includes(WD[d.getDay()]));
  const wkd = week.filter((d) => !MKT.includes(WD[d.getDay()]));
  eq([mkt.length, wkd.length], [5, 2], 'test week = 5 market days + Sat/Sun');

  /* owner 2026-11-24 "run all night": every loop every 30 min all day (S1 :00/:30, S2 :10/:40, S3 :20/:50);
     run-session.ps1 MARKET GUARD skips a loop 09:00-15:40 on an NSE trading day (tested in section 4b). */
  const halfHours = (m1, m2) => Array.from({ length: 24 }, (_, h) => [`${pad(h)}:${m1}`, `${pad(h)}:${m2}`]).flat();
  for (const d of week) eq(bySession('S1', 'Loop', d), halfHours('00', '30'), `${WD[d.getDay()]}: S1 loop every 30 min (48 runs)`);
  for (const d of week) eq(bySession('S2', 'Loop', d), halfHours('10', '40'), `${WD[d.getDay()]}: S2 loop every 30 min (48 runs)`);
  for (const d of week) eq(bySession('S3', 'Loop', d), halfHours('20', '50'), `${WD[d.getDay()]}: S3 loop every 30 min (48 runs)`);
  for (const name of ['EF5X-S1-LOOP', 'EF5X-S2-LOOP', 'EF5X-S3-LOOP']) {
    const r1 = runsOn(rows.find((r) => r.Name === name), mkt[0]);
    eq([...new Set(r1.slice(1).map((t, i) => (t - r1[i]) / 6e4))], [30], `${name}: gaps are exactly 30 min`);
  }
  eq(sched.UsageLimitPolicy, 'retry', 'usage-limit policy = retry (owner: nothing is skipped; the next slot tries again)');
  const never = rows.filter((r) => r.NeverSkip).map((r) => [r.Prompt, r.At, r.Kind, r.LocalJob]).sort();
  eq(never, [['S1-PLAN-2230.md', '22:30', 'Fixed', 'PLAN'], ['S1-REPORT-1700.md', '17:00', 'Fixed', 'REPORT'], ['S1-TOKEN-0815-CHECK.md', '08:15', 'Fixed', 'TOKEN']], 'never-skip set = TOKEN 08:15, REPORT 17:00, PLAN 22:30 (fixed, with a local job)');
  eq(rows.filter((r) => r.Kind === 'Fixed').map((r) => `${r.Prompt.replace('.md', '')}@${r.At}`).sort(),
    ['S1-NOTE-0730@07:30', 'S1-PLAN-2230@22:30', 'S1-PUSHGATE-2100@21:00', 'S1-REPORT-1700@17:00', 'S1-TOKEN-0815-CHECK@08:15', 'S2-PART-1650@16:50', 'S3-PART-1650@16:50'], 'fixed jobs unchanged: 07:30 note, 08:15 token, 16:50 parts, 17:00 report, 21:00 push, 22:30 plan');
  eq(rows.find((r) => r.Name === 'EF5X-S1-TOKEN').Days, MKT, 'token check Mon-Fri only');
  eq(new Set(rows.map((r) => r.Name)).size, rows.length, 'task names unique');
  ok(rows.every((r) => fs.existsSync(path.join(REPO, 'prompts', r.Prompt)) && r.Prompt.startsWith(r.Session + '-')), 'every row: prompt file exists and belongs to its session');
  ok(rows.every((r) => (r.Times ? [].concat(r.Times) : [r.At]).every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))), 'every time is HH:mm');
  const maxTimeout = Math.max(...rows.map((r) => r.TimeoutMin || sched.DefaultTimeoutMin));
  ok(sched.StaleLockMin > maxTimeout, `a running lock is never called stale (StaleLockMin ${sched.StaleLockMin} > longest cap ${maxTimeout})`);

  /* ---------- 2. kit-lib.ps1 gives the same runs ---------- */
  console.log('\nkit-lib.ps1 Get-KitRuns == the JS expansion');
  const r = ps(`. '${path.join(SCRIPTS, 'kit-lib.ps1')}'; $s = Import-KitSchedule '${SCRIPTS}'; $o = @{}; foreach ($t in $s.Tasks) { $o[$t.Name] = @(Get-KitRuns $t ([datetime]'2026-10-12') ([datetime]'2026-10-19') | ForEach-Object { $_.ToString('yyyy-MM-ddTHH:mm') }) }; $o | ConvertTo-Json -Depth 4 -Compress`);
  ok(r.status === 0, 'Get-KitRuns ran');
  const psRuns = JSON.parse(r.stdout);
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${hm(d)}`;
  // Get-KitRuns(from, to) = runs that START in [from, to) - including a repetition begun the day before
  for (const row of rows) eq([].concat(psRuns[row.Name] || []), week.flatMap((d) => runsOn(row, d)).map(iso), `${row.Name}: same ${[].concat(psRuns[row.Name] || []).length} runs in the test week`);
} else {
  console.log('  (not Windows: PowerShell parts skipped)');
}

/* ---------- 3. kit-usage.js ---------- */
console.log('\nkit-usage.js: detection');
const at = (h, m = 0, d = 14) => new Date(2026, 9, d, h, m, 0);
const NOW = at(9, 3);
const hdr = '# session=S1 task=EF5X-S1-LOOP prompt=prompts/S1-LOOP.md\n# prompt-text: Read prompts/S1-LOOP.md ... usage limit reached\n# command: claude -p\n';
const det = (body, exit) => K.detectUsageLimit({ text: hdr + body, exitCode: exit, now: NOW });
{
  let x = det('Claude usage limit reached. Your limit will reset at 3pm (Asia/Calcutta).\n', 1);
  eq([x.limited, x.resetAt, x.resetSource], [true, '2026-10-14T15:00:00', 'parsed'], '"limit will reset at 3pm" -> limited, reset today 15:00');
  x = det("You've hit your limit · resets 4pm (Asia/Calcutta)\n", 1);
  eq([x.limited, x.resetAt], [true, '2026-10-14T16:00:00'], '"You\'ve hit your limit · resets 4pm" -> 16:00');
  // T242: the 10-14 20:03-22:03 runs (S1 x4, S2 x2) all ended with this line and were recorded usageLimited:false
  x = det("You've hit your session limit · resets 10:10pm (Asia/Kolkata)\n", 1);
  eq([x.limited, x.resetAt, x.resetSource], [true, '2026-10-14T22:10:00', 'parsed'], '"You\'ve hit your session limit · resets 10:10pm" (10-14 wording) -> limited, 22:10');
  x = det("You've hit your weekly limit · resets Oct 15, 3pm\n", 1);
  eq([x.limited, x.resetAt], [true, '2026-10-15T15:00:00'], '"You\'ve hit your weekly limit" -> limited, that date');
  x = det('5-hour limit reached ∙ resets 3am\n', 1);
  eq([x.limited, x.resetAt], [true, '2026-10-15T03:00:00'], '"5-hour limit reached ∙ resets 3am" (already past today) -> tomorrow 03:00');
  x = det('Opus weekly limit reached ∙ resets Oct 15, 3pm\n', 1);
  eq([x.limited, x.resetAt], [true, '2026-10-15T15:00:00'], '"weekly limit ... resets Oct 15, 3pm" -> that date');
  x = det(`Claude AI usage limit reached|${Math.floor(at(11, 30).getTime() / 1000)}\n`, 1);
  eq([x.limited, x.resetAt, x.resetSource], [true, '2026-10-14T11:30:00', 'epoch'], 'old "usage limit reached|<epoch>" form -> epoch');
  x = det('Claude usage limit reached.\n', 1);
  eq([x.limited, x.resetAt, x.resetSource], [true, '2026-10-15T00:05:00', 'default-next-day-00:05'], 'no reset time in the message -> next day 00:05');
  x = det('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}\n', 1);
  eq(x.limited, true, 'rate_limit_error on a failed run -> limited');
  x = det('DRYRUN Claude usage limit reached EXIT1\n', 1);
  eq(x.limited, true, 'the kit dry-run text is still detected');
  x = det('Claude usage limit reached\n', 0);
  eq(x.limited, true, 'a one-line limit message is detected even with exit 0');
  const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n');
  eq(det(`${long}\nS3: Dhan daily limit reached (15,000), stopped fetching.\n`, 0).limited, false, 'a normal run that hit the DHAN daily limit is NOT a Claude limit');
  eq(det(`${long}\nNote: the usage limit reached message is now parsed by the kit.\n`, 0).limited, false, 'a normal long run that only TALKS about the usage limit (exit 0) is not limited');
  eq(det('the header alone mentions it\n', 1).limited, false, 'header lines (#) are never scanned');
  eq(det('Permission deny rule (.claude\\settings.json): Write(./.env) ...\nusage fine\n', 1).limited, false, 'CLI settings warnings are not output');
  eq(det('', 124).limited, false, 'a killed run with no output is a timeout, not a usage limit');
}
console.log('\nkit-usage.js: reset-time parsing');
{
  const p = (t) => { const r = K.parseResetAt(t, NOW); return r && K.fmtLocal(r.at); };
  eq(p('resets 11:30am'), '2026-10-14T11:30:00', '11:30am');
  eq(p('reset at 15:00'), '2026-10-14T15:00:00', '24-hour 15:00');
  eq(p('resets 12am'), '2026-10-15T00:00:00', '12am = midnight (next)');
  eq(p('resets 12pm'), '2026-10-14T12:00:00', '12pm = noon');
  eq(p('limit resets in 2 hours'), '2026-10-14T11:03:00', '"in 2 hours" -> now + 2 h');
  eq(p('resets 3'), null, 'a bare number is ambiguous -> not parsed');
  eq(p('resets 13pm'), null, 'impossible clock -> not parsed');
  eq(K.fmtLocal(K.defaultResetAt(at(23, 59))), '2026-10-15T00:05:00', 'default reset = next day 00:05');
}
console.log('\nkit-usage.js: decide (retry = default; skip / local / short run = old policy)');
{
  const st = { detectedAt: '2026-10-14T09:03:00', resetAt: '2026-10-14T15:00:00' };
  eq(K.decide({ now: at(10), state: null, neverSkip: false }).action, 'run', 'no state -> run');
  eq(K.decide({ now: at(10), state: { resetAt: 'garbage' }, neverSkip: false }).action, 'run', 'unreadable state -> run (fail-open: never block forever)');
  const rl = K.decide({ now: at(10), state: st, neverSkip: false });
  eq([rl.action, rl.retry, rl.policy, rl.until], ['run', true, 'retry', '2026-10-14T15:00:00'], 'retry (default): limit active -> loop still RUNS (tries again)');
  const rf = K.decide({ now: at(10), state: st, neverSkip: true });
  eq([rf.action, rf.shortRun], ['run', false], 'retry: limit active -> TOKEN/REPORT/PLAN run Claude, full length');
  eq(K.decide({ now: at(17), state: st, neverSkip: true }).shortRun, false, 'retry: no short run after a limit');
  eq([K.decide({ now: at(15), state: st, neverSkip: false }).retry], [false], 'retry: after the reset time it is a normal run');
  const P = { policy: 'skip' };
  const sk = K.decide({ now: at(10), state: st, neverSkip: false, ...P });
  eq([sk.action, sk.reason, sk.until], ['skip', 'usage-limit', '2026-10-14T15:00:00'], 'skip policy: limit active: loop / ordinary fixed job -> skip until reset');
  const lo = K.decide({ now: at(10), state: st, neverSkip: true, ...P });
  eq([lo.action, lo.until], ['local', '2026-10-14T15:00:00'], 'skip policy: limit active: TOKEN/REPORT/PLAN -> local summary (never skipped)');
  eq(K.decide({ now: at(15), state: st, neverSkip: false, ...P }).action, 'run', 'skip policy: at the reset time loops run again');
  eq([K.decide({ now: at(17), state: st, neverSkip: true, ...P }).action, K.decide({ now: at(17), state: st, neverSkip: true, ...P }).shortRun], ['run', true], 'skip policy: reset, same day: never-skip job runs Claude, SHORT');
  eq(K.decide({ now: at(17), state: st, neverSkip: false, ...P }).shortRun, false, 'skip policy: loops are not shortened');
  eq(K.decide({ now: at(10, 0, 15), state: st, neverSkip: true, ...P }).shortRun, false, 'skip policy: > 24 h after the hit: normal run');
}
console.log('\nkit-usage.js: run counts (status-tasks + 17:00 report)');
{
  const row = (o) => Object.assign({ session: 'S1', start: '2026-10-14T09:03:00', exitCode: 0, skipped: false, whatIf: false, sim: false, mode: 'claude' }, o);
  const rows = [
    row({}), row({ start: '2026-10-14T10:03:00', usageLimited: true, exitCode: 1 }),
    row({ start: null, queued: '2026-10-14T11:03:00', skipped: true, skippedReason: 'usage-limit', mode: 'skip' }),
    row({ start: '2026-10-14T11:00:00', mode: 'local', usageLimited: true }),
    row({ session: 'S2', start: null, queued: '2026-10-14T10:33:00', skipped: true, skipReason: 'lock' }),   // legacy field name
    row({ session: 'S3', start: '2026-10-13T22:48:00', timedOut: true, exitCode: 124 }),
    row({ session: 'S3', start: '2026-10-01T22:48:00' }),                    // outside the 7 days
    row({ whatIf: true }), row({ sim: true }),                                  // never counted
  ];
  const s = K.computeStats(rows, '2026-10-14');
  eq([s.sessions.S1.today.runs, s.sessions.S1.today.local, s.sessions.S1.today.skippedUsageLimit, s.sessions.S1.today.usageLimited, s.sessions.S1.today.failed], [2, 1, 1, 2, 1], 'S1 today: 2 runs, 1 local, 1 skipped (limit), 2 usage-limited, 1 failed');
  eq(s.sessions.S2.today.skippedLock, 1, 'legacy skipReason still counted');
  eq([s.sessions.S3.today.runs, s.sessions.S3.week.runs, s.sessions.S3.week.timedOut, s.sessions.S3.perDay['2026-10-13']], [0, 1, 1, 1], 'S3: yesterday counts in 7 days, not today; 01-Oct excluded');
  eq([s.total.today.usageLimited, s.total.today.skippedUsageLimit, s.excludedDryRun], [2, 1, 2], 'usage-limited count today; dry-run + simulated rows excluded');
  const txt = K.formatStatsText(s, { detectedAt: '2026-10-14T09:03:00', resetAt: '2026-10-14T15:00:00', resetSource: 'parsed', session: 'S1' }, at(12));
  ok(/usage limit: ACTIVE/.test(txt) && /S1 7 days:/.test(txt) && /usage-limited: today 2/.test(txt), 'text block: per-session today / 7 days, usage-limited count, ACTIVE state');
}
console.log('\nkit-usage.js: local summaries (no Claude, no secrets)');
{
  const tf = K.tokenFields({ connector: 'dhan', valid: true, hoursLeft: 5, expiresAtIST: 'x', fingerprint: 'abc', tokenEnv: 'SECRET', accessToken: 'zzz' });
  eq(Object.keys(tf).sort(), ['connector', 'expiresAtIST', 'hoursLeft', 'valid'], 'token summary keeps only connector / valid / hoursLeft / expiresAtIST');
  const t = K.buildTokenSummary({ now: at(8, 15), token: { valid: true, hoursLeft: 1.5, expiresAtIST: 'e', connector: 'dhan' }, health: { ok: true }, state: { resetAt: '2026-10-14T15:00:00' } });
  ok(t.line.includes(K.MARK) && t.attention === true, 'token line carries "usage-limited: local summary" and flags <= 2 h left');
  const st = K.computeStats([], '2026-10-14');
  const rep = K.buildReportSummary({ now: at(17), stats: st, state: { resetAt: '2026-10-15T00:05:00' }, token: null, health: { ok: false }, parts: [], commits: 3 });
  ok(rep.includes(K.MARK) && rep.includes('S2/S3 નો ભાગ મળ્યો નથી') && rep.includes('Usage limit'), 'report summary: marked, Gujarati, runs + usage-limit numbers, missing parts said');
  /* owner 2026-10-13: the 17:00 report always carries the Dhan budget line (byGroup of /api/api-calls/today) */
  const bl = K.budgetLine({ total: 51163, limit: 90000, byGroup: { bot: { used: 51163, share: 50000, over: true }, tools: { used: 120, share: 20000 }, s3: { used: 0, share: 20000 } } });
  ok(/^- Bot calls today \(Dhan\): 51,163 \/ 50,000 ⚠/.test(bl) && /S1 tools 120 \/ 20,000/.test(bl) && /S3 0 \/ 20,000/.test(bl) && /90,000/.test(bl), 'budget line: bot / tools / S3 against their shares, ⚠ when over');
  ok(/— \(counter not readable\)/.test(K.budgetLine(null)) && K.buildReportSummary({ now: at(17), stats: K.computeStats([], '2026-10-14'), state: null, token: null, health: { ok: false }, parts: [], commits: 0 }).includes('Bot calls today'), 'no counter → "—", never 0; the local 17:00 summary carries the line');
  ok(/Bot calls today \(Dhan\)/.test(fs.readFileSync(path.join(REPO, 'prompts', 'S1-REPORT-1700.md'), 'utf8')), 'the 17:00 report prompt asks for the budget line');
  const pl = K.buildPlanSummary({ now: at(22, 30), state: null, taskCounts: K.countTasks('| T1 | S1 | x | — | TODO | P1 |\n| T2 | S2 | y | — | DONE | P2 |\n| T3 | S1 | z | — | TODO | P2 |') });
  ok(pl.includes(K.MARK) && /S1: TODO 2/.test(pl), 'plan summary: marked, TASKS counted per session');
  eq(K.mailboxParts('2026-10-14 16:51 | S2 → S1 | daily report part | x\n2026-10-13 16:51 | S3 → S1 | daily report part | old\n', '2026-10-14').length, 1, "only today's 16:50 parts are quoted");
}

/* ---------- 4. static ---------- */
console.log('\nstatic: console encoding, ASCII, non-interactive flags');
{
  const cmds = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.cmd'));
  ok(cmds.length >= 5, `${cmds.length} .cmd wrappers`);
  for (const f of cmds) {
    const L = fs.readFileSync(path.join(SCRIPTS, f), 'utf8').split(/\r\n/);
    eq([L[0], L[1]], ['@echo off', 'chcp 65001 >nul'], `${f}: chcp 65001 right after @echo off (CRLF)`);
  }
  const kitFiles = fs.readdirSync(SCRIPTS).filter((f) => /\.(ps1|psd1|vbs|cmd)$/.test(f));
  for (const f of kitFiles) ok(!/[^\x00-\x7f]/.test(fs.readFileSync(path.join(SCRIPTS, f), 'latin1')), `${f}: ASCII only (Windows PowerShell 5.1 reads it as ANSI)`);
  for (const f of ['run-session.ps1', 'status-tasks.ps1', 'setup-tasks.ps1', 'catchup.ps1']) ok(/Set-KitConsoleUtf8/.test(fs.readFileSync(path.join(SCRIPTS, f), 'utf8')), `${f}: UTF-8 console output`);
  const rs = fs.readFileSync(path.join(SCRIPTS, 'run-session.ps1'), 'utf8');
  ok(rs.includes('< NUL') && rs.includes("'--permission-prompts', 'none'") && rs.includes("'--permission-mode', 'acceptEdits'"), 'run-session: stdin from NUL, acceptEdits (owner 2026-11-24), --permission-prompts none');
  for (const d of ['Read(**/.env)', 'Read(**/dhan-token.json)', 'Bash(rm -rf:*)', 'PowerShell(Remove-Item:*)', 'WebFetch(domain:auth.dhan.co)', 'Bash(git push:*)'])
    ok(rs.includes(`"${d}"`), `run-session HARD DENY: ${d}`);
  ok(/if \(-not \$isPushGate\) \{ \$deny = @\('"Bash\(git push:\*\)"'/.test(rs), 'git push is denied for every run except the 21:00 push gate');
  ok(/market guard 09:00-15:40/.test(rs) && /if \(-not \$isFixed -and -not \$isSim\)/.test(rs) && /Exit-Skip 'market-guard'/.test(rs), 'run-session: MARKET GUARD skips loops 09:00-15:40 on NSE trading days (fixed jobs not guarded)');
  const proj = JSON.parse(fs.readFileSync(path.join(REPO, '.claude', 'settings.json'), 'utf8'));
  ok(proj.permissions.defaultMode === 'acceptEdits' && ['Read(**/.env)', 'Read(**/dhan-token.json)', 'Bash(rm -rf:*)', 'Edit(**/execution-engine.js)', 'Bash(*/v2/orders*)'].every((d) => proj.permissions.deny.includes(d)),
    '.claude/settings.json: acceptEdits + HARD DENY (.env, token store, recursive delete, order code, order endpoint)');
  ok(rs.includes('AskUserQuestion') && rs.includes('CronCreate') && /never ask a question/.test(rs), 'run-session: no questions, no session timers (tool deny + prompt rule)');
  ok(!/dangerously|bypassPermissions/.test(rs.replace(/^\s*#.*$/gm, '')), 'run-session never bypasses permissions');
  ok(/Hard stop at \{0\}/.test(rs) && !/if \(\$left -lt \$capMin\) \{[^}]*\$stopNote/.test(rs), 'every run is told its hard stop (not only capped loops)');
  const rp = fs.readFileSync(path.join(REPO, 'prompts', 'S1-REPORT-1700.md'), 'utf8');
  ok(rp.includes('kit-usage.js stats') && /last 7 days/.test(rp) && /usage-limited count/.test(rp), '17:00 report prompt: runs/day per session today + 7 days + usage-limited count');
}

/* ---------- 5. end to end (simulated clock, temp dir, WhatIf) ---------- */
if (WIN) {
  console.log('\nrun-session.ps1 end to end (WhatIf, -Now, temp dir)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ef5x-kit-'));
  const run = (args) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(SCRIPTS, 'run-session.ps1'), ...args, '-WhatIfCommand', '-WaitScale', '0.01', '-LogTag', dir], { encoding: 'utf8', timeout: 120000 });
  const rows = () => fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  let r = run(['S1', 'S1-LOOP.md', '-Task', 'EF5X-S1-LOOP', '-Now', '2026-10-14 09:03', '-WhatIfOutput', 'Claude usage limit reached EXIT1']);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'usage-limit.json'), 'utf8'));
  eq([r.status, rows()[0].usageLimited, rows()[0].task, st.resetAt], [1, true, 'EF5X-S1-LOOP', '2026-10-15T00:05:00'], 'limit hit: exit 1, usageLimited, task recorded, reset = next day 00:05');
  ok(/Hard stop at \d\d:\d\d/.test(fs.readFileSync(path.join(dir, rows()[0].log), 'utf8')), 'the run log shows the prompt with its hard stop');
  r = run(['S2', 'S2-LOOP.md', '-Now', '2026-10-14 10:33']);
  eq([r.status, rows()[1].skipped, rows()[1].exitCode, rows()[1].task], [0, false, 0, 'EF5X-S2-LOOP'], 'next loop: NOT skipped - it tries again (retry policy), exit 0');
  ok(/retry: Claude usage limit was reported until 2026-10-15T00:05:00/.test(fs.readFileSync(path.join(dir, 'run-session.log'), 'utf8')), 'the retry is logged with the reported reset time');
  r = run(['S1', 'S1-PLAN-2230.md', '-Now', '2026-10-14 22:30', '-WhatIfOutput', 'Claude usage limit reached EXIT1']);
  const p = rows()[2];
  eq([p.mode, p.usageLimited, p.skipped], ['claude+local', true, false], '22:30 plan: ran Claude, hit the limit again -> ALSO wrote its local summary');
  const loc = fs.readFileSync(path.join(dir, 'local', '2026-10-14-PLAN.md'), 'utf8');
  ok(loc.includes(K.MARK), 'local plan file is marked "usage-limited: local summary"');
  ok(/local summary .* team files: none/.test(fs.readFileSync(path.join(dir, 'run-session.log'), 'utf8')), 'simulation wrote NO team file (MAILBOX / PROGRESS-S1 / DAILY-REPORT untouched)');
  /* 2026-10-13 16:50: S2-PART + S3-PART started the same second; the shared run-session.log was locked by one and the
     other's AppendAllText threw → S2 exit 1 before claude ran. Reproduce: hold the log EXCLUSIVELY for 1.5 s while a run starts. */
  {
    const logFile = path.join(dir, 'run-session.log');
    const marker = path.join(dir, 'locked.flag');
    require('child_process').spawn('powershell', ['-NoProfile', '-Command', `$f = [System.IO.File]::Open('${logFile}', 'Open', 'ReadWrite', 'None'); New-Item -ItemType File -Path '${marker}' | Out-Null; Start-Sleep -Milliseconds 1500; $f.Close()`]);
    const t0 = Date.now();
    while (!fs.existsSync(marker) && Date.now() - t0 < 15000) require('child_process').spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 100']);
    const out = fs.existsSync(marker) ? 'LOCKED' : '';
    ok(/LOCKED/.test(out), 'test setup: run-session.log held exclusively by another process');
    const rp = run(['S2', 'S2-PART-1650.md', '-Now', '2026-10-14 16:50']);
    const last = rows()[rows().length - 1];
    eq([rp.status, last.prompt, last.exitCode], [0, 'S2-PART-1650.md', 0], 'a run that starts while the shared log is locked still runs (exit 0) — the 16:50 S2-PART failure cannot repeat');
  }
  r = run(['S3', 'S3-LOOP.md', '0.1', '-Now', '2026-10-14 23:18']);
  const s3 = rows()[rows().length - 1];
  eq([r.status, s3.timedOut, s3.exitCode], [0, false, 0], 'S3 dry run with a 0.1-min cap: floored at 1 min -> no false exit 124');
  ok(/timeoutMin 0.1 is below 1 min - raised to 1/.test(fs.readFileSync(path.join(dir, 'run-session.log'), 'utf8')), 'the floor is logged');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\nauto-start-kit: ${n} checks passed`);
