# 246 — AUTO-START KIT: S1 / S2 / S3 run automatically (Task Scheduler + Claude Code CLI)

Status: built 2026-10-13 by S2 on the owner's order. Revised 2026-10-13 (night): fixed-job priority,
loop caps, hidden windows, status counts (sections 8-12). Revised again 2026-10-13 02:40 (S1, owner order):
new load plan + usage-limit skip/local-summary + non-interactive hardening + UTF-8 console (sections 14-17).
Revised 2026-10-13 03:30 (S1, owner order): **the FULL schedule is back and nothing is skipped for the usage
limit** (section 18 supersedes the plan and the decision table of section 14). **After this revision the owner must re-run
`scripts\setup-tasks.cmd` ONCE** (section 11) — the already-registered tasks still start the old,
visible `cmd.exe` action until then. `docs/240` was already taken (Dhan token), so this is 246.
Owner of `prompts/` and `scripts/` after creation: **S1**.

## 1. How it works

```
Windows Task Scheduler (\EF5X\ folder, your user, only while logged on)
  └─ wscript.exe "<repo>\scripts\run-hidden.vbs" <Sx> <prompt>      (window style 0 = no console; waits)
     └─ cmd.exe /d /s /c ""<repo>\scripts\run-session.cmd" <Sx> <prompt>"
       └─ powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-session.ps1 <Sx> <prompt> [timeoutMin=45]
            0. read scripts\schedule.psd1 (the ONE schedule table, shared with setup-tasks.ps1)
            1. usage limit (kit-usage.js decide)         → loops skip until the reset; TOKEN/REPORT/PLAN → local summary (section 14)
            2. lock locks\<Sx>.lock                     → loop: skip if busy
                                                          FIXED job: wait <= 20 min, then run anyway (section 8)
            2b. loop cap                                → hard stop 2 min before the next same-session fixed job (section 9)
            3. claude -p "Read prompts/<prompt> and follow it exactly.[ Hard stop at HH:MM ...]" --permission-mode dontAsk
                     [--disallowedTools "Bash(git push:*)"] --output-format text
               stdout+stderr → logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log
            4. kill the process tree after 45 min or at the cap → "timeout" / "capped for", exit 124
            5. one JSON line → logs\sessions\runs.jsonl — for EVERY outcome incl. skips (fields: section 12)
            6. remove its own lock
```

Each prompt in `prompts/` is short and explicit: which files to read, ONE TEAM-PROTOCOL §3 run loop (or a
single job such as the report), own files only, tests pass, local commit of own files, update own
PROGRESS/TASKS rows, end with a 3-line Gujarati summary — plus the §3/§5 rules restated.

Exact command for every loop (claude.cmd resolved from PATH, else `C:\Program Files\nodejs\claude.cmd`):

```
"C:\Program Files\nodejs\claude.cmd" -p "Read prompts/S1-LOOP.md and follow it exactly." --permission-mode dontAsk --disallowedTools "Bash(git push:*)" --output-format text < NUL
```

For `S1-PUSHGATE-2100.md` only, `--disallowedTools "Bash(git push:*)"` is left out.

## 2. Permissions model (three layers)

1. **`--permission-mode dontAsk`** — any tool call that is not pre-allowed is refused; the run never
   prompts (nobody is there) and never bypasses. `--dangerously-skip-permissions` / `bypassPermissions`
   are never used.
2. **Project `.claude/settings.json`** — the allow list (Read/Edit/Write/Grep/Glob, node, npm, git
   status/diff/log/add/commit, curl, schtasks …) and the deny list (.env read/edit, rm/del/rmdir,
   force-push, reset --hard, git clean, remote add/set-url, reg, cmdkey …). Deny wins over allow.
   Note: `gh` is not in the allow list, so the push gate checks repo visibility with `curl` to the
   GitHub API (an unauthenticated 404 = not public); add `Bash(gh repo view:*)` if S1 prefers gh.
3. **`--disallowedTools "Bash(git push:*)"`** on every run except the 21:00 push gate — so even
   though settings allow `git push origin:*`, an unattended loop can never push. The push gate itself
   follows TEAM-PROTOCOL §5 verbatim (private-repo check, full tests, secret scan, own commits, once a
   day after 21:00, never force).

