# 149 — Before the open: the preflight, the task that never ran, and two corrections

Built 2026-09-15, 02:50–03:10 IST, market closed. New:
`preflight-market-open.js` (`npm run preflight:open`). Patched:
`warehouse-capture.js`. Suite **159/160** (`capture-coverage` remains, operator
action). Nothing committed; nothing rewritten; the bot was not restarted.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed in code, data, a live
call or the OS. Never merged.

---

## 1. The 08:50 task: why the morning is missed, from the OS itself [VERIFIED]

`schtasks /Query`, read-only:

| task | schedule | logon mode | last run | last result |
|---|---|---|---|---|
| `Antigravity-Bot-Auto-Start` | weekly, 08:50 | **Interactive only** | 14-09-2026 12:38 | **−2147020576** |
| `AntigravityBot-Server` | at logon | Interactive only | 14-09-2026 12:34 | 0 |
| `EMA Gamma Archive` | daily, 15:40 | Interactive only | 14-09-2026 15:40 | **−2147024629** |

`net helpmsg` decodes the two failures:

- **−2147020576 = 0x800710E0 — "The operator or administrator has refused the
  request."** This is the code Windows returns when a task set to *run only when
  the user is logged on* fires while nobody is logged on. The 08:50 task has been
  failing this way; the 12:38 "last run" is the logon-time start, not 08:50.
- **−2147024629 = 0x8007010B — "The directory name is invalid."** The 15:40
  archive task points at a path that no longer exists. Not investigated further;
  it is not part of the trading path.

The fix is unchanged and is the operator's: re-register the 08:50 task to run
whether or not the user is logged on. From an elevated prompt:

```
schtasks /Change /TN "Antigravity-Bot-Auto-Start" /RU Admin /RP * /RL HIGHEST
```

`/RP *` prompts for the password rather than putting it on the command line.
This is the setting that makes "capture since the open" stop failing.

## 2. The market-open preflight [VERIFIED]

`npm run preflight:open`, meant for ~09:20 IST, answers seven questions from the
running process and today's files, each PASS / FAIL / UNEVALUABLE, and
UNEVALUABLE is never counted as PASS. Run at 02:55 against the current process:

```
UNEVALUABLE  market session — outside 09:15–15:30 IST
FAIL         process runs current code — /api/fo-monitor/sources → HTTP 404 (HTML)
UNEVALUABLE  today's option candles — 0 for NSE_FO|47215 — outside the session
UNEVALUABLE  inverted high/low today — no opthl file yet
UNEVALUABLE  invented-chain events today — no candle file yet
UNEVALUABLE  capture since the open — 1 captured of 35 attempted, outside the session
```

The one FAIL is real: the process (pid 40744, started 14-09 17:19) predates
every route and fix from the evening of the 14th.

The first version of this script called "1 captured of 35" a PASS. It was
corrected before it was staged: outside the session those 35 slots say nothing
about the open.

## 3. Two corrections to my own documents

- **docs/137 task 7 said the layout ratchet covered seven pages and not
  `fo-monitor.html`.** Wrong. `test/ui-shell.test.js` enumerates every file in
  `public/`; my search matched only the pages named literally in assertions.
  Measured now in a headless browser at 2560×1330: **fo-monitor.html scrolls 0 px
  vertically and 0 px horizontally.** Task 7 was already satisfied.
- **The 08:50 "Interactive only" claim (docs/113) is now VERIFIED from the OS**,
  with the failure code that proves it fired and was refused.

## 4. Warehouse manifest states its cadence [VERIFIED]

`capture-state.json` now carries `captureEverySec` and a note: the raw chain
layer is a sample at that cadence, not a tick record, and a one-minute event can
fall between two snapshots (docs/144 §9). Existing snapshots are untouched.

## 5. What the ratchet caught this time

`perf-budget` flagged three unvalidated `JSON.parse` reads in the new preflight
script. They now go through `safe-write.readJsonSync`. Both new/changed modules
passed after that.

## Operator, unchanged

Restart the bot; run `npm run preflight:open` at ~09:20; re-register the 08:50
task as above; the other decisions in docs/146 §J.
