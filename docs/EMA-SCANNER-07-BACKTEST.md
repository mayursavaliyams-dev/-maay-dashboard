# EMA 9/21 scanner — Backtest 1 (2026-09-26)

**Tool:** `tools/ema-scanner-backtest.js`. It uses the same engine as the live page: candles → indicators → cross → score → gates.

**Results workbook:** `data/ema-scanner/backtest/EMA_Backtest_26Sep2026.xlsx`. It has three sheets:
- Summary, built with formulas
- all 61,988 crosses
- an option-hurdle estimate

## Data

- **Source:** Yahoo Finance via yfinance, fetched 2026-09-26 07:45 IST.
  - The Dhan token lives on the PC and this session cannot reach it. The same tool runs on Dhan data with `--dhan --days 60`.
- **Symbols:** 212 — NSE `fo_mktlots` (210 stocks) plus NIFTY and BANKNIFTY.
- **Periods:**
  - 5m and 15m: 2026-07-06 → 2026-09-25, 59 sessions.
  - 3m: 2026-09-17 → 2026-09-25, 7 sessions. Yahoo only serves 1-min data for 7 days.
- **Sanity checks:**
  - The last 5-min close equals the daily close (RELIANCE 1226.0, NIFTY 23140.5).
  - Yahoo's equity series also ends at 15:10–15:15, the same as Dhan.
- **Market during the test:** NIFTY went from 24,430 to 23,140 (−5.3%), a falling market.

## Checks on the backtest itself

- **Cross detection vs an independent pandas EMA** (SMA seed) on 6 symbols: 1,161 crosses, **0 differences**.
- **One hold result recomputed by hand:** RELIANCE 15m, 2026-07-16 09:30 UP, entry 1307.90, exit 1302.20 = −0.436%. The tool gave the same.
- **Summary sheet:** its formulas recalculate to the same numbers as the tool's JSON.

## What was measured (underlying price, not option premium)

**Hold:** enter at the next bar's open, and exit at:
- the next open after the opposite cross, or
- the 15:15 square-off.

No charges, slippage or theta are included, so these numbers flatter any option result.

### Results

| TF | State | Crosses | Hold avg % | Hit % | PF | 95% CI of avg (bootstrap) |
|---|---|---|---|---|---|---|
| 15m | ELIGIBLE | 3,109 | **+0.065** | 48.2 | **1.21** | +0.029 … +0.100 |
| 15m | all crosses | 12,576 | +0.025 | 41.5 | 1.09 | +0.010 … +0.039 |
| 15m | BLOCKED | 8,971 | +0.011 | 38.9 | 1.04 | — |
| 5m | ELIGIBLE | 5,003 | **+0.032** | 38.9 | 1.14 | +0.013 … +0.053 |
| 5m | all crosses | 39,212 | +0.006 | 33.1 | 1.03 | +0.000 … +0.013 |
| 3m | ELIGIBLE | 704 | **−0.036** | 31.3 | 0.81 | 7 days only |
| 3m | all crosses | 7,966 | −0.015 | 29.6 | 0.90 | — |

### Findings

1. **The gates help.** On 5m and 15m, ELIGIBLE beats both "all crosses" and BLOCKED. The filter removes worse trades.
2. **The edge is small.** +0.065% on the underlying is about ₹0.8 on a ₹1,300 stock.
3. **Not stable.** 15m ELIGIBLE by month:
   - Jul +0.056 (CI crosses 0)
   - Aug +0.025 (CI crosses 0)
   - Sep +0.120
4. **Direction bias from the market.** PE +0.103 vs CE +0.031 (15m). This matches a falling market and is not proof of skill.
5. **The score does not rank well.** 15m by score bucket:
   - 60–70: +0.053
   - 70–80: +0.047
   - 80–90: +0.109
   - 90–100: +0.037

   A higher score is not reliably better.
6. **3-minute loses** on the 7 days available.
7. **Moves right after a cross are negative.** move3 is below 0 for all crosses on every timeframe, meaning short-term mean reversion.
8. **Which gates block most (15m):** crossGap 6,246, whipsaw 3,447, adxFloor 2,492, time 1,759.

## Option hurdle (અંદાજ — assumptions in the workbook)

These assumptions are blue inputs in the workbook:
- IV 30%
- 12 days to expiry
- delta 0.5
- 2% of premium lost to spread and charges
- ¼-day hold

**Result:** the underlying must move about **0.13%** just to break even. 15m ELIGIBLE averages **0.065%**, so the estimated option result is **negative (about −0.07% of spot per trade)**. This agrees with the repo's own measurement: directional option buying PF 0.94.

## Honest limits

- The ban list and results-day gates cannot be known for past days, so they ran in warn mode.
- There is no option history for expired contracts, so option P&L is only estimated from the hurdle.
- 59 sessions in one market regime (falling) is not enough to call anything an edge.
- The paper book's max-5-open and one-per-symbol limits were not applied. Every signal was counted.

## What would move this forward

1. **Run the same tool on Dhan data from the PC:**
   ```
   node tools/ema-scanner-backtest.js --dhan --days 60 --out data/ema-scanner/backtest
   ```
2. **Let the live paper book collect real bid/ask fills** for 4–6 weeks. That is the only true option measurement.
3. **Candidate change to test next, not applied:** 15m only, with 3m switched off. This is a hypothesis to test, not a proven improvement.
