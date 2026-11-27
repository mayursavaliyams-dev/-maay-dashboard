# STRATEGY-S3-E10 — Earlier EMA signal (PRE-REGISTRATION, FROZEN)

Frozen 2026-11-27 ~20:25 IST by S3 (unattended run) BEFORE any run, data read for outcomes, or code.
Source: vendor/oneside-kit/MASTER-PROMPT.md STEP 2 part A, E10 (copied, not re-tuned).
Do not add, remove or tune a variant, threshold, window, exit or gate after the first run.
S3 = backtest only: no server code, no live change, no orders, no AI call. Dhan fetch only 16:00-08:00 via the shared counter.

## 1. Question
Can a variant give an EMA-style entry signal EARLIER than the current EMA 9/21 5-min cross on the same move,
WITHOUT losing accuracy? OWNER RULE: accuracy first — a variant passes only if precision >= V0 AND the PF gate passes.
Being earlier alone is not enough.

## 2. Universe, timeframe, moves
F&O stocks only (dated membership, no indices). Main timeframe 5-min (owner choice). Same moves for all variants.

## 3. Variants (7 trials, registered in reports/s3/TRIALS.md before the first run)
- V0 current EMA 9/21 5-min cross (benchmark)
- V1 V0 + intrabar trigger price (K.crossTrigger, PROVISIONAL)
- V2 EMA 9/21 3-min + 15-min EMA50 trend filter
- V3 Hull / zero-lag 9/21 5-min
- V4 K Continuous STARTING early + EMA 9/21 5-min cross within 6 bars as confirm
- V5 V0 + close vs EMA50 + RVOL >= 2 (same time of day, 20 days) + signal before 11:30
  (hypothesis from vendor/oneside-kit/docs/EMA-BACKTEST-60D.md, not a rule)
- V6 K Continuous STARTING + relVolume >= 1.5 (no EMA) — judged on accuracy, not speed
All features from vendor/oneside-kit code, read-only, never edited.

## 4. Exits (options, same for all)
SL -30 %, book 50 % at +40 %, trail the rest, flat 15:15.

## 5. DATA CHECK FIRST (before any metric)
List per year how many stocks have option 1-min / 5-min history. Years without option data -> underlying-only result,
marked "UNDERLYING" in every table; the gate's option PF uses option years only. Missing data stays explicit (never filled).

## 6. Metrics
Minutes earlier than V0 on the same move (median), false-signal %, precision, PF after costs, vs random p95,
n, out-of-sample split, per-year sign. Every table names its window.

## 7. Gate (unchanged)
OOS PF after costs >= 1.3 . n >= 100 . beats random p95 . positive in >= 70 % of years . precision >= V0.
V6 VERDICT TABLE: one row per gate condition with number found, pass/fail, final PROMISING or NO EDGE.
Report in Gujarati.

## 8. Status at freeze
Not run. No runner exists yet (next S3 step: finish the data check of section 5, then runner + tests).

## 9. Data check, part 1 (2026-11-27 20:1x IST, file listing only, no outcome read)
Source checked: bt-data/stock-paper-1m-20261020/cache (stock CE/PE ATM+-3 1-min backfill, still DOWNLOADING,
cursor 19,438 / 428,370 per status.json at 2026-11-27 14:47 UTC). Stocks with any option 1-min file per year:
2026 = 218; 2021-2025 = 0 on this source. File dates span 2026-07-28 .. 2026-10-19.
Not yet checked: S3 lake (data-s3/lake), E5 option fetches (data-s3/e5opt-*), the live opt1m recorder days.
Until those are checked, every year before 2026 is "UNDERLYING" for E10, and the option-PF gate has only part of 2026.

## 10. Data check, part 2 (2026-11-27 20:2x IST, file listing only, no outcome read)
- data/oneside-store/opt1m (live recorder): 4 days only — 2026-11-23, 11-25, 11-26, 11-27; 12,463 contract files;
  ~224-273 underlying prefixes per day (rough prefix count, includes indices; not a membership check).
- data-s3/lake/parquet opt_daily / opt_summary: DAILY (EOD) option data, not 1-min/5-min -> not usable for E10 option exits.
- data-s3/e5opt-plan.json / fetch-spec-e5.json: fetch PLANS only; no E5 option 1-min bar store found under data-s3/.
RESULT of the data check: intraday stock-option history = 2026 only (backfill 07-28..10-19 partial + 4 recorder days).
So 2021-2025 are "UNDERLYING" in every E10 table; the gate's option PF can use 2026 option days only, which cannot
satisfy "positive in >= 70 % of years" on options. This is stated now, before any run, and is not a reason to change the gate.