No script prints environment variables, tokens or keys. The token check uses only
`GET /api/broker/token-status` (valid / hoursLeft) and never the refresh route or any credential file.

## 3. Schedule (IST, PC time)

These times live in ONE file, `scripts/schedule.psd1` (per row: Name, Session, Prompt, Kind Loop/Fixed,
At, Days = 'Daily' or weekday list, RepeatHours for loops) plus the knobs (45-min cap, 60-min stale lock,
20-min lock wait, 20-s poll, 45-min look-ahead, 2-min margin, 8-min wrap-up). setup-tasks.ps1 registers
from it and run-session.ps1 computes priority and caps from it, so they cannot drift apart. Change a
time there, then re-run `scripts\setup-tasks.cmd`.

| Task (\EF5X\) | Session | Prompt | When |
|---|---|---|---|
| EF5X-S1-LOOP | S1 | S1-LOOP.md | daily hourly at :03, 07:03–23:03 (17 runs) |
| EF5X-S2-LOOP | S2 | S2-LOOP.md | daily hourly at :33, 07:33–23:33 (17 runs) |
| EF5X-S3-LOOP | S3 | S3-LOOP.md | daily hourly at :18, 16:18–08:18 next morning (17 night runs, 55-min cap) |
| EF5X-S3-LOOP-WEEKEND | S3 | S3-LOOP.md | Sat–Sun hourly at :18, 09:18–15:18 (7 runs; with the night row S3 runs every hour all weekend; 55-min cap) |
| EF5X-S1-NOTE | S1 | S1-NOTE-0730.md | 07:30 daily |
| EF5X-S1-TOKEN | S1 | S1-TOKEN-0815-CHECK.md | 08:15 Mon–Fri — never skipped |
| EF5X-S2-PART | S2 | S2-PART-1650.md | 16:50 daily |
| EF5X-S3-PART | S3 | S3-PART-1650.md | 16:50 daily |
| EF5X-S1-REPORT | S1 | S1-REPORT-1700.md | 17:00 daily — never skipped |
| EF5X-S1-PUSH | S1 | S1-PUSHGATE-2100.md | 21:00 daily (only run allowed to push) |
| EF5X-S1-PLAN | S1 | S1-PLAN-2230.md | 22:30 daily — never skipped |
| EF5X-CATCHUP | S1→S2→S3 | scripts\catchup.cmd | at logon + 5 min, in sequence: a session catches up only if one of its loop slots was due in the last 60 min and has not run |

Task settings: current user, LogonType Interactive ("Run only when user is logged on"), WakeToRun off,
runs on battery and keeps running if the PC switches to battery, MultipleInstances IgnoreNew,
ExecutionTimeLimit = run cap + 20-min lock wait + 10 min (75 min; S3 loops 90 min; CATCHUP 200 min). StartWhenAvailable is
off on purpose: missed runs are not replayed in a burst — CATCHUP does one round instead
(TEAM-PROTOCOL §4 "catch up once, no burst"). No console window opens (section 10). Fixed jobs are
never skipped because of a loop (section 8), and a loop stops itself before a fixed job (section 9).

## 4. Lock, timeout, throttle

