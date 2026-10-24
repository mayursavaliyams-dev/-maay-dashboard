# STRATEGY-S3-D1 v1 — "what comes before big moves" (discovery 2012–2019, confirm 2020–2026)

**Status: FROZEN v1 (2026-10-15 18:00 IST), written BEFORE any label, feature or lift was computed.** Owner order
2026-10-15 (MASTER PROMPT S3 Phase B). Scope (owner, 2026-10-15): NSE F&O **stocks** only; indices / VIX are context
features. SHA-1 of this file goes into every result; a change = v2 + new runs; every test is a trial in `reports/s3/TRIALS.md`.
*Reading* marks a detail the owner text left open, fixed here before any computation.

## 1. Universe and data

- Stock-days (sym, d) where the stock is in F&O on d (`fo_membership`, DATA-LAKE §4), 2012-01 → 2026-10. Stocks that
  later left F&O or were delisted are kept for their F&O days (survivorship).
- Prices: `cash_adjusted` (VERIFIED corporate actions only). A stock-day whose |close-to-close| ≥ 25 % is not explained
  by a verified action → label NULL (excluded), counted (*reading*: a fake split day must not become a BIG day).
- **Discovery = 2012-01-01 … 2019-12-31. Confirmation = 2020-01-01 … 2026-10-14** (never computed before the
  discovery list is frozen in the result file).

## 2. Labels (day d; future data — used only as the outcome)

