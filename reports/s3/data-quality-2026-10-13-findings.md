# S3 data-quality findings — 2026-10-13 (18:2x IST run)

Lane: S3 backtest only. 0 Dhan calls. Inputs: the raw files in `data-s3/min1` (55 symbols: 5 indices + 50 stocks, the
ones the night chain had touched by 18:26 IST) and `data-s3/ro1` (NIFTY + BANKNIFTY options, 835 files). The night
chain (pid 47852) was still adding files, so this is a snapshot. The full machine table is
`reports/s3/data-quality-2026-10-13.md` (+ `.json`); this file has the findings and the measured effect on the results.

Tool: `backtest-s3/audit-data.js` (tests `test/s3/audit.test.js` 28/28). It changes and excludes nothing.

## 1. What is clean (MEASURED)

| Check | Result |
|---|---|
| bars with price ≤ 0 or missing | 0 of 2.59 crore bars |
| broken OHLC (high < max(open, close) or low > min(open, close)) | 106 bars (0.00 %) |
| the same minute in two raw files with a different close | 0 conflicts (18.6 lakh overlaps, all identical) |
| options: price ≤ 0, broken OHLC, duplicate minute, missing spot/strike, strike > 5 % from spot | 0 in every column |

## 2. Bars outside 09:15–15:29 — harmless (MEASURED)

Dhan sends pre-open bars (09:07, 0.40 % of bars) and post-close bars (15:30–15:59, 1.04 %; on ~234 index sessions
2021-08 → 2025-08). Every consumer drops them: core.js buckets only 09:15–15:29; S1's `bt-squeeze-60d.routeCandles`
returns 75 five-minute candles for a day fed 405 minutes; squeeze.js `outcome` / `h2Events` read minutes ≤ 15:29.
Check: squeeze study A re-run with those bars removed gave identical n, PF, random percentile and DSR in all 4 rows
(`data-s3/out/squeeze-A-2026-10-13-session`). No change needed.

## 3. Weekend mock / test sessions — real defect, tiny effect (MEASURED)

Dhan's history has bars on 21 weekend dates. 7 are real exchange sessions (Budget 2020-02-01, 2025-02-01,
2026-02-01; DR-site sessions 2024-01-20, 2024-03-02, 2024-05-18; Muhurat 2023-11-12). The other 14 (2021-08-07 →
2022-04-30, all Saturdays) are mock/test data: hours like 00:00–00:59, 02:14–18:00, 10:00–16:46, and prices that do
not join the sessions around them (NIFTY 2021-09-25 closes 19,145 between two 17,853 sessions; RELIANCE 2021-08-07
closes 1,167.85 between ~945 and 941). The real list is in `backtest-s3/calendar-s3.js`.

They entered the published studies: 30 ORB trades (2021-11-13, 2021-11-20) and 23 squeeze events; their bars also
feed the EMA/ATR state that core.js carries into the next real session. Measured effect — same frozen rules, same
seed and 1,000 random sims, only the mock dates dropped (`S3_DROP_MOCK=1`):

| Study (window) | Row | n | PF after costs | random pct | DSR | Walk-forward OOS PF | Verdict |
|---|---|---|---|---|---|---|---|
| ORB+EMA index interim (NIFTY 2017-04 →, others 2021/22 → 2026-10-12) | ORB3-A | 8,170 → 8,165 | 0.966 → 0.968 | 100 → 100 | 0.006 → 0.007 | 0.976 → 0.980 (n 6,154 → 6,148) | NO EDGE, unchanged |
| | ORB30-B | 4,877 → 4,874 | 0.812 → 0.815 | 96.1 → 95.6 | 0.000 → 0.000 | | NO EDGE, unchanged |
| Squeeze A (5 indices 2017 →) | SQZ-5 index | 7,887 → 7,874 | 1.028 → 1.031 | 100 → 100 | 0.687 → 0.729 | 0.961 → 0.964 (n 7,655 → 7,641) | NO EDGE, unchanged |
| | SQZ-5 live3 | 5,312 → 5,305 | 1.054 → 1.058 | 100 → 99.9 | 0.854 → 0.878 | | NO EDGE, unchanged (DSR < 0.95) |
| H2 open drive (index) | H2-0.5 index | 565 → 565 | 1.036 → 1.036 | 71 → 68.9 | 0.658 → 0.658 | 0.997 → 0.997 | NO EDGE, unchanged |

All other rows move by ≤ 0.004 PF (`data-s3/out/*-nomock/result.json`). No verdict changes. The final run
(`backtest-s3/final.js`) now runs the audit first and repeats run.js + squeeze A/B with `S3_DROP_MOCK=1` as its last
three steps, so the closing report carries both numbers.

## 4. Stocks: unadjusted splits / bonuses (MEASURED, effect not yet measured)

Dhan stock 1-min prices are NOT adjusted. 16 overnight gaps ≥ 15 % between sessions ≤ 7 days apart; 11 sit at a usual
split/bonus ratio (TCS 2018-05-31 0.494, INFY 2018-09-04 0.503, HDFCBANK 2019-09-19 0.503, HCLTECH 2019-12-05 0.501,
M&M 2017-12-21 0.500, YESBANK 2017-09-21 0.200, LT / HINDPETRO 2017-07 0.667 = 8 true splits/bonuses). The other 3
"usual ratio" rows are not splits: RELIANCE and TATAMOTORS 2021-08-09 (0.80) have the mock Saturday 2021-08-07 as their
previous session (§3), and YESBANK 2020-07-23 (0.80) is the FPO. TATAMOTORS 2025-10-14 0.60 is the demerger. core.js carries EMA 9…200 (3-min) and ATR across days, so a split day and ~1–2 sessions after it see EMAs
far from price. Count: ~8 events so far × ~3 sessions of ~250,000 stock sessions → expected effect far below the noise, but
it is MEASURED only after the stock run: T190 should report the stock result with and without the 3 sessions from each
true split gap (a sensitivity, not a rule change).

## 5. Data holes (fetch still running)

12 holes > 7 calendar days in 10 stock symbols (e.g. COALINDIA 2018-01-01 → 2022-12-15, HEROMOTOCO 2021-12-31 →
2025-12-15). They start at the fetch window edges (12-15 / 01-01), so they are windows the chain has not fetched yet
(its order is by symbol and era), not Dhan gaps. Re-run `node backtest-s3/audit-data.js` after the night; any hole left
then is a real Dhan gap and is listed in the T190 report.

## Grades

Verified: §1 counts, §2 consumer check + identical re-run, §3 mock list + sensitivity numbers, §4 gap list.
Estimated: §4 effect size (not run). Unknown: weekday mock data (cannot be told apart by date).
