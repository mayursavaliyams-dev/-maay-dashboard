# 12-Year OI-Signal Backtest — Frozen Protocol (2026-11-16)

Frozen BEFORE running. Tool: `tools/dr-oi-backtest-12y.py` (Python + DuckDB,
read-only over local data; 0 Dhan, 0 network, 0 bot). Output:
`outputs/dr-oi-backtest-12y/result.json` (+ printed table).

## 1. Data found (the "find the 12-year data" answer)

| Source | Span | What |
|---|---|---|
| `data-s3/lake/parquet/opt_daily/year=*` (S3 lake, NSE F&O bhavcopy UDiFF+legacy) | **2012-01-02 → 2026-10-08** | every option contract day: oi, chg_oi, premium open/close, underlying field |
| coverage per year (measured 2026-11-16): 2012 **251**, 2013 **137 (Jan–Jul only)**, 2014 **80 (Sep–Dec only)**, 2015 **248**, 2016 **247**, 2017 **185 (Dec missing)**, 2018 **246**, 2019 **80 (Sep–Dec only)**, 2020 **252**, 2021 **247**, 2022 **248**, 2023 **246**, 2024 **249**, 2025 **249**, 2026 **190 (→10-08)** |
| `data/events/events.db` price_daily (NSE official EOD) | 2014-09-01 → 2026-11-13 | underlying close (OFFICIAL_EOD, 377 symbols) |
| `bt-data/bhav-equity/` (eq-YYYYMMDD.csv.gz) | 2014-09-01 → 2026-11-13 | same NSE CM bhavcopy, 3,006 files |

So: **"last 12 years" = 2015-01-01 → 2026-10-08 is fully covered** (11.8 years of
OI days). 2012–2014 exist but partial (2013: H1 only, 2014: Sep–Dec only) →
reported separately as EXTENDED, never mixed into the main 12y window.
2017 (Dec missing) and 2019 (Jan–Aug missing) are IN the window but their day
counts are flagged in the result JSON; per-year hit-rates carry the sample size.

## 2. Signal (frozen)

Per stock-day D (OPTSTK rows, S3 opt_daily):
- `ce_chg%` = (Σ CE oi on D) vs (Σ CE oi on previous trading day D-1)
- `pe_chg%` = same for PE
- previous-day OI must exist, else day = NO_PREV_DATA (counted, excluded)
- CALL: ce_chg ≥ +X and pe_chg ≤ −X
- PUT:  pe_chg ≥ +X and ce_chg ≤ −X
- X tested at {5, 10, 25}

## 3. Outcomes (frozen)

- UNDERLYING layer: fwd5 = close[D+5 trading days] / close[D] − 1 (NSE official
  EOD). HIT = fwd5 > +1% (CALL) or < −1% (PUT); |fwd5| ≤ 1% = AMBIG;
  missing forward close = NO_FWD (excluded, counted).
- OPTION layer (same tool, separate block): ATM strike at D = strike nearest to
  underlying close that day (opt_daily `underlying` field; fallback = largest
  strike with CE oi>0 and PE oi>0 same day). Enter at D+1's option close
  (conservative: post-open), exit at D+5's option close of the SAME strike;
  pnl% = (exit−entry)/entry·100. If the strike is not listed on D+1 or D+5 →
  NO_CONTRACT (excluded, counted). Base-rate comparison = same procedure on
  random-eligible days with no OI signal (same period).
- No cost/SLIPPAGE model: premium gaps and theta are inside the measured
  premium move; this is an UPPER BOUND on executable P&L (enter at next day's
  close, not at open).

## 4. Base rates (frozen)

Same period, all stock-days with data: P(fwd5 > +1%), P(fwd5 < −1%),
P(|fwd5| ≤ 1%) → the lift of the signal is measured vs these.

## 5. Reporting (frozen)

Per year × threshold × direction: n, hits, hit%, Wilson95, base-rate for that
year, lift pp. Plus totals. Nothing silently dropped: every exclusion
(NO_PREV_DATA / NO_FWD / NO_CONTRACT / AMBIG) is counted and printed.

## 6. Integrity rules

- Survivorship: use only stock-days where the stock's OI row existed that day
  (membership on that day); a stock that left F&O mid-year is measured for its
  F&O days only. No re-listing fixes.
- 2017-Dec and 2019-Jan..Aug gaps: their per-year cells show smaller n — read
  them as partial, not full-year rates.
- Legacy (<2024-07) and UDiFF eras have different row schemas but opt_daily L1
  unifies them (S3 lake §3, seam verified: futstkBoth=181, lot 157/181 same).
- Pre-2014 underlying close unavailable → 2012–2014 excluded from the UNDERLYING
  layer (reported as NO_BASE in the extended block, not imputed).

## 7. Open

- Option-layer base rate uses the same strike rule on non-signal days — verify
  sample size before quoting.
- Expiry mix: OI summed across ALL listed expiries that day (nearest-month
  rolling is NOT separated) — labelled, not silently dropped.
