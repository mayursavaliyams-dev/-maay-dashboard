# 210 — PHASE 0: PROTECT DATA — report

Date: 2026-10-09 (IST). Bot stopped by the owner for the whole of this work
(`data/bot-stopped-by-owner.flag` untouched). Git HEAD `65f0718b`, **nothing committed, nothing pushed.**
Backups taken before any change: `backups/phase0_2026-10-09/` (server.js, execution-engine.js,
afternoon-engine.js, option-warehouse.js, opt-candles index + SHA-1 list, git HEAD).

Evidence grades: **Verified** = run/inspected here; **Estimated** = inferred from code/docs, not run;
**Unknown** = cannot be known without an action that was not allowed.

## 0. Step 0.3 — documents read, and lines recorded before change

Read: `MASTER_PROMPT.md`, `THE-ONE-DOCUMENT.md`, `REPORT-next-work-deep.md`.
**`PROMPT-OPTION-SYSTEM.md` does not exist in the repository** (Verified: `ls` → "No such file").

Lines recorded before any edit (full text kept in the session scratchpad; line numbers are pre-change):

| file:line | text (abridged) | became |
|---|---|---|
| server.js:1365-1366 | `const r = enforceRetention({ dir: _optCandDir, cap: 40, log: console }); if (r.refused) console.warn(...)` | removed; verified gzip move (§1) |
| server.js:11840-11843 | `const capital = parseFloat(process.env.CAPITAL_TOTAL \|\| 500000);` + env loss %, env consec limit | engine values (§4) |
| server.js:11857-11867 | `tailLosses(...)` consec count from today's in-memory trades | engine `getHaltStatus().consecLosses` |
| execution-engine.js:233-246 | persist block **before** the streak update at :247-261 | write-ahead (§3) |
| execution-engine.js:398-406 | DAILY_LOSS trip, memory only | persisted trip |
| execution-engine.js:943-949 | `setAutoEnabled` | also refuses a persisted same-day DAILY_LOSS |
| afternoon-engine.js:943-953 | persist block before the streak update at :955-966 | write-ahead |
| afternoon-engine.js:451-462 | DAILY_LOSS trip, memory only | persisted trip |
| afternoon-engine.js:1038-1044 | `setAutoEnabled` | same as above |
| option-warehouse.js:141-156 | CLI loop, mirrors every 300 s around the clock | session/holiday gate + run log |

## 1. Opt-candles: archive, never delete — PASS

**What was actually there.** The old `while (files.length > 40) unlinkSync` loop had already been
replaced on 2026-08-08 by `retention.js`, which *refused* and logged
"N file(s) over the cap of 40, and deletion is not permitted" every 60 s. But `retention.js` still has a
delete path that one environment variable (`ARCHIVE_ALLOW_DELETE="true"`) plus an `archiveTo` would open.

**Change.** New `opt-candles-archive.js`. The newest 40 day files stay in `data/opt-candles` (the live
readers use it). Older files are **moved** to `market-data/opt-candles-archive/<YYYY-MM>/<date>.json.gz`:
read → SHA-1 → gzip → atomic write (safe-write) → **re-read from disk, gunzip, SHA-1 must match** →
manifest row → only then the original is released, inside `_releaseVerified()`, which re-checks both
digests immediately before acting and refuses any path outside `data/opt-candles`. An existing `.gz` is
never overwritten. Today's file is never a candidate. `server.js` no longer passes opt-candles to
`retention.js`; it runs the archiver at most once a day, **outside 09:00-15:45 IST** (a large gzip never
blocks the session).

**Run on the real data (Verified):** before **60** files (267 MB) → after **40** (199 MB); **20** files moved,
0 errors, archive 7.8 MB. All 20 archived files gunzip to the **same SHA-1 as the owner's pre-change list**
in `backups/phase0_2026-10-09/opt-candles-sha1.txt` (20/20), and all 40 remaining files still match it
(40/40). A third uncompressed copy of all 60 days already exists in `data/warehouse/L0_mirror/opt-candles`.

**Oldest file: 2026-07-06.** Nothing before it was ever recorded. Between 2026-07-06 and 2026-10-09 there
are **10 trading days with no file** (07-13, 07-16, 07-22, 07-23, 07-24, 08-03, 08-18, 08-28, 08-31, 09-04) —
days the bot was not running, not deletions (the cap never fired: 19 files when the loop was removed).