- **Lock** `locks\<Sx>.lock` (pid + start + prompt), created atomically (CreateNew). For a LOOP: this
  lock or `<Sx>-fixed.lock` present and < 60 min old → log `skip (already running)`, exit 0 (a FIXED
  job waits instead, section 8). ≥ 60 min old → moved to `locks\stale\` (never
  deleted; the project forbids rm) and the run proceeds. The script removes only its own lock (pid match).
- **Timeout** default 45 min (3rd arg). The CLI has no turn limit, so the script waits on the process
  and runs `taskkill /PID <cmd> /T /F` (whole tree: cmd → claude.cmd → node) when the cap is hit;
  log line `timeout`, exitCode 124, `timedOut:true` in runs.jsonl.
- **Usage-limit throttle (REPLACED 2026-10-13 02:40 by section 14)** — was: if the last 30 log lines carry a Claude usage/rate-limit message
  (`usage limit`, `limit reached`, `hit your … limit`, `rate_limit_error`, `limit will reset`,
  `resets at N`) AND the run failed or was very short (< 40 lines, so a loop that merely *talks* about
  Dhan rate limits does not trip it), the script writes `logs\sessions\usage-limited.flag` with the
  time. While that flag is < 24 h old, S2 and S3 run only on **even hours** (log
  `throttled to every 2 h - usage limit`); S1 keeps its hourly cadence. The 17:00 S1 report tells the
  owner in Gujarati. The flag simply ages out; to lift it early, move the file away.
- **Logs** — `logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log` per run (header, output, end line),
  `logs\sessions\run-session.log` (one line per start/skip/timeout/end), `logs\sessions\runs.jsonl`
  (runs/day). `locks/` and `logs/sessions/` are in .gitignore.

## 5. Proven by static means (2026-10-13, no claude call, nothing registered)

- PowerShell parser: 0 errors in all 5 .ps1 files; all ASCII (Windows PowerShell 5.1 safe).
- `setup-tasks.ps1 -List` builds every trigger and prints the 12 actions without registering.
- `run-session.ps1 -WhatIfCommand` (replaces claude with `cmd /c echo DRYRUN`, optional
  `-WhatIfSleepSec N`, `-WhatIfOutput "<text>"`, `EXIT1` in the text forces exit 1):
  1. normal run via run-session.cmd → exit 0, log written, runs.jsonl line, lock removed;
  2. second S2 while a 12-s S2 held the lock → `skip (already running)`, exit 0;
  3. TimeoutMin 0.1 with a 30-s sleep → killed after 6.5 s, exit 124, `timedOut:true`, no ping left;
  4. a 90-min-old S1.lock → moved to locks\stale\, run proceeded;
  5. fake "Claude usage limit reached" + exit 1 → flag written; S2 at an odd hour → throttled;
     with the flag aged 25 h → normal run. (The test flag was parked as usage-limited.flag.dryrun-test.)
  Dry-run rows carry `whatIf:true`; the report prompt ignores them.

## 6. How to check, how to stop

- Check: `scripts\status-tasks.cmd` — per task: Task Scheduler state, last run, LastTaskResult, next
  run, the last runs.jsonl run, and counts today + last 7 days (section 12); locks; usage flag; newest
  log per session with its last 3 lines.
- Stop everything: `scripts\remove-tasks.cmd` — unregisters every task in \EF5X\ (a run already going
  ends by itself within 45 min). Pause one task: Task Scheduler → \EF5X\ → right-click → Disable.
- Re-install / change times: edit `scripts\schedule.psd1`, run `scripts\setup-tasks.cmd` again
  (idempotent, every task re-registered with -Force).

## 7. Owner's one-time steps

1. Stay logged in to Windows (tasks run only while you are logged on; the PC is never woken).
2. Make sure `claude` works in a normal terminal once (subscription login done) — the scheduled runs use
   the same login. No API key is needed (`--max-budget-usd` is not used: it applies to API billing only).
3. Double-click `scripts\setup-tasks.cmd` once (after the main session's dry run).
4. Next day: run `scripts\status-tasks.cmd`, and read DAILY-REPORT.md at 17:00 (section 7 = auto-runs).
5. To stop: `scripts\remove-tasks.cmd`.
6. **After the 2026-10-13 revision: re-run `scripts\setup-tasks.cmd` once** (section 11).

## 8. Priority: fixed jobs wait, never skip

Fixed jobs = the rows with `Kind = 'Fixed'` in schedule.psd1: S1-NOTE-0730, S1-TOKEN-0815-CHECK,
S2-PART-1650, S3-PART-1650, S1-REPORT-1700, S1-PUSHGATE-2100, S1-PLAN-2230.

- If `locks\<Sx>.lock` is held, the fixed job WAITS, re-checking every 20 s, up to 20 min. Log:
  `fixed job: lock held (<holder>) - waiting up to 20 min, poll 20 s`, then `waited N s for lock`.
- A lock that turns 60 min old while waiting is moved to `locks\stale\` and taken.
- Still held after 20 min → it RUNS ANYWAY with its own lock `locks\<Sx>-fixed.lock` (if even that is
  held: `<Sx>-fixed-<pid>.lock`), so the two runs never remove each other's lock. Log:
  `lock still held after 20 min - running anyway (waited N s; lock <Sx>-fixed.lock)`.
- Fixed jobs are not throttled by the usage-limit flag (only S2/S3 loops are).
- A loop also skips while `<Sx>-fixed.lock` is held, so a loop never starts on top of a fixed job.

## 9. Caps: a loop stops before the next fixed job

At start a loop looks up the next fixed job of the SAME session in schedule.psd1 (today and tomorrow,
weekday filter applied — the 08:15 token check is Mon–Fri only). If it is due within 45 min:

- deadline = due − 2 min; the prompt gets: `Hard stop at HH:MM. At HH:MM-8 stop starting new work:
  finish the current step, run tests, commit own files, update PROGRESS, then end.`
- the hard process timeout = deadline (whole tree killed). Logs: `cap: capped for <job> at HH:MM (...)`
  at start, `hard stop: capped for <job> at HH:MM - process tree killed` if it is reached.
- less than 1 min left before the deadline → the loop is skipped (`skip: <job> due at ...`).
- otherwise: `cap: normal 45 min (next Sx fixed job: <job> at <day HH:MM>, N min away)`.

Caps that apply with today's table: S1 07:03→07:28 (note), S1 08:03→08:13 Mon–Fri (token),
S1 22:03→22:28 (plan), S2 16:33→16:48 (part), S3 16:18→16:48 (part). S1 16:03/20:03 are > 45 min
from 17:00/21:00 and keep 45 min (they end by 16:48/20:48 anyway).

## 10. Hidden windows

`scripts/run-hidden.vbs` runs `run-session.cmd <Sx> <prompt>` (or `catchup.cmd` for the CATCHUP
argument) through `WScript.Shell.Run(cmd, 0, True)`: window style 0 = no console, True = wait, and the
job's exit code is returned to Task Scheduler. Every task action is now
`wscript.exe "<repo>\scripts\run-hidden.vbs" <Sx> <prompt>`. Logs are unchanged.

## 11. Re-run setup once (owner)

The tasks registered before this revision still run the old visible `cmd.exe` action and do not know
schedule.psd1. **Double-click `scripts\setup-tasks.cmd` once.** It re-registers every \EF5X\ task with
-Force (same names, same times, new hidden action). Check with `scripts\status-tasks.cmd`. Note: on
2026-10-13 night the agent's shell saw NO task in \EF5X\ (Get-ScheduledTask and schtasks both empty),
so if status also says `NOT REGISTERED`, running setup-tasks.cmd is required anyway.

## 12. runs.jsonl fields and status counts

One line per outcome (runs AND skips): `session, prompt, queued, start, end, exitCode, timedOut,
usageLimited, fixedJob, waitedSec, skipped, skipReason (lock | throttle | fixed-due), capped,
cappedFor, deadline, ranAnyway, lock, whatIf, sim, log`. `queued` = when the task fired; `start` =
after the lock was taken (differs by `waitedSec` for a fixed job).

status-tasks.ps1 prints per task: scheduler state, last run, LastTaskResult (hex), next run; the last
runs.jsonl run (exitCode, timedOut, capped for/at, waited, RAN-ANYWAY); and for today and the last 7
days: runs, skip(lock), waited (count + total seconds), capped, timeout, ran-anyway. Dry-run rows are
excluded unless `-IncludeDryRun`; `-RunsDir logs\sessions\sim-2026-10-13` reads a test folder.

## 13. Simulated-clock test (2026-10-13, WhatIf, nothing registered, no claude call)

run-session.ps1 test switches: `-Now "yyyy-MM-dd HH:mm"` (simulated clock for priority, caps and log
times), `-WaitScale 0.01` (every wait/cap/lock age scaled: 20 min = 12 s), `-LogTag`. With `-Now`,
logs, runs.jsonl and locks go to `logs\sessions\sim-<date>\` — the real locks are never touched.
Results saved in `logs\sessions\sim-2026-10-13\` (the sim clock includes ~3 s of PowerShell start-up,
x100 = a few sim minutes of drift):

1. Tue 08:03 S1-LOOP (sleeps far past the cap) → `cap: capped for S1-TOKEN-0815-CHECK at 08:13`,
   prompt carries `Hard stop at 08:13. At 08:05 stop starting new work ...`, then
   `hard stop: capped for S1-TOKEN-0815-CHECK at 08:13 - process tree killed`, exit 124.
2. S1-TOKEN 08:15 started in parallel while the loop held S1.lock → `fixed job: lock held (...) -
   waiting up to 20 min` → `waited 428 s for lock` → ran with S1.lock, exit 0.
3. S1.lock held past 20 min (simulated stuck loop) → `lock still held after 20 min - running anyway
   (waited 1219 s; lock S1-fixed.lock)` → ran, exit 0, `ranAnyway:true`.
4. Sat 2026-10-17 08:03 S1-LOOP → `cap: normal 45 min (next S1 fixed job: S1-REPORT-1700 at Sat
   17:00, 537 min away)` — no token cap at the weekend.
5. Extra: S2 16:33 → capped for S2-PART-1650 at 16:48; a second S2 loop → `skip (already running)`;
   S3 16:49 → `skip: S3-PART-1650 due at 16:50 - no time`; wscript run-hidden.vbs → hidden run, exit 0.
6. Parser: 0 errors, 0 non-ASCII bytes in every .ps1/.psd1/.vbs/.cmd; all 11 triggers build from
   schedule.psd1 (setup-tasks itself was not run).

## 14. Load plan + usage limit (2026-10-13 02:40, owner order to S1)

Why: a "Claude usage limit reached" message. New plan in `scripts/schedule.psd1` (rows now take
`Times = @(...)`, `EveryHours`, `TimeoutMin`, `NeverSkip`, `LocalJob`):

| Day | S1 | S2 | S3 |
|---|---|---|---|
| Market day Mon–Fri | loop hourly 08:03–16:03 (9) + fixed 07:30 note, 08:15 token, 17:00 report, 21:00 push, 22:30 plan | loop 08:33, 10:33, 12:33, 14:33, 16:33 (5) + 16:50 part | loop 02:48 + 22:48 (2, 60-min cap) + 16:50 part |
| Sat–Sun | loop hourly 07:03–23:03 (17) + 07:30 / 17:00 / 21:00 / 22:30 | loop hourly 07:33–23:33 (17) + 16:50 part | loop 02:48, 06:48, 18:48, 22:48 (4) + 16:50 part |

Weekend S1/S2 rows are unchanged from the previous table (owner: "as the table already defines"); they
are heavier than a market day — reduce them in schedule.psd1 if the limit is hit at weekends. Task
Scheduler does not know NSE holidays: a weekday holiday follows the market-day rows.

**Detection** (before: a regex on the last 30 log lines + "failed or < 40 lines" → `usage-limited.flag`,
S2/S3 loops on even hours for 24 h, fixed jobs still called Claude, no reset time). Now
`scripts/kit-usage.js detect` reads the run log minus the kit header and the CLI settings warnings and
matches Claude's own wording (`Claude [AI] usage limit reached`, `You've hit your limit`,
`5-hour|weekly|session|Opus|Sonnet limit reached`, `rate_limit_error` on a failed run) when the run
failed or printed ≤ 5 lines — a Dhan "daily limit reached" or a long run that only talks about limits
does not trip it. Reset time: `|<epoch>`, `resets in N hours`, `reset(s) [at|on] [Oct 15,] 3pm|11:30am|15:00`
(PC local time; a passed clock time → tomorrow); none → **next day 00:05**. State:
`logs/sessions/usage-limit.json` {detectedAt, session, prompt, task, log, message, resetAt, resetSource}.

