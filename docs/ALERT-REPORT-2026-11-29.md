# Alert Report + backtest + Improvement Task (2026-11-29, Claude Code)

Owner asked for: every alert's rule and how often it was right or wrong, a backtest over a chosen number of months with every trade shown (including the CALL / PUT split), and Master Task renamed Improvement Task, filled by research.

## What exists

| Piece | File | What it does |
|---|---|---|
| Page | `public/alert-report.html` | Three tabs: **Live record**, **Backtest** and **Improvement**. Rail: Research → Signal Accuracy (main page). |
| Rule catalog / verdict | `public/js/alert-rules.js` | Each alert source with its rule text and Gujarati line. `verdict()` and `actions()` give the fix-first list. |
| Server routes | `alert-report/mount.js` (mounted in `server.js`) | `/api/alert-report/{range, backtest, backtest/:id, backtest/:id/trades, jobs, live, live-days, improve, research}` |
| Backtest engine | `tools/alert-backtest.js` | Rules `ema3`, `ema5`, `ema15`, `st-ema`. Runs as a child process on held 1-min data. |
| Research | `tools/improve-research.js` | Uses the live scorecard (30 days) plus a full-range backtest of each rule. Writes `data/alert-report/improve.json`. |
| Improvement Task | `master-task.js`, `public/master-task.html` | The new `improve` group comes first and holds the research tasks; they can be ticked like the others. |
| Daily runner | `scripts/run-improve-research.ps1` | Meant for the task `Claude-Improve-Research` (Mon–Fri 16:20). **The task is NOT registered yet**: the agent's permission was denied, so the owner registers it by hand. |
| Tests | `test/alert-report.test.js` (18) | `test/master-task.test.js` now also passes an explicit `improveFile`. |

**Live record tab**
- Shows per rule: alerts, first-time alerts, ✓/✗/~ % at 15 / 60 min and at close, edge, z, verdict and what to fix first.
- Clicking a rule opens every alert of a chosen day, filtered by side, result or stock.

**Backtest tab**
- Choose the rule, a period (1 / 2 / 3 / 6 / 12 months or all held data) or a from/to date, and optionally stocks.
- Shows KPI cards and tables by side (CALL / PUT), by month, by hour, and the best and worst stocks.
- Lists every trade (time, stock, side, entry, outcome at each horizon, ATM option %), paged and filtered, with a CSV export.

## Scoring (same as the live scorecard)

- **Entry:** the open of the first 1-minute bar at or after the alert.
- **Correct / wrong:** the underlying moves at least 0.3 % with or against the alert (0.15 % for indices). A smaller move is unclear.
- **Horizons:** +15, +30 and +60 minutes, and 15:15.
- **Option:** the % change of the held rolling ATM CE (CALL) or PE (PUT) premium only. No lots, no costs, no fills.

## Measured on 2026-11-29 (held data 2026-07-14 → 11-27, 219 stocks)

| Rule | Backtest trades | CALL edge (close) | PUT edge (close) | Backtest verdict | Live verdict (20 days) |
|---|---|---|---|---|---|
| EMA 3m | 13,073 | −7.8 | +3.8 | SLIGHTLY WRONG | WEAK EDGE |
| EMA 5m | 7,639 | −8.0 | +6.3 | NO EDGE | WEAK EDGE |
| EMA 15m | 3,428 | −2.3 | +6.1 | NO EDGE | WEAK EDGE |
| SuperTrend+EMA | 201,732 | −5.6 | +6.8 | WEAK EDGE | SLIGHTLY WRONG |

**Speed:** a full-range backtest takes 20–50 s. EMA 15m for 2026-10-01 → 11-27 took 22 s through the UI (1,660 trades).

## Limits

- **Regime caveat:** the CALL-loses / PUT-wins split may come from the market direction in July–November, not from the rule itself.
- **SuperTrend+EMA live record is incomplete:** it is read from the 500-message alert inbox. About 37 alerts a day are recorded against about 2,146 a day in the backtest.
- **Data source:** held REST 1-minute candles, not proof of live delivery. Stock data ends at 15:14.
- **Coverage:** only 1-minute data from 2026-07-14 onward is held. Longer periods become available as the 5-year backfill continues.
- **Not backtestable:** news, exit and info alerts, and the other ALERT kinds, have a live record only.
- INFO_ONLY. 0 Dhan / AI calls. No orders.

## Job failure note

A backtest child process once stopped at 140/219 with no reason recorded. Since then the child's output goes to `data/alert-report/bt/<id>.log`, and a job that ends without a result is marked FAILED with that log's tail. The old job was marked FAILED (kept, not deleted).
