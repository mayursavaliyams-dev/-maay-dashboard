# EMA 9/21 — 12-year stock option backtest (2014-09 → 2026-09)

**Workbook:** `data/ema-scanner/backtest/EMA_StockOption_12Y_Backtest.xlsx`. It has four sheets:
- Summary, built with formulas
- Year by year
- 14,298 trades
- Method

**Scripts:** `tools/ema-scanner-backtest-daily.js` (signals) and `tools/ema-scanner-12y/*.py` (bhavcopy download, option simulation, analysis).

## Why daily, not 3/5/15-minute

Stock option intraday prices for 12 years do not exist in any source this bot can read:
- Dhan's minute history starts in 2017.
- Dhan keeps option history only for live contracts (docs/184).

What does exist for every day since 2011 is **NSE's F&O bhavcopy**, which has each contract's open, high, low and close. So this backtest uses the same EMA 9/21 idea on **daily** bars, priced with **real stock option prices**.

## Data

| Part | Source | Coverage |
|---|---|---|
| Signals | Yahoo daily, 210 current F&O stocks, EMAs from `ema-scanner/indicators.js` | 22,984 crosses since 2014-09 |
| Option prices | NSE F&O bhavcopy, legacy + UDiFF | **2,976 trading days**, about 246 a year, 0 download errors |
| Strike reference | near-month FUTSTK close from the same bhavcopy | — |

## Rules

