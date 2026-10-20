# Stock + CALL/PUT backtest data download — 20 October 2026

Owner explicitly requested downloading Dhan data for backtesting after discussing the existing ₹499 Data API subscription. Codex owns this independent downloader; it does not alter S3 research runs, frozen strategies, the live bot, its subscriptions, or orders.

## Scope and layout

- Immutable requested range: **2021-10-20 through 2026-10-19**, newest windows first.
- Current NSE F&O stock universe from the local master, mapped to Dhan underlying equity IDs; no index download. This selection has **survivorship bias**. Historical F&O membership must be checked before using old observations.
- One-minute underlying stock candles, plus **monthly nearest-expiry rolling CALL and PUT at ATM, ATM±1, ±2, ±3**. Rolling strike/expiry can change: this is not fixed-contract trade history, and rows must not be treated as one continuous option position. Exact expiry identity is not fabricated.
- Options request OHLC, volume, OI, IV, spot and strike. Missing OI/IV remain null. EMPTY, invalid responses and HTTP failures remain distinct; none are zero-filled or called complete coverage.
- Fourteen-calendar-day request windows. A timeout/504 splits into smaller checkpointed windows. Request end is next date to accommodate documented exclusive `toDate`; any empirically inclusive extra bars are clipped to the manifest's dates.
- Existing one-minute stock caches can be reused through validated local references, including source size/mtime. Existing five-minute option caches are preserved and never relabelled as one-minute data.

Root: `bt-data/stock-paper-1m-20261020/` (local, ignored by git).

| File | Meaning |
|---|---|
| `manifest.json` | Frozen dates, universe/IDs, source-master date |
| `plan-summary.json` | Planned windows and locally reusable stock windows; request estimate excludes retries/splits |
| `local-sources.json` | Existing 1-minute stock cache references |
| `status.json` | State, current task/cursor, DATA/EMPTY/reused/failed counts, downloaded bars, request attempts |
| `cache/<symbol>/<year>/*.json.gz` | Validated minute arrays or explicit LOCAL_REFERENCE |
| `*.failure.json` | Unresolved failed request window, retained as a gap |
| `worker.lock` | Singleton worker PID; stale locks archived |
| `STOP` | If present, worker pauses before another request |

`tools/stock-paper-backfill.js` exports `materialize()` to resolve either downloaded arrays or a local source reference for a later backtest. This download does **not** run a strategy, assert a profit result or validate complete 3-minute bars.

## Operation

Commands from the main bot directory:

```powershell
node tools/stock-paper-backfill.js plan
node tools/stock-paper-backfill.js prepare
node tools/stock-paper-backfill.js run --yes-call-dhan
node tools/stock-paper-backfill.js status
```

The prepare step is offline: it writes the manifest and inspects existing caches, without Dhan requests. Run requires the explicit flag and holds a singleton lock.

The background task is `Codex-StockPaper-Backfill-1m`. It resumes at login or 16:00; overlapping task instances are ignored. A worker already waiting in the background does not need another start. A PC shutdown stops progress; the task resumes from the checkpoint after login. A completed checkpoint exits without further requests. To pause, create the job's `STOP` file; to resume, archive/remove only that marker and start the task again.

Requests run **16:00–08:00 IST**, one sequential worker at least 2.5 seconds between data-lane starts. All calls use existing `tools/phase4-dhan.js`: shared `phase4` / tools daily quota (currently20,000), global90,000 cap, auth and rate gates, no token mint, no alternate vendor. Existing limits are not raised. Budget/auth waits do not consume a task. The worker keeps **20GiB free space** and waits if the reserve is reached. This multi-year download is a multi-session job; completion time and actual vendor coverage are not promised.

`DATA` means the received bars passed structural checks, not that every expected trading minute exists. `COMPLETED_WITH_GAPS` includes EMPTY or failed windows and is not a full-coverage claim. Later QA must check session calendars, missing minutes, corporate actions, historical eligibility and rolling contract boundaries before forming 3-minute backtest input.

## Verification and activation

Fixture tests exercise date bounds, stock-only scope,14 option streams, no API before the window, budget refusal, cache resume, split recovery, null OI/IV, invalid identities/OHLC, local source reuse, singleton lifecycle and bounded plan generation. No test sends a real Dhan request.

See `PROGRESS-CODEX.md` for actual worker/task status and first live download evidence. A queued worker or passing fixture test does not establish that a vendor request succeeded.
