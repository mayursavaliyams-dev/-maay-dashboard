# 190 — Why the bot stopped on the night of 2026-10-07, and the launcher fix

Date: 2026-10-08 · Files: `start-bot.ps1`, `test/launcher.test.js` · Severity: operational (no data lost in market hours)

## 1. What happened (IST, from logs)

| time | event | evidence |
|---|---|---|
| 07 Oct 18:58 | launcher starts server + 4 warehouse helpers | `data/logs/launcher.log` |
| 07 Oct 23:39 | server restarted **from inside an agent terminal session** (the launcher was run from a tool shell) | launcher.log: `[start] node server.js`, helpers skipped |
| 07 Oct 23:58 | that editor/agent session closed; server **and all four helpers** exit together | server.log `[shutdown] SIGHUP received — state flushed → eod-2026-10-07.json`; session transcript: "background tasks didn't finish before the previous session ended" at 23:58:56 |
| 07 Oct 23:59 | watchdog: "no server.js process (check 1 of 2)" | `data/logs/watchdog.log` |
| 08 Oct 00:03 | restarted through Task Scheduler (detached) | launcher.log |
| 08 Oct 01:04 | restart at the owner's request, through Task Scheduler | launcher.log |
| 08 Oct 01:38 | **owner powered the PC off from the Start menu** | System log Event 1074: "StartMenuExperienceHost.exe has initiated the power off … on behalf of user Admin … Shutdown Type: power off" |
| 08 Oct 08:50 | PC boots | Event 12 |
| 08 Oct 08:51 | logon task starts server + 4 helpers; healthy since | launcher.log, `/healthz` |

The bot shut down cleanly at 23:58 (it flushed state). It was not a crash.

## 2. Root cause

`start-bot.ps1` started each component with `Start-Process cmd.exe ...`. That makes the
component a descendant of whoever ran the launcher. When the launcher runs from an
interactive terminal (an editor, an agent tool shell), closing that terminal closes the
component's console. Node then receives SIGHUP and exits. Four helpers started at 18:58
from such a session died with it, along with the server started at 23:39.

A memory note already said "never launch the bot from an agent shell". It was broken
on 23:39. Since a rule that depends on remembering failed, the fix removes the trap
from the launcher itself.

## 3. Ruled out

| hypothesis | verdict | evidence |
|---|---|---|
| Task Scheduler 5-hour execution limit | refuted | `AntigravityBot-Server` ExecutionTimeLimit = PT0S (none) |
| Battery / power-source switch (`StopIfGoingOnBatteries`) | refuted | desktop: chassis type 3, 0 batteries |
| Crash | refuted | clean SIGHUP shutdown with state flush; no CRASH-GUARD entry |

## 4. Fix

`start-bot.ps1` now starts each component through `Win32_Process.Create` (WMI). Its
parent is `WmiPrvSE.exe`, so it belongs to no terminal, editor or task. It stops only
when someone stops it (STOP.bat, a restart, a shutdown).

Measured before changing the launcher:

- A child shell started one test node with the old method and one with the new, then the
  shell's process tree was killed (`taskkill /T /F`). **Old: died. New: survived.**
- The real `Start-IfMissing` function, extracted from the edited file and run on a test
  sleeper, logged `(detached)`. The process ran in the project root (so `.env` and `data/`
  resolve), wrote to its log, and had the chain `node ← cmd.exe ← WmiPrvSE.exe`. It was in
  the same user and interactive session, with PATH and `node` resolving.

Safety:
- If `Win32_Process.Create` fails or returns non-zero, the launcher still starts the
  component with the old attached method and logs `ATTACHED - dies if this terminal
  closes (...)`. It never refuses to start the bot over HOW it is started.
- The guard is unchanged: still one process-table read, still "start only if missing".
- `launcher.log` now records how each component started: `[start] node server.js  (detached)`.

`test/launcher.test.js` has 5 new assertions (26 total, all passing).

Not changed:
- `START.bat` runs `node server.js` in the foreground of its own window **by design**
  (owner's manual mode, "KEEP THIS WINDOW OPEN"). Closing that window still stops the
  bot. The watchdog brings it back within ~10 minutes unless STOP.bat set the flag.
- The scheduled tasks and the watchdog.

## 5. Not yet verified live

Survival through a real editor-session close is tested by tree-kill only. The next
real launch should show `(detached)` in `data/logs/launcher.log`. If it shows `ATTACHED`,
the fallback ran and the reason is in the same line.

## 6. Side observations (no action taken)

- **Feed "DEGRADED" during market hours is the normal state, not a new fault.** Across the
  whole server.log, logged coverage is mostly 40-70% and there are 1,277 "no successful
  poll" events. Coverage counts every chain leg, and a strike that does not trade looks
  stale. `feedHealth.expectInstruments()` also resets the expected set to the legs of
  whichever chain was observed last. Whether this signal is worth fixing is a separate
  question.
- **Option-at-low** after the open on 2026-10-08: 436 contracts, 436 with history, 0 failed,
  0 backing off (15 have no history, e.g. new strikes). The ">400 contracts" check from docs/185 passes.
- `Antigravity-Bot-Auto-Start` shows result 0x800710E0 at 08:58. The cause is unknown: the Task
  Scheduler operational log is disabled. It was harmless, because the logon task had already
  started everything at 08:51 and the guard would have skipped anyway.