1. **Signal:** a daily close where EMA9 crosses EMA21. UP → CE, DOWN → PE.
2. **Contract:** the ATM strike (nearest to the future's close on the signal day), on the nearest monthly expiry with at least 7 days left.
3. **Entry:** the next day's **open**. It is skipped when:
   - the contract did not trade, or
   - the open is outside 0.5×–2× of the previous close (a bad print), or
   - the premium is below 0.2% of spot.
4. **Exits, three variants:**
   - **A:** at the open after the opposite cross, or at expiry for **intrinsic value** (from the future's final settlement).
   - **B:** at most 5 trading days.
   - **C:** SL −30% / target +60% on premium, checked against each day's low/high (SL first when both hit on the same day).
5. **Cost:** 2.5% of premium round trip (assumed, since bhavcopy has no bid/ask). The cost is an input cell in the workbook.

## Results

| Variant | Trades | Avg per trade, gross | Avg, net of 2.5% | Hit % | PF (gross) |
|---|---|---|---|---|---|
| A: reverse cross / expiry | 13,619 | −10.95% | **−13.45%** | 28.1 | 0.78 |
| B: max 5 days | 14,070 | −3.84% | **−6.34%** | 37.1 | 0.89 |
| C: SL30 / TGT60 | 14,258 | −1.60% | **−4.10%** | 31.5 | 0.92 |
| C, trend-filtered (ADX + EMA50 + Supertrend) | 2,325 | −3.89% | −6.39% | 29.0 | 0.82 |
| The same trades on the stock itself | 14,240 | +0.43% | — | 30.6 | 1.15 |

**Year by year, C net:** negative in **all 13 years**, from −1.3% (2022) to −7.1% (2015). A is negative in all 13 years. B is negative in 12 of 13; 2022 is +0.2%.

## What it means

1. The EMA 9/21 cross has a **small positive edge on the stock price** (+0.43% per trade, PF 1.15).
2. **Buying the option loses it:** theta, the long hold (about 23 days), whipsaws and costs eat the edge. That holds every year for 12 years.
3. **The trend filter made it worse, not better.**
4. This is consistent with the Backtest 1 option-hurdle estimate (docs/07) and with the repo's own measurement (directional option buying PF 0.94).

## Checks

- **One trade checked against NSE's original file:** RELIANCE 880 PE. The signal was 20-Feb-2015; entry at the 23-Feb open of 35 (previous close 30.8); the Feb expiry was skipped with 3 days left, so 26-Mar was used; SL hit on the 02-Mar low of 21.95. All values match NSE's original bhavcopy.
- **Two data bugs were found and fixed before the final run:**
  - Bhavcopy's "settle" price for an option on expiry day is the **underlying's** settlement, not the option's. It is now never used as an option price; expiry uses intrinsic value.
  - Splits and bonuses re-strike contracts. Those trades are now excluded instead of being priced against a wrong strike.

  Before the fixes, variant A showed a fake +1,217% average.
- **Workbook:** its formulas recalculate to the same numbers as the analysis script. 0 formula errors.

## Limits

- **Survivorship bias:** only today's 210 F&O stocks were used. 7,013 signals were skipped because the stock had no F&O on that day.
- **Fills:** there is no bid/ask, so 2.5% cost is an assumption. The SL/target fill on the daily low/high is optimistic.
- **Not the live scanner:** this is the daily version. The intraday 3/5/15 scanner cannot be tested with option prices before today. The live paper book is the only way.
- **Dhan run:** a 9-year intraday run on the underlying is possible from the PC:
  ```
  node tools/ema-scanner-backtest.js --dhan --from 2017-07-01 --cache data/ema-scanner/backtest/cache --out data/ema-scanner/backtest/dhan-9y
  ```
  It takes several hours on the chart lane and resumes from the cache.

## Addendum — other ways to trade the same signal in stock options

**Setup:** the same 12 years, signals and bhavcopy prices as above. The script is `tools/ema-scanner-12y/sim2.py`; the results are in the "Variants" sheet of the workbook.

- **Unit:** % of the stock price per trade, net of a 2.5% round trip on each leg's premium.
- **Exit:** whichever comes first:
  - the next open after the opposite cross
  - 5 trading days
  - expiry, at intrinsic value
- **Two-leg spreads:** P&L is bounded to their theoretical limits. 796 credit-spread trades and 825 debit-spread trades were clipped because of stale prices on one leg.

### Results

| Way | Trades | Avg % of spot | 95% CI | Hit % | PF | Worst | + years |
|---|---|---|---|---|---|---|---|
| ATM buy | 14,224 | −0.207 | −0.246…−0.165 | 34.5 | 0.80 | −17.5 | 1/13 |
| 1 ITM buy | 13,474 | −0.296 | — | 36.6 | 0.75 | — | 0/13 |
| 2 ITM buy | 12,156 | −0.396 | — | 37.3 | 0.70 | — | 0/13 |
| ATM buy, next month | 8,045 | −0.192 | — | 36.6 | 0.80 | — | 3/13 |
| Debit spread ATM / 1 OTM | 12,883 | −0.165 | — | 33.7 | 0.49 | −5.3 | 0/13 |
| Credit spread, opposite side | 12,064 | −0.108 | — | 44.2 | 0.60 | −7.2 | 0/13 |
| Sell ATM opposite side (naked) | 13,631 | **+0.086** | +0.048…+0.125 | 58.7 | 1.11 | **−18.2** | 9/13 |

### Control test: is the naked-sell result caused by the EMA signal?

It is not. Here is the result when the same days are traded **against** the signal:

| Way | Trades | Avg % of spot |
|---|---|---|
| Sell ATM PE after an UP cross (with the signal) | 6,819 | +0.163 |
| Sell ATM PE after a DOWN cross (**against** the signal) | 6,913 | **+0.237** |
| Sell ATM CE after a DOWN cross (with the signal) | 6,812 | +0.008 |
| Sell ATM CE after an UP cross (against the signal) | 7,311 | −0.130 |

Selling puts did better **against** the EMA signal than with it. So the naked-sell profit is:
- the put-selling premium, plus
- 12 years of mostly rising stocks,

and **not** the EMA 9/21 cross.

The tail is also severe. The worst single trade lost **18% of the stock price**; for a ₹5 lakh lot that is about ₹90,000. Naked selling also needs full margin, which this test does not account for.

**Conclusion for stock options:** none of the seven ways gives the EMA 9/21 cross a positive, signal-driven result over 12 years. Nothing in this test is a trading recommendation.
