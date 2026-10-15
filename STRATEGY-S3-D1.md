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