ATR14 = Wilder ATR of the adjusted daily bars up to d−1.
| Label | Definition |
|---|---|
| BIG_UP | close(d) − close(d−1) ≥ 2.0 × ATR14 **or** (high − low ≥ 2.5 × ATR14 **and** close in the top 20 % of the day's range) |
| BIG_DOWN | the mirror (≤ −2.0 × ATR14, or range ≥ 2.5 × ATR14 with close in the bottom 20 %) |
| BIG | BIG_UP or BIG_DOWN |
| GAP3 | \|open(d) ÷ close(d−1) − 1\| ≥ 3 % (GAP3_UP / GAP3_DOWN by sign) |
| OPT2X | ATM CE (for up) / PE (for down) of the nearest expiry with ≥ 2 sessions left, strike nearest close(d−1): high(d) ≥ 2 × close(d−1) of that contract, contract traded on d−1. Daily bhavcopy → available 2012 → (*reading*: the owner wrote "2020+"; the daily file exists from 2012, so it is measured in both periods; intraday option data is not needed for a daily high). |

## 3. Features (known before d opens: values of d−1, or windows ending at d−1)

| # | Feature | Formula | Buckets |
|---|---|---|---|
| F1 | vol_ratio | volume(d−1) ÷ mean volume(d−21 … d−2) | quintiles* |
| F2 | deliv_pct | delivery % (d−1) | quintiles* |
| F3 | deliv_chg | deliv_pct(d−1) − mean deliv_pct(d−21 … d−2) | quintiles* |
| F4 | turnover_ratio | turnover(d−1) ÷ mean turnover(d−21 … d−2) | quintiles* |
| F5 | fut_oi_chg_pct | futures OI (all expiries) d−1 vs d−2 | quintiles* |
| F6 | oi_quadrant | sign of close change × sign of OI change on d−1 | LONG_BUILD / SHORT_COVER / SHORT_BUILD / LONG_UNWIND |
| F7 | pcr_oi | puts ÷ calls OI, nearest expiry, d−1 | quintiles* |
| F8 | pcr_oi_chg | pcr_oi(d−1) − pcr_oi(d−2) | quintiles* |
| F9 | ce_wall_dist | (max-OI CE strike above close − close) ÷ ATR14 | quintiles* |
| F10 | pe_wall_dist | (close − max-OI PE strike below close) ÷ ATR14 | quintiles* |
| F11 | straddle_pct | ATM straddle close ÷ close (d−1) (implied move) | quintiles* |
| F12–F14 | nr4, nr7, inside_day | narrowest range of 4 / 7 sessions; high ≤ prev high and low ≥ prev low (d−1) | yes / no |
| F15 | atr_contraction | mean TR(5) ÷ mean TR(20), d−1 | quintiles* |
| F16 | bb_width_pctile | BB(20, 2) width at d−1, percentile in its last 120 sessions | quintiles* |
| F17 | gap_count20 | sessions with \|gap\| ≥ 2 % in d−20 … d−1 | 0 / 1 / 2+ |
| F18 | dist_52w_high | close ÷ 252-session high − 1 | quintiles* |
| F19 | dist_52w_low | close ÷ 252-session low − 1 | quintiles* |
| F20–F22 | above_ema20 / ema50 / ema200 | close(d−1) vs its daily EMA | yes / no |
| F23 | vix_level | India VIX close d−1 | < 13 / 13–20 / > 20 |
| F24 | vix_chg | VIX d−1 ÷ d−2 − 1 | quintiles* |
| F25 | nifty_ret | NIFTY close-to-close d−1 | quintiles* (sector index history is not on disk → sector UNMEASURED, *reading*) |
| F26 | results_near | a results board meeting in d−3 … d+3 whose intimation `announcedAt` < d 09:15 | yes / no (2014-09 → only; earlier = NULL) |
| F27 | in_ban | the stock is in the ban list for trade date d (published the evening before) | yes / no |
| F28 | expiry_week | d is in the calendar week of the stock's monthly expiry | yes / no |

\* Quintile edges are computed ONCE on the discovery period (2012–2019, all stock-days) and frozen in the result file;
the confirmation period uses the same edges. NULL feature values are their own bucket "NULL" (reported, never tested).

## 4. Method

- Unit = stock-day. Base rate p0(label, period) = share of stock-days with the label.
- For every (feature, bucket, label) cell in DISCOVERY: n, hits, rate, lift = rate ÷ p0, Wilson 95 % CI → lift CI;
  two-sided binomial test vs p0 → p-value. **Benjamini–Hochberg FDR q = 0.05** across ALL discovery cells (every cell
  is a trial in TRIALS.md). Cells with n < 300 are reported but not tested.
- Direction: for BIG_UP / GAP3_UP / OPT2X-CE the feature is "+" when lift > 1; for BIG_DOWN / GAP3_DOWN / OPT2X-PE "−".
- Per regime (VIX band, NIFTY vs daily EMA 200) the same cells are shown — descriptive, not tested.
- **Confirm list = at most 10 cells**: BH-significant, lift > 1, ranked by the lower bound of the discovery lift CI
  (ties → larger n), at most 2 cells per feature. Frozen in the result file before the confirmation run.
- Confirmation (2020–2026): lift with a **date-cluster bootstrap 95 % CI** (resample whole dates, 1,000 draws, seed
  20261015) — stock-days of one date are not independent. Wilson CI also shown.
- **Use as**: FILTER = confirmation lift CI lower bound > 1 AND confirmation lift ≥ 1.5; CONTEXT = CI lower bound > 1
  and lift < 1.5; DROP = CI lower bound ≤ 1.
- Output `reports/s3/d1-discovery-<date>.md` (Gujarati, 8 sections): ranked table Feature | Bucket | Base rate | Lift
  discovery | Lift confirm | CI | Direction +/− | Use; plus "ideas for parameters" for Phase C (E7). CONFIRMED
  FILTER / CONTEXT cells → MAILBOX to S1 with the exact formulas.

## 5. Addendum A1 (2026-10-20 20:2x IST) — readings fixed BEFORE any label, feature value or lift was computed

v1 left these details open; they are fixed here before the first computation (as T205 did for SQUEEZE §E). Results
carry the SHA-1 of this file with the addendum. Measured data facts used (structure only, no label / outcome):
`cash_adjusted` has 3,656 dates 2012-01 → 2026-10-14; 11 `fo` days have no cash file (weekend special sessions
after 2014-08, bhav-equity has none); 4 cash days have no `fo` file (archive 404s). `cash_adjusted` holds open /
high / low / close / volume only; delivery % and turnover are in `cash_daily`.

| # | Item | Reading (fixed) |
|---|---|---|
| R1 | Session calendar, d−1 | Sessions = dates with ≥ 1 `cash_adjusted` row. d−1 = the previous session. Stock-day (sym, d) is in the universe when `fo_membership` AND `cash_adjusted` both have it. |
| R2 | Missing d−1 / segments | A stock's *segment* = a run of rows on consecutive sessions. No `cash_adjusted` row on d−1 (stock left and re-entered F&O — after 2014-08 cash holds F&O stocks only — or a one-day hole) → label and every feature NULL, counted as `no_prev`. Every window value (ATR14, EMA, BB, rolling means, 52-week) uses rows of the current segment only; fewer rows than it needs → NULL. (Replaces the "> 5 calendar days" idea in PROGRESS-S3 10-20 19:4x — exact instead of approximate.) |
| R3 | Window definitions | TR = max(H−L, \|H−C₋₁\|, \|L−C₋₁\|) from the 2nd segment row. ATR14 (Wilder) = mean of the first 14 TRs, then (ATR₋₁ × 13 + TR) ÷ 14. EMA N = SMA of the first N closes, then α = 2 ÷ (N+1); NULL before the N-th row. F1 / F3 / F4 means = the 20 rows d−21 … d−2. BB(20, 2) width = 4 σ (population) ÷ SMA20; F16 = share of the last 120 widths (incl. d−1) ≤ width(d−1). 52-week = the 252 rows ending d−1, high / low of daily HIGH / LOW. nr4 / nr7: range(d−1) ≤ every range of the last 4 / 7 rows. F17 gaps \|open ÷ C₋₁ − 1\| ≥ 2 % over rows d−20 … d−1. A zero denominator → NULL. |
| R4 | 25 % rule | On adjusted closes: \|close(d) ÷ close(d−1) − 1\| ≥ 25 % → every label NULL, counted `unexplained_25`. Features are not filtered. |
| R5 | Label details | Close position = (close − low) ÷ (high − low); top 20 % = ≥ 0.8, bottom = ≤ 0.2; high = low → range rule false. BIG_UP and BIG_DOWN may both be true (both → BIG once). GAP3 on adjusted open(d) ÷ adjusted close(d−1). |
| R6 | OPT2X | Expiry = the nearest option expiry E of the stock with E > d (d and ≥ 1 later session to E). Strike = nearest the **RAW** `cash_daily` close(d−1) (strikes are raw), among strikes of that type and expiry listed on d−1; ties → lower. Contract must have contracts > 0 and close > 0 on d−1 (else OPT2X NULL). Hit = high(d) ≥ 2 × close(d−1); no row / no trade on d → false (no print = no 2×). A VERIFIED corporate-action ex-date on d → OPT2X NULL (strikes re-priced that day). Labels OPT2X_CE, OPT2X_PE, OPT2X = either. |
| R7 | Tested labels | 9: BIG, BIG_UP, BIG_DOWN, GAP3, GAP3_UP, GAP3_DOWN, OPT2X, OPT2X_CE, OPT2X_PE. Direction column: BIG / GAP3 / OPT2X = "±"; the rest as §4. |
| R8 | Feature sources | F1 volume = `cash_adjusted` (÷ factor). F2 / F3 deliv_pct, F4 turnover = `cash_daily` (ratio / rupees, basis-free). F5 = `fut_summary.oi_sum`(d−1) ÷ oi_sum(d−2) − 1; NULL when either is missing or a VERIFIED ex-date is d−1. F6 = sign(adjusted close d−1 vs d−2) × sign(F5); a zero → NULL. F7 = `opt_summary.pcr_oi`(d−1). F8 = F7(d−1) − F7(d−2) only when both days use the same expiry, else NULL. F9 / F10 from `opt_daily` d−1, nearest expiry as `opt_summary`: max-OI CE strike with strike > RAW close (PE: strike < RAW close), OI > 0, ties → lower; distance = \|K − C_raw\| ÷ C_raw ÷ (ATR14 ÷ C_adj). F11 = `opt_summary.straddle_pct`(d−1). F23 / F24 = India VIX close on d−1 / d−2 (`data-s3/daily/INDIAVIX.json.gz` or the lake index table); F25 NIFTY the same way. F26 = sessions d−3 … d+3 (calendar days only beyond the last session); NULL before 2014-09. F27 = `fo_membership.in_ban` on d (NULL when that ban file is absent). F28 = the stock's next `monthly` expiry (`expiry_calendar`, ≥ d) is in d's ISO week. |
| R9 | Quintiles | Edges = 20 / 40 / 60 / 80 % quantiles (continuous) of all non-NULL discovery stock-days pooled; Q1 ≤ e1 < Q2 ≤ e2 … Q5 > e4; equal edges merge buckets (reported). |
| R10 | Order | Labels + features are computed for discovery 2012–2019 ONLY first; the confirmation period (2020-01-01 → 2026-10-14) is not computed until the discovery result file (edges + confirm list) is written and committed. |

## Erratum 2026-10-24 (addendum D2, frozen 13:0x before the 10-24 lake SHA check; measured numbers unchanged)

The published frozen SHA-1 values were byte fingerprints of the d1-build.py parquet OUTPUTS, taken when the lake
parquet was first written (10-21): the stock_days tables c31d397f… (discovery) / b82a2e92… (confirmation), and
the discovery-cells.json file 60b992bd… The 10-24 12:1x–12:3x push-gate restart rewrote data-s3/lake/parquet/
in place → the rebuilt D1 table now fingerprints b8f259e8… / 894402a1… while every MEASURED count field
(stock_days, exclusions, label/feature non-NULL, spec_sha1 f2bcc3b2…, the 9 FILTER + 1 DROP verdicts, the lifts
with their CIs, the 10 confirm cells in data-s3/d1/confirmation-cells.json) is identical to the 10-21 published
values (the 10-24 d1-repro rebuild + cross-check in PROGRESS-S3). Erratum: (1) the COUNT fields + cells JSON +
lift numbers are the reproducibility check; a parquet byte SHA-1 is NOT a valid check (d1-build.py re-zips the
rows with the installed pyarrow; the lake input was byte-rewritten by the 10-24 event). (2) The cells JSON and
the report SHA-1 fields were left as-is on purpose: they name the frozen inputs (SPEC + DISCOVERY) of that
publication, which are unchanged; they are NOT claims about the current data-s3/d1/*.parquet bytes.