**Grep proof (Verified, `test/phase0.test.js` §1):** comment-stripped `server.js` has 0 unlink/rm lines on
opt-candles; `_persistOptCandles` neither deletes nor calls retention; no other top-level module that names
opt-candles deletes anything; `opt-candles-archive.js` has exactly one release line, inside
`_releaseVerified`. Honest note: a *move* must end with the original path gone, so "deletion impossible"
means "removal without a verified, re-read, byte-identical archive copy is impossible".

**Readers.** `readDay(day)` / `listDays()` read live + archive; `node opt-candles-archive.js --restore <dir>`
unpacks for research. Live readers need today / the last 7 days — unaffected. **Watch item:**
`alerts-prob.js` (probability table, window from 2026-09-15) reads only `data/opt-candles`; it will start
losing its oldest days once more than 40 sessions exist after 2026-09-15 (around mid-November 2026). Fix
then: read through `opt-candles-archive.listDays/readDay`. Backtests (`bt-*.js`) that scan the directory see
40 days; point them at `data/warehouse/L0_mirror/opt-candles` or a `--restore` copy.

## 2. Option warehouse on schedule — PASS

**Change (option-warehouse.js:140-224).** `sessionGate()` lets a scheduled cycle run only 09:15-15:30 IST on
trading days — weekends and `config/market-holidays.json` via `market-calendar.js` (exists; 2026 list
complete, 2027 has only Republic Day) — plus **one close sweep** (first cycle after 15:30) so the last
minutes of the day file reach the warehouse. Every run appends one JSON line to
`logs/warehouse-<IST date>.log`: time, files, created/grown/unchanged, `contracts` (strikes in today's
opt-candles file; null if unknown, never 0), error count and messages. A failing run is logged *and* thrown
to `loop-guard`. A manual `node option-warehouse.js` (no `--every`) still runs unconditionally.

**Why this mechanism survives a restart.** No new scheduler: `start-bot.ps1` already starts
`node option-warehouse.js --every 300` and is fired by the **08:50 weekday** and **at-logon** Task Scheduler
entries (both survive a PC restart) and by the 5-minute watchdog when the server is missing. The gate
lives inside the loop, so whichever way it starts it behaves the same. No Task Scheduler XML was created
and nothing was registered. **Residual gap (Estimated):** if the warehouse helper alone dies while the server
is up, the watchdog (which checks only `server.js`) will not restart it until the next 08:50/logon;
`loop-guard` makes that unlikely. `warehouse-derive`, `warehouse-api`, `warehouse-capture` untouched.

## 3. Consec-losses + DAILY_LOSS persisted before update — PASS

**Change (both engines).** `recordTradeResult` is now **write-ahead**: the next capital, reserve, peak and
streak are computed, written through `safe-write.writeJsonSync` (atomic + `.bak`) by the one writer
`_persistRiskState()`, and only then applied to memory. Disk can never be behind memory again (before:
always one loss stale, and a win never persisted its reset). **DAILY_LOSS** is now persisted
(`dailyLossHalt: {day, at, loss, limit}`) *before* the in-memory halt; on restore the same IST day it
re-applies (auto off), `setAutoEnabled(true)` refuses it, and another day's trip lapses — the same
day-scoped life it always had. Log lines and every other behaviour are unchanged.

execution-engine.js: 153, 211-247, 264-297, 304, 354, 433-441, 523-530, 993.
afternoon-engine.js: 200, 435, 460, 926-967, 971-999, 1019-1026, 1041, 1081, 1116.

**Restart test (Verified, phase0 §3, temp dir):** 3 losses → disk 3 (was 2); a new engine restores 3, is
halted, refuses `setAutoEnabled(true)`; a win writes 0; a DAILY_LOSS trip survives a restart and cannot be
re-armed the same day; a trip dated another day lapses. Both engines.

**Not changed, reported:** `resetHalt()` clears memory only (as before) — after an operator reset plus a
restart *before the next trade*, the old streak/daily-loss comes back from disk (fail-closed).
`afternoon-engine.getHaltStatus()` does not re-derive a restored streak (its entry path and
`setAutoEnabled` do); `execution-engine` does.

## 4. /api/risk reads the live engines — PASS