**Decision** (`kit-usage.js decide`, pure `decide()`), before the lock:

| State | Loop | Ordinary fixed job (07:30 note, 16:50 parts, 21:00 push) | Never-skip (08:15 TOKEN, 17:00 REPORT, 22:30 PLAN) |
|---|---|---|---|
| no limit | run | run | run |
| limit active (now < resetAt) | **skip** (`skippedReason: usage-limit`) | **skip** (would only fail again; the push waits a day) | **local summary**, no Claude call |
| limit hit < 24 h ago, already reset | run | run | run Claude with a 15-min cap + "keep this run short, output only" |

A never-skip run that itself hits the limit also writes the local summary at once.

**Local summary** (`kit-usage.js local --job`, no Claude, never reads .env; token route → only
valid / hoursLeft / expiresAtIST / connector), every text marked **"usage-limited: local summary"**,
always also in `logs/sessions/local/<date>-<JOB>.md`:
- TOKEN → one line in PROGRESS-S1.md (+ a MAILBOX line only if invalid or ≤ 2 h left).
- REPORT → a short Gujarati block appended to DAILY-REPORT.md: bot up, token, runs today / 7 days per
  session, usage-limited count, timeouts, failures, today's commits, today's S2/S3 16:50 MAILBOX parts.
- PLAN → TASKS counts per session/status in PROGRESS-S1.md + one MAILBOX line "no new rows; continue".
In a `-Now` simulation it writes only into the simulation folder.

