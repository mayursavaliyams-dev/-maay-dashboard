# 189 — The Greek buy search on twelve years of STOCK options: nothing, and a bug found on the way

Date: 2026-10-08 · Tools: `bt-bhav-stocks.js`, `bt-greek-buy-12y-stocks.js` · Follows docs/187, 188 · Verdict: **no buy signal**

The third test of one question — does any Greek or other parameter pick option BUYS that
beat buying every ATM option, on years the search never saw?

## 1. Data

`bt-bhav-stocks.js` re-downloaded NSE's F&O bhavcopy and kept stock options: two nearest
expiries, strikes within ±10%, volume kept. **2,983 trading days (2014-09-01 → 2026-10-07),
373 stocks** (every stock that was in F&O at some point), 1.3 crore rows, 0 download errors.
Before 2024-07 the files carry no stock price, so the near-month stock FUTURE is the
underlying (Black-76: spot = F·e^(−rT)).

**996,944 ATM buys** (traded closes only, IV solved), 16 parameters, 4,608 trials. Every unit is
non-overlapping — 1-day entries daily, 2-day every 2nd day, 5-day every 5th day, to-expiry one
basket per expiry — the lesson of docs/188 §4.

## 2. A bug, found because one number was too good

The first run said *buy every ATM stock put to expiry: +18.9% (2014–21), +22.1% (2021–26)*, and
calls −20%. A one-sided anomaly that size is not a market; it is usually a defect.

It was. Spot was computed as F·e^(−rT) with **T = time to the next OPTION expiry**. On an expiry
day the nearest future is the one expiring that day — its close IS the spot — but it was still
discounted by a month: **~0.5% too low** (RELIANCE 2018-09-27: 1,246.4 instead of 1,252.6; that
day's 1240 CE closed at 11.30, which only ~1,252 explains). Against an ATM premium of ~3% of spot
that is ~15% of the premium, in the put's favour, in every legacy-era expiry.

(Checking against the exchange's settlement column did not work: for options it is 0 in the
legacy files, and in UDiFF files on expiry day it is the underlying's final settlement price,
which matches the underlying column — so the UDiFF years were never affected.)

Fixed — discount by the FUTURE's own time (0 on its expiry day). After the fix:

| buy every ATM, hold to expiry | before | **after** |
|---|---|---|
| puts, 2014–21 | +18.9% | **+5.9%** |
| puts, 2021–26 | +22.1% | **+14.6%** |
| calls, 2021–26 | −19.0% | **−13.7%** |

## 3. The search

Of the 25 best rules on 2014–21, on 2021–26: all 25 beat the baseline (mostly CE-to-expiry rules
that **lose less** than buying every call), **0 passed the deflated Sharpe at 95%** (best 93%),
**0 made money after a 2%, 4% or 6% round-trip cost** — every top CE rule is negative in raw terms.

## 4. "Buy every stock put" — insurance, not a signal

Across all twelve years, one basket per expiry, no costs:

| | puts | calls |
|---|---|---|
| expiries | 145 | 145 |
| mean | +9.5% | **−11.5%** |
| **median** | **−16.0%** | −17.0% |
| won | 60 / 145 | 58 / 145 |
| t-stat | 1.45 (not significant) | **−2.71** (significant loss) |

The put average is five crashes: 2020-03-26 (COVID) +323%, 2022-02-24 (Ukraine) +296%,
2018-09-27 (IL&FS) +214%, 2014-09-25 +178%, 2026-03-30 +172%. **Without those five the mean is
+1.4%** — and a stock option's spread alone is ~4%. Most months it loses; once in a while a
crash pays. That is what insurance looks like. Calls lose, and that loss *is* significant.

## 5. Three tests, one answer

| | data | trials | pass |
|---|---|---|---|
| docs/187 | stock options, 14 days, intraday, real bid/ask | 5,168 | 0 |
| docs/188 | index options, 12 years, daily | 4,608 | 0 |
| **this** | **stock options, 12 years, daily** | **4,608** | **0** |

Greeks describe how an option reacts; they do not say where the market goes. Option buying
follows the market regime — and pays the spread and theta while it waits. The platform's
measured edge remains on the selling side (docs/182).

## 6. Re-running

```
node bt-bhav-stocks.js 2014-09-01            # resumes; cached days are skipped
node --max-old-space-size=12288 bt-greek-buy-12y-stocks.js
GB_DUMP_BASELINE=1 node --max-old-space-size=12288 bt-greek-buy-12y-stocks.js   # + per-expiry baseline
```
