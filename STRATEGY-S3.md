# STRATEGY-S3 v1 — ORB + High/Low map + EMA 9/15/21/50/200 on 3-minute candles

**Status: FROZEN v1 (2026-10-13 02:45 IST), before any test was run.** Owner answers of 2026-10-13 02:3x included.
The SHA-1 of this file is written into every result file. A rule change = a new version (v2) and a new full run,
never an edit of v1. Items marked *S3 decision* are where the owner text left a detail open; they were fixed here,
before testing, and are listed in §11.

## 1. Data

| Layer | Source | Span |
|---|---|---|
| Index 1-min | Dhan intraday (`data-s3/min1/<IDX>/`, 2017-01 → 2025-08) + `bt-data/<idx>-1min.json` (2025-09 → 2026-10) | mid-2017 → 2026-10 |
| Stock 1-min | Dhan intraday (`data-s3/min1/<SYM>/`), for the years the stock is in the universe (from Dec 15 of the year before) | mid-2017 → 2026-10 |
| Index daily, India VIX daily | Dhan historical (`data-s3/daily/`) | 2006 (VIX 2007) → |
| Stock daily | NSE cash bhavcopy `bt-data/bhav-equity` | 2014-09 → |
| Expiries | NSE F&O bhavcopy (`bt-data/bhav-multi` indices, `bt-data/bhav-stocks` stocks): nearest listed expiry per day | 2014-09 → |
| Option premiums 1-min | Dhan rollingoption, only for days with a trade | ~2020-Q3 → |
| Index futures 1-min (VWAP) | Dhan intraday by contract — **live contracts only** (an expired future returns 0 bars, measured 2026-10-13) | ≈ last weeks only |

A18 = no: no paid data; 2014-2017 not tested.

## 2. Universe

- Indices: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX (each from its first Dhan 1-min day).
- Stocks of year Y: the 50 stocks with the highest **median daily cash turnover in Y−1**, among stocks with futures OI
  on the last session of Y−1 (`backtest-s3/universe.js`, no look-ahead). Stocks with no Dhan id today (merged /
  delisted, e.g. HDFC 2017-2023) cannot be fetched → counted as a survivorship gap in the report.

## 3. Bars

3-min bars from 1-min, buckets aligned to 09:15 (bucket k starts 09:15 + 3k). A bucket with fewer than 3 minutes is
kept and counted. Nothing is invented: a missing minute stays missing. Equity minutes end 15:14 from Aug 2026.

## 4. Levels (the High/Low map)

| Level | Definition | Known at |
|---|---|---|
| ORB high / low | high / low of the first L minutes, L ∈ {3, 15, 30} | end of the range |
| Prev-day H / L / C | previous trading day's daily bar (indices: Dhan daily; stocks: bhavcopy) | 09:15 |
| Prev-week H / L | last completed Mon–Fri week | 09:15 |
| CPR | P = (H+L+C)/3, BC = (H+L)/2, TC = 2P − BC, from the previous day | 09:15 |
| Session VWAP | stocks: Σ(typical × volume)/Σ volume of the stock from 09:15. **Indices: near-month FUTURES price + volume of that day; roll to the next month on the expiry day itself.** No futures data → the VWAP condition is skipped that day and the day is flagged "VWAP n/a" (counted). | each bar |

Mapped levels used for the target and the distance check = {prev-day H, L, C; prev-week H, L; CPR P, BC, TC}.

## 5. Indicators

- EMA 9, 15, 21, 50, 200 on 3-min closes; α = 2/(n+1); seeded with the SMA of the first n closes; carried across
  days; no signal before 600 bars of history.
- ATR(14) on 3-min bars, Wilder smoothing, carried across days.
- Daily (regimes only): EMA 200 of NIFTY closes; ADX(14) (Wilder) of the instrument; all taken from the PREVIOUS day.

## 6. Entries

LONG (CALL), evaluated on each CLOSED 3-min bar after the opening range:
1. close > ORB high; 2. EMA 9 > 15 > 21 > 50; 3. close > EMA 200; 4. close > VWAP (indices: futures close > futures
VWAP; skipped and flagged when n/a); 5. the nearest mapped level ABOVE the close is ≥ 1 × ATR(14) away (no level
above → passes, flagged).
SHORT (PUT): the exact mirror.