**Run record** (runs.jsonl) per run: `session, task, prompt, mode (claude | local | skip | claude+local),
queued, start, end, exitCode, timedOut, usageLimited, resetAt, skipped, skippedReason (lock | fixed-due |
usage-limit), fixedJob, neverSkip, waitedSec, capped, cappedFor, deadline, ranAnyway, lock,
localSummary, whatIf, sim, log`. The task name comes from `-Task` (setup-tasks now passes it).

**Counts**: `node scripts/kit-usage.js stats --text` = runs/day per session today + 7 days (+ per-day
row, avg), local summaries, skips by reason, timeouts, failures, the usage-limited count, limit state.
`scripts\status-tasks.cmd` prints that block; the 17:00 report prompt (S1-REPORT-1700.md step 2-3)
copies the same numbers into section 7. Dry-run and simulated rows are excluded everywhere.

## 15. The "S3 dry run timed out (exit 124)" and "S1 hit the usage limit" — evidence

Both were the kit's own **synthetic tests** from 01:38, not real runs (no real S1 or S3 run exists):
- `logs/sessions/S3-20261013-0138.log`: header `timeoutMin=0.1 ... whatIf=True`, command
  `cmd /c "echo DRYRUN & ping -n 31 127.0.0.1 >NUL"` = test 3 of section 5 (a 30-s sleep against a
  6-s cap → killed, 124, on purpose).
