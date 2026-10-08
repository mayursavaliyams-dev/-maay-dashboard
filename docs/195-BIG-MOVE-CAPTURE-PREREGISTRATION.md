# 195 — Big-move capture: pre-registration of routes A-E

Written 2026-10-08 15:25 IST, **before any result of these routes was computed**. Plan: docs/194. Results: docs/196.
Data and conventions are those of docs/191-193 (returns with the detected corporate-action factor, F&O universe as
it was each day, weekday Muhurat sessions and 2021-03-30 removed, option legs priced only with ≥25 contracts).

## Common rules

- Train 2014-09-01 → 2020-12-31, test 2021-01-01 → 2026-10-07 (routes A, C). Route B: the period its 1-minute data
  covers, split first 50% / last 50% by date. Thresholds are fixed here or fitted on train only.
- Costs, round trip: **options 4%** of entry premium (2% and 6% shown); **futures 0.10%** of notional (0.05% and
  0.20% shown). Option prices are bhavcopy prints (open/close of the contract); entry at a t+1 OPEN print, never at a
  close the signal needed the evening file to compute.
- Units: one trade per stock per day per route; overlapping multi-day holds are reported per entry day AND per
  non-overlapping block.
- Statistics: circular moving-block bootstrap over days, blocks of 5 and 20 days, 2,000 resamples, seeded; deflated
  Sharpe on the per-day series with every variant evaluated counted as a trial.
- **Pass** (per route, on test): mean net of the base cost > 0; both block CIs above 0; positive in a majority of
  test years; deflated Sharpe ≥ 0.95. Anything else is FAIL. A pass then goes to independent reviewers (step 8).

## Route C — after results (`bt-results-gap.js`)

Event: the first trading session D after a results board meeting (board-meetings.json, strict join: announced by
15:30 on D−1 is NOT required here because D is after the meeting; meeting cancelled before it = excluded; covered
months only). Gap g = open(D)/close(D−1)·F − 1.
- C1 continuation: if |g| ≥ 2%, take the FUTURE in the gap direction at the open of D, exit at the close of D.
- C2 reversal: same trigger, opposite direction.
- C3/C4: the same with the ATM option of the gap direction (C3) / opposite (C4) of the near expiry, open print →
  close print of D.
Only one of C1/C2 can pass sensibly; both are reported, both count as trials.

## Route A — cheap option + strong signal (`bt-cheap-signal.js`)

Signal at the close of t (features of docs/191 §4, as computed in bt-premove.js): any of option OI change % top
decile, roll-neutral futures volume ratio top decile, stock volume ratio top decile, range ratio top decile, results
meeting on t+1 (strict). Cheap = the stock's own ATM IV percentile rank over its past 252 days ≤ 50%.
- A1: buy the ATM straddle at the t+1 open, sell at the t+1 close.
- A2: same, sell at the t+2 close. A3: sell at the t+5 close (or the last session before expiry if earlier).
- A4: direction from the day's return sign: buy the ATM CALL if r(t) > 0 else the PUT, t+1 open → t+1 close.
Control: the same signal with IV rank > 50% (the expensive half), and all stocks.

## Route D — cost filter (`bt-spread-map.js`)

From `data/stock-options/` (live bid/ask snapshots): per stock, the median ATM CE and PE quoted spread
(ask−bid)/mid across snapshots between 09:30 and 15:15. Tradable = median ≤ 1.0% on ≥ 80% of sessions. Output: the
list and the distribution. Routes A and C are re-reported on tradable names (descriptive, not a new trial).

## Route B — catch the move once it starts (`bt-opening-drive.js`)

Data: Dhan 1-minute stock bars for the 100 F&O stocks with the highest median turnover, latest ~12 months, fetched
only after 15:35 IST. Signal at 09:45: |close(09:44)/open(09:15) − 1| ≥ 1.5% and volume 09:15-09:44 ≥ 2× the stock's
own median for that window over the prior 20 sessions. Direction = the sign of that move.
- B1: FUTURE-equivalent (stock price) entry at the 09:45 bar open, stop at the 09:15-09:44 range's opposite end,
  exit at 15:15. B2: same without the stop.
- B3: the ATM option of that direction, priced by Black-Scholes from the stock path with the previous evening's ATM
  IV held constant (an approximation, labelled; no expired-option intraday data exists), option cost 4%.
Variants 1.0% / 2.0% thresholds are reported as sensitivity, not gated.

## Route E — index big moves

Read the gamma-blast (v1, v2) paper ledgers as they stand: n, win rate, net P&L, per expiry. Fewer than 30 expiries →
"not answerable yet". No new rule is fitted.
