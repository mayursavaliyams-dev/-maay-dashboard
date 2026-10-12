# 246 — AUTO-START KIT: S1 / S2 / S3 run automatically (Task Scheduler + Claude Code CLI)

Status: built 2026-10-13 by S2 on the owner's order; **not registered yet** (the main session reviews,
dry-runs and registers). `docs/240` was already taken (Dhan token), so this is 246.
Owner of `prompts/` and `scripts/` after creation: **S1**.

## 1. How it works

```
Windows Task Scheduler (\EF5X\ folder, your user, only while logged on)
  └─ cmd.exe /d /s /c ""<repo>\scripts\run-session.cmd" <Sx> <prompt>"
       └─ powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-session.ps1 <Sx> <prompt> [timeoutMin=45]
            1. usage-limit throttle (S2/S3 only)       → skip on odd hours
            2. lock locks\<Sx>.lock                     → skip if a run is already going
            3. claude -p "Read prompts/<prompt> and follow it exactly." --permission-mode dontAsk
                     [--disallowedTools "Bash(git push:*)"] --output-format text
               stdout+stderr → logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log
            4. kill the process tree after 45 min      → "timeout", exit 124
            5. one JSON line → logs\sessions\runs.jsonl {session, prompt, start, end, exitCode, timedOut, usageLimited, whatIf, log}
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

| Task (\EF5X\) | Session | Prompt | When |
|---|---|---|---|
| EF5X-S1-LOOP | S1 | S1-LOOP.md | hourly at :03, 07:03–23:03, daily |
| EF5X-S2-LOOP | S2 | S2-LOOP.md | hourly at :33, 07:33–23:33, daily |
| EF5X-S3-LOOP | S3 | S3-LOOP.md | hourly at :18, 16:18 → 08:18 next morning, daily |
| EF5X-S3-LOOP-WEEKEND | S3 | S3-LOOP.md | hourly at :18, 00:18–23:18 Sat + Sun (the lock prevents doubles with the night task) |
| EF5X-S1-NOTE | S1 | S1-NOTE-0730.md | 07:30 daily |
| EF5X-S1-TOKEN | S1 | S1-TOKEN-0815-CHECK.md | 08:15 Mon–Fri |
| EF5X-S2-PART | S2 | S2-PART-1650.md | 16:50 daily |
| EF5X-S3-PART | S3 | S3-PART-1650.md | 16:50 daily |
| EF5X-S1-REPORT | S1 | S1-REPORT-1700.md | 17:00 daily |
| EF5X-S1-PUSH | S1 | S1-PUSHGATE-2100.md | 21:00 daily (only run allowed to push) |
| EF5X-S1-PLAN | S1 | S1-PLAN-2230.md | 22:30 daily |
| EF5X-CATCHUP | S1→S2→S3 | scripts\catchup.cmd | at logon + 5 min: one loop each, in sequence; S3 only 16:00–08:00 or weekend |

Task settings: current user, LogonType Interactive ("Run only when user is logged on"), WakeToRun off,
runs on battery and keeps running if the PC switches to battery, MultipleInstances IgnoreNew,
ExecutionTimeLimit 1 h (CATCHUP 3 h, since it runs up to three 45-min loops). StartWhenAvailable is
off on purpose: missed runs are not replayed in a burst — CATCHUP does one round instead
(TEAM-PROTOCOL §4 "catch up once, no burst"). A console window opens for each run; that is the
interactive logon type. The S1 07:30 note and 08:15 token check share the S1 lock with the hourly
S1 loop, so if a loop is still running they are skipped (logged) — S1 can move the loop minute if needed.

## 4. Lock, timeout, throttle

- **Lock** `locks\<Sx>.lock` (pid + start + prompt), created atomically (CreateNew). Present and
  < 60 min old → log `skip (already running)`, exit 0. ≥ 60 min old → moved to `locks\stale\` (never
  deleted; the project forbids rm) and the run proceeds. The script removes only its own lock (pid match).
- **Timeout** default 45 min (3rd arg). The CLI has no turn limit, so the script waits on the process
  and runs `taskkill /PID <cmd> /T /F` (whole tree: cmd → claude.cmd → node) when the cap is hit;
  log line `timeout`, exitCode 124, `timedOut:true` in runs.jsonl.
- **Usage-limit throttle** — if the last 30 log lines carry a Claude usage/rate-limit message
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

- Check: `scripts\status-tasks.cmd` — each task's state, last run, last result, next run; locks; usage
  flag; newest log per session with its last 3 lines; runs today per session (timeouts, non-zero exits).
- Stop everything: `scripts\remove-tasks.cmd` — unregisters every task in \EF5X\ (a run already going
  ends by itself within 45 min). Pause one task: Task Scheduler → \EF5X\ → right-click → Disable.
- Re-install / change times: edit `scripts\setup-tasks.ps1`, run `scripts\setup-tasks.cmd` again
  (idempotent, every task re-registered with -Force).

## 7. Owner's one-time steps

1. Stay logged in to Windows (tasks run only while you are logged on; the PC is never woken).
2. Make sure `claude` works in a normal terminal once (subscription login done) — the scheduled runs use
   the same login. No API key is needed (`--max-budget-usd` is not used: it applies to API billing only).
3. Double-click `scripts\setup-tasks.cmd` once (after the main session's dry run).
4. Next day: run `scripts\status-tasks.cmd`, and read DAILY-REPORT.md at 17:00 (section 7 = auto-runs).
5. To stop: `scripts\remove-tasks.cmd`.