- `logs/sessions/S1-20261013-0138-3.log`: command `cmd /c "echo DRYRUN Claude usage limit reached EXIT1 & exit /b 1"`
  = test 5 (fake limit message).
- `runs.jsonl` rows for both carry `"whatIf":true`. The old status-tasks "newest log per session"
  showed these files without saying they were dry runs — that is what was read as real failures.

Fixes anyway (real hang / overrun risks for an unattended `claude -p`):
1. status-tasks shows the newest **real** log; dry-run logs are skipped (or labelled
   `[DRY-RUN TEST - not a real run]` with `-IncludeDryRun`).
2. `--permission-prompts none` added: in `-p` mode the default ("host") routes a prompt to an SDK host
   that does not exist; "none" denies it at once. stdin was already `< NUL`; `dontAsk` kept; never bypass.
3. `--disallowedTools "AskUserQuestion" "CronCreate"` (+ git push except the push gate) and every
   prompt now ends with: never ask a question or wait for an answer; no background jobs, session
   timers, crons, servers or watchers; foreground pieces that finish before the hard stop.
4. Every run (not only capped loops) is told its hard stop and the wrap-up time (cap − 8 min).
5. S3: cap 45 → 60 min (only 2–4 runs a day now); S3-LOOP.md says long Dhan fetches run in resumable
   foreground chunks. StaleLockMin 60 → 75 (> the longest cap); task ExecutionTimeLimit = cap + 30 min
   (the old PT1H would have killed a 60-min S3 run that had waited for its lock).
   The CLI has no `--max-turns` in this version (2.1.295 `--help`), so the wall-clock cap stays the limit.

## 16. Console encoding

Every `scripts\*.cmd` now has `chcp 65001 >nul` right after `@echo off` (CRLF kept). The .ps1 files
dot-source `scripts/kit-lib.ps1` and call `Set-KitConsoleUtf8` ([Console]::OutputEncoding = UTF-8), and
status-tasks reads logs with `Get-Content -Encoding UTF8` (PowerShell 5.1 read them as ANSI → the
garbled Gujarati). The .ps1/.psd1/.vbs/.cmd files stay ASCII; Gujarati text lives only in kit-usage.js.

## 17. Re-run setup + checks (as of 02:40; see section 18 for the current state)