`server.js:11880-11985`. Capital = SENSEX + NIFTY engine active capital; loss % = `engine.maxDailyLossPct`;
streak and limit = `engine.getHaltStatus()`; status HALTED when the engine says halted; response adds
`source:"engine"`, `sources`, and per-engine `engines.{SENSEX,NIFTY}`. Field names unchanged (preflight,
postmortem keep working). `maxTrades` has no engine field and stays env (named in `sources`).
**Dry boot (Verified):** `capital 199811` (was 500000), `maxDailyLossPct 5` and `maxConsecutiveLosses 8`
(engine values; env defaults were 2 and 3), `niftyConsecLosses 0` = disk. Other env-default capital sites
(`server.js:4152`, `:4194`) were not in scope and remain.

## 5. Daily IV snapshot job + backfill — PASS (job), READY-NOT-RUN (backfill)

**Job: `iv-snapshot.js`.** One row per `date|underlying` in `data/iv-history/iv_history.jsonl`: atmStrike,
atmCeIv, atmPeIv, atmStraddle (CE+PE, null unless both), spot, expiry, ivSource, snapAt, source, reason.
Non-positive/missing → **null, never 0**. Run counts to `data/iv-history/runs.jsonl` and the console.
Sources are files only: stocks = latest ok record ≤15:15 in `data/stock-options/<day>.jsonl` (sweep ≈42 min,
so ~14:50); indices = latest snapshot ≤15:15 in `data/warehouse/L0_raw/chain/<INST>/<day>.jsonl`
(warehouse-capture, 300 s). Universe = 210 F&O stocks (`stock-universe.json`, f=1) + 5 indices.
**FINNIFTY and MIDCPNIFTY have no captured chain → null rows with that reason.** Re-runs never duplicate;
only an all-null row may be upgraded later (e.g. by the backfill).
**Scheduler:** in-server (`server.js:1487-1503`), once per trading day at/after 15:15 IST, up to midnight —
the server is the process the launcher and watchdog keep alive, and because the job reads files, a server
that comes up late still records the day; `node iv-snapshot.js --day YYYY-MM-DD` rebuilds any day still on disk.
**Demo (Verified, scratch file, not the real store):** 2026-10-08 → 215 rows, 213 with values, 2 null
(FINNIFTY, MIDCPNIFTY), 0 zeros; second run added 0.

**Backfill: `tools/iv-backfill-dhan.js` — written, NOT run** (plan-only without `--yes-call-dhan`).
docs/184's "expired option unreachable" tested the contract routes (`/v2/instrument/expired` 404,
`/v2/expiredinstrument` 404). Dhan v2 also has **`POST /v2/charts/rollingoption`** (expired options data),
keyed by the *underlying* security id + relative strike `ATM` + expiryFlag/expiryCode, returning
open/high/low/close/**iv**/oi/spot/strike per bar; it is already wired in `dhan-client.js:326`.
Can it work? **Estimated yes in principle; Unknown on this account** — nothing in the repo has ever
recorded a successful response, and `expiryCode` semantics are unverified (Dhan's example uses 1, the
repo client defaults to 0). First run: `--only NIFTY --days 5`, both codes, compare. Plan: 60 trading days
(2026-07-15 → 2026-10-08), 215 underlyings × 2 sides × 2 windows = 860 requests through the shared rate lane.

## 6. Config file — PASS, with a conflict reported

`config/option-system.json` + `option-config.js` exist (commit `e17e48c1`), 141 keys; the real file
validates; an unknown key is rejected and named (`iv.typo_key: unknown key`) — Verified. **Conflict:** this
spec says "do not wire yet"; it is **already wired** (ema-scanner/config.js, alerts-engine.js,
blast-ladder.js, writing-flow.js) at the owner's request earlier today. Not re-created, not un-wired.

## 7. Tests + dry boot — PASS

New `test/phase0.test.js`: **79 assertions** (archive-not-delete + grep proof, weekend/holiday gate, run
log, write-ahead + restart for both engines, DAILY_LOSS restart, /api/risk source, IV nulls/uniqueness,
backfill parser, validator). `test/retention.test.js` updated to the new contract.

