# Stock-Paper Backfill — Session Overview 2026-11-01 (for cross-chat review)

## One-line status
The 10→20 stock-paper 1-minute backfill is **live and gated**: worker running on the owner's Windows PC, paused in `WAITING_WINDOW`, will auto-resume downloading at 16:00 IST (market-closed window). No data loss, no failed tasks.

## Measured state (2026-11-01 12:34 IST / 07:34 UTC)
| Item | Value |
|---|---|
| Checkpoint | `bt-data/stock-paper-1m-20261020/status.json` — cursor **81 / 428,370** (0.02%) |
| Bars cached | 282,993 (last: 188,425 → 201,761 on 10-30, → 282,993 by 10-31 evening) |
| Failed tasks | 0 |
| Request attempts (lifetime) | 1,114 |
| Worker | PID 7924, started 2026-11-01 12:36 IST via `node tools\stock-paper-backfill.js run --yes-call-dhan` (Windows path, no VM root-shim needed) |
| Worker status | `WAITING_WINDOW` — "16:00–08:00 IST; no requests sent outside window"; 0 Dhan calls while waiting |
| Next task at cursor | `ADANIGREEN_PE_ATM+1_2026-10-06_2026-10-19` |
| Monitor | background one-shot poller (`data/_probe/backfill-window-monitor.js`, 2-min cadence, 5 h cap) reports when cursor first advances past 81 |
| Stale locks | previous run's `worker.lock` (pid 27120, dead) **archived** to `worker.lock.stale-<timestamp>` — never deleted, per project DO-NOT-DELETE rule |
| Shared Dhan budget counter file | not observed in the job dir this session — **data not available (not verified), do not infer 0 budget** |

## What this session did
1. Read checkpoint: cursor 81, failed 0, worker pid 27120 dead → stale lock archived (not deleted).
2. Confirmed Saturday 12:34 IST is inside the 16:00–08:00 IST window → safe to start, 0 Dhan calls until window.
3. Started the worker detached on the PC (`Start-Process node ... run --yes-call-dhan`), logs to `worker-console.log` / `worker-console.err.log`.
4. Verified liveness: PID 7924 alive, lock re-acquired, status `WAITING_WINDOW`.
5. Installed a background monitor to report on first cursor advance (expected ≈ 16:00–16:05 IST).

## If-this-then-that
- **IST 16:00 (10:30 UTC)** → worker exits `WAITING_WINDOW`, fetches single-day option pieces (Dhan 1-day-per-request cap in effect since 2026-10-29) + 14-day stock windows; monitor reports cursor > 81.
- **Cursor advances, failed stays 0** → leave running; it will stop at 08:00 IST gate or `STOP` file; resume from checkpoint any later market-closed window.
- **HTTP 400 DH-905 on a multi-day option window** → bug: the 1-day-split path regressed; stop worker, fix `tools/stock-paper-backfill.js`, re-run tests (`test/stock-paper-backfill.test.js`, expect 36/36).
- **Gate `STOP` (budget/window/auth)** → worker auto-retries every 60 s; check the shared Dhan counter if it persists.
- **PC sleeps in window hours** → worker killed; restart the same command; checkpoint + per-day cache make it lossless (cached days are never refetched).
- **5 h monitor times out with no advance** → worker likely killed or blocked on gate; re-check `status.json` + `worker-console.err.log`.

## Scale expectation (measured 2026-10-29, unchanged)
428,370 tasks ≈ 1.9 M option day-requests ≈ ~96 nonstop days at the 20k/day tools share; stock 1-min stays 14-day chunks. No budget was raised this session.

## Window-open confirmation (16:31 IST / 10:31 UTC, measured)
Window opened on time. Monitor (2-min poller) first saw cursor 83 at 10:31:18 UTC; by 10:32 UTC
cursor 85, bars 297,927, failed 0, attempts 1,168, status `DOWNLOADING`, pid 7924 alive.
Measured pace so far: 4 tasks / 54 day-requests in ≈32 min (latency-bound: ~2.5 s gap + slow
Dhan day-rollingoption responses ≈ 35 s/request) — far below the 20k/day tools share, so
completion at single-worker sequential pace will be much longer than the 96-day budget-share
estimate; no speed-up was requested. Shared Dhan counter went 758 → ≈812 today (backfill ≈54 calls).

## Artifacts (absolute paths)
- `C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-data/stock-paper-1m-20261020/status.json` (checkpoint)
- `C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-data/stock-paper-1m-20261020/worker-console.log` / `.err.log` (worker output)
- `C:/Users/Admin/Downloads/Expiry-Friday-5x/tools/stock-paper-backfill.js` (worker, Codex-owned, 36/36 tests)
- `C:/Users/Admin/Downloads/Expiry-Friday-5x/data/_probe/backfill-window-monitor.js` (session monitor, disposable)

## What a reviewing chat should check before approving
1. Worker PID alive + status `WAITING_WINDOW`/`DOWNLOADING` (no `ERROR`/`FAILED`).
2. `failed` field stays 0; `cursor` monotonic.
3. No multi-day option request ever sent (would 400 DH-905 and log it).
4. Stale locks archived, never deleted.
5. PC must be awake 16:00–08:00 IST for progress; the bot itself needs no restart — this work is isolated in `bt-data/stock-paper-1m-20261020/`, no S3/live-strategy change.