**The owner must re-run `scripts\setup-tasks.cmd` once** (times changed, 2 new weekend rows, `-Task`
argument, longer task limits). It is idempotent and now also unregisters an \EF5X\ task that is no
longer in schedule.psd1. `scripts\status-tasks.cmd` prints for every task the scheduler's `next` and
the `planned` time from schedule.psd1 and flags `DRIFT` until setup is re-run (2026-10-13 02:5x: 4
DRIFT + 2 NOT REGISTERED). `setup-tasks.ps1 -List` builds every trigger and prints the planned runs
per day (registers nothing). Files: `scripts/kit-lib.ps1` (shared planned-run math: Get-KitRuns,
Get-KitNextRun, Find-KitRow), `scripts/kit-usage.js`, `test/auto-start-kit.test.js` (118 checks:
the plan parsed from schedule.psd1 and expanded independently in JS, Get-KitRuns == JS, detection /
reset / decide / counts, static encoding + flag checks, and a WhatIf end-to-end in a temp dir).
Backups: `backups/ef5x-kit_2026-10-13/`.

## 18. Full schedule restored, usage limit = retry (2026-10-13 03:30, owner order to S1)

Owner: "we have unlimited Claude usage — keep the FULL schedule. Do NOT reduce loops. Keep the
usage-limit fallback only as a safety net (if usageLimited=True ever appears, retry next hour, never
skip fixed jobs) and show usage-limited count in the 17:00 report." This supersedes the plan and the
decision table of section 14. The detection, the local summaries, the run records and the counts of
section 14 stay.

**Plan** (`scripts/schedule.psd1`, 12 tasks = the same 12 names that were registered before 02:40):

| Day | S1 | S2 | S3 |
|---|---|---|---|
| every day | loop hourly 07:03–23:03 (17) + fixed 07:30 note, 08:15 token (Mon–Fri), 17:00 report, 21:00 push, 22:30 plan | loop hourly 07:33–23:33 (17) + 16:50 part | loop hourly 16:18–08:18 (17 night runs) + 16:50 part |
| Sat–Sun extra | — | — | loop hourly 09:18–15:18 (7) → S3 every hour all weekend |

S3 cap 55 min (an hourly loop must end before its next slot; StaleLockMin 75 stays above it). On market
days S3 starts only in 16:18–08:18; the 08:18 start may not call Dhan (window 16:00–08:00) and does
non-Dhan work. The 02:40 rows `EF5X-S1-LOOP-WEEKEND` / `EF5X-S2-LOOP-WEEKEND` are gone (the daily rows
cover the weekend); they were never registered.

**Decision** — `schedule.psd1` `UsageLimitPolicy = 'retry'` (`kit-usage.js decide --policy retry`):

| State | Loop | Ordinary fixed job | Never-skip (08:15 TOKEN, 17:00 REPORT, 22:30 PLAN) |
|---|---|---|---|
| no limit | run | run | run |
| a limit was reported and its reset time is not reached | **run** (= retry; log `retry: ... trying again now`) | **run** | **run Claude**; if this run hits the limit too, it ALSO writes its local summary |
| after the reset time | run | run | run (no short cap) |

So a usage-limited run is simply retried by the next hourly slot and no fixed job is ever skipped. The
old behaviour (skip loops until the reset time, local summary instead of Claude, 15-min short run) is
kept only behind `UsageLimitPolicy = 'skip'` for an owner switch.

**17:00 report**: section 7 still carries runs/day per session (today + 7 days) and the usage-limited
count (`node scripts/kit-usage.js stats --text`); with the retry policy "loop starts skipped (limit)"
stays 0.

**S3 exit 124**: the only 124 ever recorded is the 01:38 dry run (section 15). Hardening: run-session
now floors any cap below 1 minute at 1 minute (logged `timeoutMin 0.1 is below 1 min - raised to 1`) —
a 0.1-min cap could only kill a run before it started. Real S3 runs: 55-min cap, told the hard stop and
the wrap-up time (cap − 8 min), long Dhan fetches in resumable foreground chunks.

**Console encoding**: unchanged from section 16 — every `scripts\*.cmd` starts `@echo off` +
`chcp 65001 >nul`, the .ps1 files set UTF-8 output.

**Setup**: the triggers that are registered now (07:03 / 07:33 / 16:18 / Sat 00:18) already match this
plan except the S3 weekend row (00:18 for 23 h → 09:18 for 6 h; the night row covers the rest). Re-running
`scripts\setup-tasks.cmd` once is still advised: it adds `-Task <name>` to every action and the longer
task time limits. Without it the runs still work (run-session finds the row by session + prompt + day).

