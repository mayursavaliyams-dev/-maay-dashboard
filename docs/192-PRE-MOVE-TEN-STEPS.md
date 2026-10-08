# 192 — Pre-move detection: the next ten steps

Date: 2026-10-08 · Plan for the study pre-registered in docs/191 · Results will go to docs/193

The owner asked for "the next 10 steps". Steps 1-3 are running now. Steps 4-7 follow
automatically once the data is in. Steps 8-10 depend on what the results say. Each of
those steps names the condition under which it happens, so a negative result does not
get turned into a feature.

| # | step | what it produces | condition / gate | status |
|---|---|---|---|---|
| 1 | **Finish the 12-year stock data download** (`bt-bhav-equity.js`) | daily OHLC, NSE-adjusted prev close, volume, trades, delivery %, stock-future OI for every F&O stock, 2014-09 → 2026-10 | 0 errors so far | running, ~1/3 done at 11:25 |
| 2 | **Build + adversarial review of five study scripts** (workflow `premove-build`) | `bt-premove.js` (S1 stocks), `bt-premove-days.js` (S2 days), `bt-btst-12y.js` (S3 BTST holdout), `bt-board-meetings-history.js` (S4), `bt-premove-intraday.js` (S5) | each script checked by independent reviewers for look-ahead, data errors and statistics; confirmed defects fixed | running |
| 3 | **Board-meeting history from NSE** (S4) | `bt-data/board-meetings.json` with meeting date and announcement time | answerable only if NSE serves old years and the announcement time is known; otherwise S4 = "not answerable" | running (97 months fetched) |
| 4 | **Full run, S1: which STOCK moves big tomorrow** | train 2014-20 / test 2021-26 lifts per feature, white-box logistic score, precision@5, ATM-straddle P&L | docs/191 §6 gates: lift ≥ 1.5 with CI excluding 1; AUC ≥ 0.65; precision@5 ≥ 2× base | after steps 1-2 |
| 5 | **Full run, S2 + S3 + S5** | big-move DAY score (NIFTY, VIX, US close, crude, breadth); BTST on the 10 years the original never saw; intraday exploration | S2: AUC ≥ 0.65; S3: 4/4 positive after a 4% round trip on the holdout, CI > 0, DSR ≥ 95%; S5: no verdict (15 sessions) | after steps 1-2 |
| 6 | **Try to break every PASS** (second workflow) | for each "pass", independent refuters check: one crash period carrying it, split/bonus artefacts, settlement prints, survivorship, overlap | a pass survives only if a majority of refuters fail to break it | after 4-5 |
| 7 | **Write the results** | docs/193 (English, portable), a Gujarati summary, MASTER_RESEARCH_PROMPT §5/§7 updated, memory updated | numbers, method and limits — nothing invented | after 6 |
| 8 | **Only if something detects: a Pre-move Radar panel** | one page and one API: each evening the top stocks by measured probability, base rate beside it, every reason shown (white box). Paper only, no orders | built only for features that passed step 6. If nothing passed, no panel | conditional |
| 9 | **Forward test and seller use** | a ledger that writes each evening's flags and resolves them the next day automatically; the same flags offered to the selling engines as "do not sell this name tomorrow" | 30 resolved sessions before any number is trusted (same rule as `fo-calibration.json`) | conditional on 8 |
| 10 | **Decision after 30 sessions** | forward vs backtest comparison; keep, change or remove the radar; the BTST rule changes waiting for the owner's OK (MASTER_RESEARCH_PROMPT §7 item 3) decided on the S3 holdout result | owner decides; nothing is committed or switched on without the owner saying so | conditional |

## Rules that hold for every step

- No broker API calls from the research scripts: the live bot shares those limits.
- No commit without the owner's word. No change to the running bot without approval.
- Detecting a move and profiting from it are two separate verdicts, and both are reported.
- A "pass" in steps 4-5 is not a result until step 6 fails to break it.
