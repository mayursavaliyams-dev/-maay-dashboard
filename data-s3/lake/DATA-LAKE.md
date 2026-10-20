# S3 DATA LAKE — schema and sources (v1, 2026-10-15)

Owner: S3 (backtest only). Location: `data-s3/lake/` (raw files and Parquet stay local, git-ignored; this file is
committed). Engine: Parquet (pyarrow 26) queried with DuckDB 1.5. **No silent fills: a missing value is NULL, a missing
day is a row in the coverage table with the reason.** Every table carries `src` (which file the row came from).
Scope (owner, 2026-10-15): trading study = NSE F&O **stocks** and their stock options; indices are stored as market
context only.

## 1. Layers

| Layer | Path | What |
|---|---|---|
| raw | `raw/<kind>/<YYYY>/<file>` + `raw/<kind>/absent.json` | the exchange file exactly as published (zip / csv / DAT), and every date that answered 404 / empty |
| L1 tables | `parquet/<table>/year=<YYYY>/part.parquet` | parsed rows, raw prices, one schema across the legacy (< 2024-07-08) and UDiFF eras |
| L2 derived | `parquet/<derived>/…` | adjusted prices, option summaries, membership, calendars — rebuilt from L1, never edited by hand |
| quality | `quality/coverage.parquet`, `reports/s3/data-lake-quality-<date>.md` | coverage % per table × year, gaps, outliers, adjustment checks |

## 2. Sources (A1)