Variants (the only ones tested): ORB L = 3 / 15 / 30 min × entry
- **A breakout-close**: enter at the open of the bar after the signal bar.
- **B retest**: after a signal, the first later bar whose low ≤ ORB high and close > ORB high (long; mirror for short)
  → enter at the next bar's open. A close back inside past the other ORB side cancels the setup. *S3 decision.*

Limits: one trade per side per instrument per day; one open position at a time per instrument (*S3 decision*);
**no entry after 14:30** (entry bar start ≤ 14:30).

## 7. Exits

Underlying (all years), R = |entry − SL|:
- SL = the other side of the ORB or 1.5 × ATR(14) from the entry, whichever is CLOSER to the entry. SL on the wrong
  side of the entry (gap) → no trade, counted.
- Target = the nearest mapped level beyond the entry in the trade direction; none → 2R.
- Trail: exit at the close of the first 3-min bar that closes beyond EMA 21 against the trade.
- Square-off 15:15 at the open of the 15:15 bar (stocks with the 15:15 cut: the last bar's close, counted).
- Inside a bar: SL and target both touched → SL first. A bar opening beyond SL/target fills at its open.

Options (years with real premiums): ATM CE (long) / ATM PE (short) at entry, nearest expiry listed in that day's
bhavcopy, the SAME strike held; SL −30 %, book half at +40 %, target +60 %, square-off 15:15; no new rule.

## 8. Costs

- Slippage: index 1 point per side, stocks 2 ticks per side (tick from the Dhan scrip master), options half the
  measured spread per side, or 1 % of premium per side without spread history.
- Charges: `charges.js` (read-only import). It is an OPTIONS premium schedule, so it is applied to option trades
  only. Underlying-only results carry slippage only and are labelled UNDERLYING ONLY (*S3 decision*: applying an
  option schedule to an index level would be a made-up cost).

## 9. Regimes (tags per trade day, previous-day values, no look-ahead)

- Trend: NIFTY close vs daily EMA 200 → BULL / BEAR.
- Strength: instrument daily ADX(14) → TRENDING (> 25) / RANGE (< 20) / MIXED.
- Volatility: India VIX previous close → LOW (< 13) / NORMAL (13–20) / HIGH (> 20).
- Expiry era: from the bhavcopy expiry calendar of the instrument: weekly/monthly + expiry weekday (captures the
  weekly index expiries, the Nov-2024 cut for BANKNIFTY/FINNIFTY/MIDCPNIFTY, the Sep-2025 Tuesday move). SENSEX is
  not in the NSE bhavcopy → era UNKNOWN (*S3 decision*: no rule from memory).
- Special days (tag only): expiry day; result day (stocks, `bt-data/results-move-history.json` reaction session);
  Union Budget days 2017-02-01, 2018-02-01, 2019-02-01, 2019-07-05, 2020-02-01, 2021-02-01, 2022-02-01,
  2023-02-01, 2024-02-01, 2024-07-23, 2025-02-01, 2026-02-01. RBI policy days: not tagged (no source on disk).

## 10. Test method

- Trials: 6 variants × 2 groups (index, stocks) = 12, all recorded.
- Walk-forward: for each test year Y (2020 →), the variant with the best PF over Y−3 … Y−1 (per group, n ≥ 30)
  is applied to Y. Only out-of-sample years are reported for the walk-forward line; every variant is also shown
  per year (nothing is fitted, so those are out-of-sample by construction).
- Random baseline: 1,000 simulations; each trade replaced by a trade on a random day of the same year, same
  instrument, same side, same entry time of day, the same exit rules and costs. pct = percentile of the real PF;
  beats random = PF > p95.
- Deflated Sharpe (per-trade R, trials = 6 per group) and a PBO estimate (share of test years where the train-best
  variant is below the median variant out-of-sample).
- Decision PROMISING = PF after costs ≥ 1.3 AND n ≥ 100 AND PF > p95 random AND positive in ≥ 70 % of test years.
  Otherwise NOT PROMISING (or "—" when n < 30). PROMISING → MAILBOX to S1 with the exact rules (INFO_ONLY tracking).

## 11. S3 decisions fixed before testing (owner may override → v2)

1. Retest cancel rule (§6 B). 2. One open position at a time per instrument. 3. charges.js on options only.
4. SENSEX expiry era UNKNOWN. 5. Walk-forward = variant selection on 3 train years. 6. Stats in R for underlying
(fixed-risk sizing, so instruments of different price are comparable); options in ₹ on ₹25,000 per trade.