**Found and fixed during this step:** `test/engine-stale-price.test.js` closed a NIFTY trade in both engines
from the repo root and **overwrote the real `data/equity-nifty.json` and `-afternoon.json` (and .bak) on
every `npm test`** (found by mtime bisection over all 251 suites; the server log shows NIFTY restored as
₹99,811 / 0 losses 54 times — that is this test's fixture). It now runs in a temp dir. Today's runs had
rewritten both files; they were restored to the last state the real server booted with (99,811 / 0 losses;
afternoon 39,811 / 0). The earlier real NIFTY history (e.g. 15 losses in July) was lost to this test long
before today — **Unknown** what the true current value should be.

`npm test`: before **227/250** (4 UNEVALUABLE — server stopped, 19 FAILED: the 18 listed in the spec except
route-smoke, which is now UNEVALUABLE, plus **ema-scanner**, pre-existing: `bt-ema-scanner-12m.js`
references ema-scanner). After: **227/251** (phase0 added and passing; 4 UNEVALUABLE; 20 FAILED = the same 19 + repo-integrity), and the full run no longer touches the real equity files (mtime unchanged). Only new failure: **repo-integrity** (server.js now requires two
untracked files — expected until commit). data-path-overrides count unchanged (58).

**Dry boot (Verified):** `PORT=3999 TRADE_MODE=paper DHAN_WS_ENABLED=false MARKET_DATA_POLL_ENABLED=false
node server.js` → `/healthz` OK in ~2 s; boot log: today's opt-candles restored (88,012 bars), NIFTY and
NIFTY-AFT equity restored, every module "mounted", no mount failure, no TypeError/ReferenceError;
`/api/risk` as in §4. Stopped by PID 35612 after ~100 s; no child processes; port 3999 free; no
`server.js` running; owner flag unchanged. Honest notes: the feed flags do not stop every REST call (one
NIFTY chain was fetched); normal timers wrote the usual data files (eod, heartbeats, market-state, …).

## 8. Acceptance

| item | result | evidence |
|---|---|---|
| no opt-candles delete possible (grep) | PASS | phase0 §1 grep assertions; 20/20 + 40/40 SHA-1 vs owner list |
| warehouse schedule survives restart | PASS | in-loop gate under 08:50 + logon tasks + watchdog; gate tests incl. real holiday file |
| consec-losses + daily-loss persisted before update + restart test | PASS | phase0 §3, both engines |
| /api/risk engine state | PASS | dry boot JSON: capital 199811, limits 5% / 8 |
| IV job + backfill ready (not run) | PASS / READY | demo 215 rows, 0 zeros; backfill plan-only, feasibility Unknown |
| config + validator | PASS (conflict noted) | unknown key rejected |
| all tests + clean boot/stop | PASS* | *repo-integrity fails until the new files are committed |
| nothing committed | PASS | HEAD still `65f0718b` |

## Files changed

New: `opt-candles-archive.js` (189 lines), `iv-snapshot.js` (200), `tools/iv-backfill-dhan.js` (159),
`test/phase0.test.js` (263), `docs/210-PHASE0-REPORT.md`, `market-data/opt-candles-archive/` (20 .gz + manifest).
Modified: `server.js` (1363-1370, 1467-1503, 11880-11985), `execution-engine.js` and `afternoon-engine.js`
(lines in §3), `option-warehouse.js` (5-7, 140-224), `test/retention.test.js` (91-101),
`test/engine-stale-price.test.js` (33-46). Data: 20 opt-candles day files moved to the archive;
`data/equity-nifty.json`, `data/equity-nifty-afternoon.json` (+ .bak) restored as described in §7.

## How to undo

1. Code: `copy backups\phase0_2026-10-09\{server,execution-engine,afternoon-engine,option-warehouse}.js .`
   (or `git checkout -- server.js execution-engine.js afternoon-engine.js option-warehouse.js
   test/retention.test.js test/engine-stale-price.test.js`), and delete the four new files.
2. Opt-candles: `node opt-candles-archive.js --restore data\opt-candles-restore` then move those 20 files
   back into `data\opt-candles` (SHA-1s match `backups\phase0_2026-10-09\opt-candles-sha1.txt`). They are
   also in `data\warehouse\L0_mirror\opt-candles`.
3. Old-format equity files are read by the new code and vice versa (an extra `dailyLossHalt` field is ignored by the old code).

## Next step

Owner reviews, then commits (repo-integrity goes green). Then: (1) one manual `rollingoption` call to settle
the backfill question; (2) add FINNIFTY/MIDCPNIFTY to `CAPTURE_INSTRUMENTS` if their IV is wanted;
(3) persist `resetHalt()` so an operator reset survives a restart; (4) make `alerts-prob.js` read the archive
before mid-November.