| kind | File (NSE public archive, no login) | Span | Fetcher |
|---|---|---|---|
| fo | F&O bhavcopy: legacy `foDDMONYYYYbhav.csv.zip` / UDiFF `BhavCopy_NSE_FO_…` | 2012-01 → | `backtest-s3/lake/fetch-archives.js` |
| cm | cash bhavcopy: legacy `cmDDMONYYYYbhav.csv.zip` / UDiFF `BhavCopy_NSE_CM_…` | 2012-01 → 2014-08 (raw); 2014-09 → from `bt-data/bhav-equity` (read-only, same NSE files, parsed by S1's tool). **Two universes (measured 2026-10-20):** raw = every EQ symbol (~1,400/day); bhav-equity = F&O stocks only (~140–220/day, = fo_membership exactly in 2017); bhav-equity has no file for weekend special sessions (budget / muhurat / DR) | same |
| mto | security-wise delivery `MTO_DDMMYYYY.DAT` | 2012-01 → 2014-08 (raw); 2014-09 → `bt-data/bhav-equity` | same |
| poi | participant-wise OI `fao_participant_oi_DDMMYYYY.csv` | 2012-01 → | same |
| ban | F&O ban list `fo_secban_DDMMYYYY.csv` | 2012-01 → | same |
| vix | India VIX daily (Dhan historical, already on disk `data-s3/daily/INDIAVIX.json.gz`) | 2007-10 → | — |
| index | NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY / SENSEX daily (Dhan, `data-s3/daily/`) | 2006 → (MIDCPNIFTY 2022 →) | — |
| results | board-meeting intimations with `announcedAt` (`bt-data/board-meetings.json`, read-only) | 2014-09 → (coverage % in the quality report; 2012–2014-08 = NULL unless an archive is added) | — |
| corporate actions | (a) F&O strike re-pricing (`backtest-s3/corp-actions.js` rule: the option ladder re-priced by the factor with OI carried) — VERIFIED; (b) NSE corporate-action archive — not fetched yet (planned, coverage recorded) | — | — |
| FII/DII | NSE FII derivative statistics / cash provisional — archive depth UNKNOWN; start date recorded when fetched | — | planned |
| intraday (A2) | Dhan 1-min underlying 2017 → (`data-s3/min1`), rollingoption 1-min 2020 → (`data-s3/ro1`) — catalogued here, converted later | — | existing |

## 3. L1 tables

| Table | Key | Columns |
|---|---|---|
| `cash_daily` | date, sym | series, open, high, low, close, prev_close (RAW as published), volume, turnover, trades, deliv_qty, deliv_pct, src |
| `fut_daily` | date, sym, expiry | instrument (FUTSTK / FUTIDX), open, high, low, close, settle, oi, chg_oi, contracts, value_lakh, lot, lot_src (`stated` UDiFF / `inferred` = value ÷ (contracts × settle) rounded, checked) , src |
| `opt_daily` | date, sym, expiry, strike, type | instrument (OPTSTK / OPTIDX), open, high, low, close, settle, oi, chg_oi, contracts, value_lakh, src — **every strike** (no ±10 % band) |
| `participant_oi` | date, client_type | the 12 long/short columns + totals, src |
| `ban_list` | date, sym | src |
| `index_daily`, `vix_daily` | date (, sym) | open, high, low, close, src |
| `results_dates` | sym, meeting_date | announced_at, purpose, is_results, src |

## 4. L2 derived

| Table | Key | Definition |
|---|---|---|
| `fo_membership` | date, sym | in_fo (a FUTSTK row that day), lot, lot_src (of the NEAR future), near_expiry, next_expiry, in_ban (NULL when that day's raw ban file is absent, e.g. 2025-05-06) — removed / delisted stocks are KEPT for their F&O dates (survivorship) |
| `expiry_calendar` | date, sym, expiry | every listed expiry of that day (futures + options), has_fut, has_opt, kind: per calendar month of the expiry — exactly ONE future listed in that month → that future's expiry = monthly, all others weekly (BANKNIFTY 2024-01-31 weekly falls after the 01-25 monthly); else (no future = beyond the futures horizon, or several = FINNIFTY weekly futures 2021-01 → 2021-10) the month's last listed expiry = monthly. *(v1 said "≥ 3 expiries in the month = weekly"; replaced 2026-10-20 before any study used it — it mislabels horizon months and weekly futures.)* Measured first weekly: BANKNIFTY 2016-05-27, NIFTY 2019-02-11, FINNIFTY 2021-01-11, MIDCPNIFTY 2022-01-24 |
| `fut_summary` | date, sym | near / next future expiry + close, OI summed over all expiries, chg_oi summed, oi_chg_pct = chg ÷ (oi − chg) × 100, contracts summed, expiries |
| `opt_summary` | date, sym | expiry used (nearest; on an expiry day = that day), pcr_oi, pcr_vol (puts ÷ calls, all strikes of that expiry), max_oi_ce_strike, max_oi_pe_strike (ties → lower strike), ref_close + ref_src (cash_daily close for stocks — raw, same basis as the raw strikes; index_daily close for NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY; other indices = NULL), atm_strike (nearest ref, ties → lower), atm_straddle_close (CE + PE close, NULL if either leg did not trade that day), straddle_pct |
|  |  | Builder: `python backtest-s3/lake/build_l2.py [--tables …] [--years …]` (DuckDB, ~3 s a year); `--selftest` = synthetic checks (test/s3/lake-l2.test.js) |
| `corp_actions` | sym, ex_date | prev_opt_date, gap_ratio, verdict (VERIFIED / NOT_ADJUSTED / UNCLEAR / NO_FO_DATA), verified, factor, mF, m1, oiKeep, pairs, kind (NULL: a factor alone cannot tell split from bonus), src. Candidates = F&O stock-days whose raw close moved ≥ 15 % from the previous own close (≤ 5 days back); verdict = backtest-s3/corp-actions.js `judge()` (same frozen rule) on opt_daily ladders. `node backtest-s3/lake/corp-actions-lake.js` → `l2/corp_actions.json` → `build_l2.py --tables corp_actions`. 2026-10-20: 828 candidates → VERIFIED 131 (94 stocks), NOT_ADJUSTED 687, UNCLEAR 10 |
| `cash_adjusted` | date, sym | open/high/low/close × cumulative factor of the VERIFIED actions after that date (adj_factor column); volume ÷ factor; unadjusted kept in `cash_daily`. Only VERIFIED actions adjust: a stock outside F&O on its ex-date (no option ladder) and UNCLEAR / NOT_ADJUSTED rows stay raw. `build_l2.py --tables cash_adjusted` after corp_actions. Check 2026-10-20: ex-date open inside [prev low × 0.9, prev high × 1.1] for 131 / 131 verified actions adjusted vs 0 / 131 raw |

## 5. Quality (A3) — `reports/s3/data-lake-quality-<date>.md`

Coverage % per table × year (sessions with a row ÷ exchange sessions, sessions = days with an `fo` file), absent days
with their HTTP status, outliers (|1-day return| ≥ 25 % not explained by a VERIFIED action → flagged, never "fixed"),
adjustment check (open after a verified ex-date inside the previous day's range × factor), legacy/UDiFF seam check
(2024-07-05 vs 2024-07-08 same symbols), survivorship count (stocks that left F&O / were delisted, kept).
