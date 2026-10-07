# 188 — The Greek buy search over twelve years: still nothing

Date: 2026-10-07 · Tool: `bt-greek-buy-12y.js` · Follows docs/187 · Verdict: **no buy signal** · Orders: none.

Owner: *"last 12 year no data sathe check karo"* — check it against the last twelve years.

## 1. What twelve years exists

| | |
|---|---|
| source | `bt-data/bhav-multi` — NSE F&O bhavcopy, the same files as docs/182 |
| span | 2,965 trading days, **2014-09-01 → 2026-09-24** |
| instruments | **INDEX options only** — NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY |
| resolution | one row per contract per **day** — close, OI, volume, underlying |
| not in it | intraday prices, bid/ask, IV |

So, unlike docs/187 (stock options, 14 days, intraday, real bid/ask):
- **IV is implied** from each traded close by Black-Scholes (solver checked: round-trip error
  ~1e-15; below intrinsic → no IV), and every Greek from it.
- **Costs are assumed** — run at 0.5%, 1%, 2% of premium per round trip. The main test is
  cost-free (mid), as in docs/187 §5.
- **Holding periods** are 1, 2, 5 sessions and to expiry.
- **Only traded rows.** A zero-volume close can be years stale — a 2018 BANKNIFTY 24900 CE
  shows a close of 1,969.35 beside a settlement of 2,933.90.

**15,930 ATM buys**, 16 parameters (IV, IV rank vs prior 252 days, IV − 20-day realised vol,
delta, gamma, theta, vega, required move, days to expiry, 1/5/20-day momentum signed in the
leg's favour, OI change, volume vs 20-day average, PCR, weekday). Train **2014-09 → 2021-08**,
test **2021-09 → 2026-09**. 576 rules × 2 sides × 4 holding periods = **4,608 trials**.

## 2. Baseline — buy every ATM option at the close

| | 2014–21, mid | 2021–26, mid | 2021–26 after 1% |
|---|---|---|---|
| CE 1 day | +1.99% | −0.25% | −1.25% |
| CE to expiry | **+10.29%** | **−7.39%** | −8.39% |
| PE 1 day | −3.57% | −2.23% | −3.23% |
| PE to expiry | −2.29% | +1.21% | +0.21% |

Buying calls to expiry "worked" in 2014–21 (a long bull market) and failed in 2021–26. The
sign follows the regime, which is exactly why every rule below is judged as EXCESS over this
baseline on the same day.

## 3. The search

Of the 25 best rules on 2014–21 (by excess Sharpe), on 2021–26:

| | |
|---|---|
| beat buying every ATM option, same side, same day | 9 |
| passed the deflated Sharpe at 95% after 4,608 trials | **0** |
| made money after a 0.5% / 1% / 2% cost | 0 / 0 / 0 |

Most training winners reversed. One family looked different: *buy the ATM put, expiry ≥ 9
days away, after the index has FALLEN 1.2%+ over five sessions, hold to expiry* — positive
excess in both halves (+14% train, +15–22% test, per day-basket), deflated Sharpe only 6%.

## 4. That family, counted honestly

A position held to expiry, entered on consecutive days, is the **same bet** on the same expiry
counted once per day. A crash expiry that fires the rule on ten days is ten "wins". Counted
once per distinct expiry:

| | trade-days | distinct expiries | expiries won | mean per expiry | median |
|---|---|---|---|---|---|
| 2014–21 | 285 | 60 | 18 | **−10.8%** | **−100%** |
| 2021–26 | 229 | 58 | 14 | **−24.3%** | **−100%** |

It loses in both periods; most of the puts expire worthless. The positive day-basket figure was
a few crash expiries counted many times. The deflated Sharpe had already refused it; this says
why.

**A limitation of the search itself, stated:** the 5-session and to-expiry holding periods
overlap across consecutive entry days, and the day-basket unit does not remove that. This
makes the search *lenient*: overlap inflates apparent consistency. A stricter unit (one bet per
expiry) can only lower the results — and nothing passed even the lenient one.

## 5. Verdict, graded

| claim | grade |
|---|---|
| No Greek or other parameter picked better index-option buys out of sample, 2014–2026 | **Measured** — 4,608 trials, 0 pass; 1,329+ expiries of data |
| Same on stock options, 14 days | **Measured** — docs/187, 5,168 trials, 0 pass at mid |
| Option-buying returns follow the market regime, not the Greeks | **Measured** — CE-to-expiry +10.3% (2014–21) vs −7.4% (2021–26) |
| The "fell 5 days → buy put" family | **Measured negative** — −10.8% / −24.3% per expiry |
| Greeks describe how an option reacts, not where the market goes | **Theory**, consistent with all of the above |

Two independent tests — different instruments, different decades, different resolutions —
give the same answer.

## 6. Not done, and what it would take

**Twelve years of STOCK options.** The bhavcopy zips already downloaded for docs/182 contain
every stock option too, but only index rows were kept. Rebuilding stock options means
re-downloading the same ~2,965 daily files (~1 MB each, ~45–60 minutes) and keeping near-ATM
OPTSTK rows, with the near-month stock FUTURE as the underlying for the years before 2024-07
(the legacy files carry no underlying for stocks). Feasible; not started without being asked,
given two negative results already.