**Test**: `test/auto-start-kit.test.js` 127 checks — every day S1 17 / S2 17 loop starts with 1-h gaps,
S3 17 on market days (only 16:18–08:18) and 24 at weekends, Get-KitRuns == the JS expansion (now
counting a repetition begun the evening before), policy = retry, decide() for both policies, and a WhatIf
end-to-end: limit hit → the next loop RUNS → the 22:30 plan runs Claude, hits the limit and also writes
its local summary → an S3 dry run with a 0.1-min cap is floored at 1 min (exit 0, no 124).

## 19. T242 — "You've hit your session limit" was not detected (S1, 2026-10-14 23:1x)

**Measured.** On 10-14 six scheduled runs ended in 3-8 s with exit 1 and the single output line
`You've hit your session limit · resets 10:10pm (Asia/Kolkata)`: S1-LOOP 20:03, S1-PUSHGATE 21:00, S1-LOOP 21:03,
S1-LOOP 22:03, S2-LOOP 20:33, S2-LOOP 21:33 (logs/sessions/*-20261014-*.log). `kit-usage.js detect` returned
`limited:false` for all six, so runs.jsonl says `usageLimited:false`, `kit-usage.js stats` says
"usage limit: never detected", and the never-skip 21:00 PUSHGATE wrote no local summary. Cause: `CLAUDE_LIMIT_RE`
knew "hit your limit" and "hit your usage limit" but not "hit your **session** limit".

**Fix.** `CLAUDE_LIMIT_RE` alternative is now `hit your (?:usage |session |weekly |5-hour |opus |sonnet )?limit`
(the old `you've hit your (usage )?limit` alternative is covered by it). Re-scan of every S1/S2/S3 log of 10-13 + 10-14:
exactly those 6 runs are `limited`, reset 2026-10-14 22:10 (parsed); no other log matches (no false positive).
Tests: test/auto-start-kit.test.js +2 checks (failed first) → 134/134.

**Not changed.** runs.jsonl / usage-limit.json are not rewritten for the past (runtime logs, append-only); the six runs
stay `usageLimited:false` there, so the 10-14 stats under-count by 6 — said in DAILY-REPORT 10-14. Policy stays `retry`:
every next slot tries again (the 22:30 PLAN and 22:33 S2 runs did, after the 22:10 reset).

## 20. T258 — "organization has disabled Claude subscription access" counted as a plain failure (S1, 2026-10-19 16:0x)

**Measured.** From S3-LOOP 2026-10-15 20:18 to S3-LOOP 2026-10-17 20:18, 35 scheduled runs (S1 8, S2 7, S3 20)
ended in about 5 s with exit 1 and the single output line
`Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead, or ask
your admin to enable access`. runs.jsonl recorded them as `usageLimited:false` failures, so nothing said WHY no
session worked for two days (no S1 PROGRESS entry 10-15 17:00 → 10-19 08:06). By 10-19 08:06 runs worked again
(exit 0). The 10-19 11:36 S1 + 11:37 S2 runs hit `You've hit your session limit · resets 1pm` and were detected
correctly (T242).

**Fix (kit-usage.js only; run-session.ps1 untouched — it has another session's uncommitted edits).** `detect` returns
`{limited:false, accessBlocked:true, message}` when a FAILED run's output has that line, and appends one row
`{at, session, prompt, task, log, message}` to `<logDir>/access-blocked.jsonl`. It is not a usage limit: no reset
time, `usage-limit.json` is not written, and the runner reads only `limited`, so its decision is unchanged.
`stats` (`accessBlocked {today, week, bySession}` + a text line) and the local 17:00 report line
"Claude access બંધ (organization setting, usage limit નહીં)" show the count. Test
`test/kit-access-blocked-t258.test.js` 15/15 (failed first); auto-start-kit 134/134.

**Not changed.** The 35 past runs are not back-filled into access-blocked.jsonl (runtime logs; the list above is the
record). Who changed the organization setting, and why, is Unknown — an account matter for the owner. The fix only
names the cause; it does not suggest an API key (the owner uses the subscription, no API key).
