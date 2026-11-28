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

## 11. Data check, part 3 — UNDERLYING 1-min stock bars (2026-11-27 20:3x IST, file listing only, no outcome read)
- data-s3/e13-store-v2/bars1m: 220 stocks (BUILD.json), 2025-10-13 .. 2026-11-23, 274 sessions per stock
  (e.g. 360ONE 274 files); late starts HINDUNILVR 2025-12-05, TMPV 2025-10-14, VEDL 2026-04-30. Source Dhan (dhan-s3 door) + NSE public.
- data/oneside-store/bars1m: 218 stocks + NIFTY, 2026-10-22 .. 2026-11-27 (live recorder + backfill).
- bt-data/ema-st-12m: 24 stocks only, ~91.6k 1m bars each (from 2025-11-14) -> subset, not used as main source.
- data-s3/min1: indices only (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX) -> not usable (F&O stocks only).
- bt-data/stock-paper-1m-20261020/cache/<SYM>/: option files only on this check (360ONE: 2026/ folder, CE/PE ATM+-k).
RESULT: underlying 5-min history for E10 = ~13.5 months (2025-10-13 .. 2026-11-23) on e13-store-v2; 2021-2024 stock 1-min
NOT FOUND locally -> those years are NO DATA (not UNDERLYING). "Positive in >= 70 % of years" can use 2025 + 2026 only.
Stated before any run; the gate is unchanged. V0 = same EMA 9/21 5-min cross as E11 B3 (backtest-s3/e11-run.js emaCross5m) - reuse it.
Next S3 step: E10 runner (V0 + V1 first) on e13-store-v2, learn 2025-10-13..2026-06-30, OOS 2026-07-01..11-23.

## 12. Operational reading of section 4 "trail the rest" (2026-11-27 21:4x IST, BEFORE any outcome read)
Section 4 does not define the trail. Reading used (not tuned, copied from the already-frozen E5 section 4 convention coded in
backtest-s3/e5opt-sim.js optionTrade): SL -30 % of fill, 50 % booked at +40 %, the REST exits at the close of the first later
5-min close (entry timeframe) of the UNDERLYING that closes beyond EMA21 against the trade; no such close -> square-off 15:15.
Same 1 % slippage + charges.js as E5. Trail minutes = backtest-s3/e10-run.js trailMinutes (EMA21 warmed on the same 20 prior sessions).
Option exits apply only where 1-min option premiums exist (section 10: 2026 partial); every other year stays UNDERLYING.

## 13. Option coverage of extracted events (2026-11-27 21:4x IST, file existence only, no outcome read)
Single-day ATM file (CE for LONG, PE for SHORT) in bt-data/stock-paper-1m-20261020/cache for the event's stock-day:
V0 2026 events 152,489 -> 39,208 with a file; V1 207,193 -> 53,605; both on 58 days 2026-07-28..2026-10-19.
All option days are inside the OOS window (07-01..11-23); the learn window (..06-30) has NO option data -> option PF is
OOS-only, learn side is UNDERLYING only. Backfill still downloading (more days may appear). Stated before any outcome; gate unchanged.

## 14. Operational reading of section 6 "precision / false-signal / same move" (2026-11-27 21:5x IST, BEFORE any outcome read)
Section 6 names the metrics but does not define them. Reading used (copied, not tuned, from the sibling E11 of the same
MASTER-PROMPT STEP 2, coded in backtest-s3/e11-run.js): precision = share of RESOLVED events where the underlying touches
entry +0.5 ATR (trade side) before -0.5 ATR, later 1m bars of the same day only, a bar touching both = stop (conservative);
neither by day end = UNRESOLVED (counted, shown, excluded). ATR = oneside/scanner buildCtx atr on 15 prior daily rows built
from the same 20 prior 1m sessions (E11 convention). False-signal % = stop-first share of resolved events (= 1 - precision),
unresolved share shown next to it. Same move (minutes earlier): a variant event is matched to the FIRST V0 event of the same
stock, day and direction at or after it within 30 minutes (6 five-min bars, the V4 confirm span); minutes earlier = V0 time -
variant time; unmatched events counted, not dropped. Random baseline = e11-run randomBaseline (same count, same bar time,
same dir, seeded 42, 1000 draws).

## 15. Result (2026-11-28 13:51 IST, aggregate of out-v0/out-v1, learn read first, OOS once, no tuning)
backtest-s3/e10-agg.js (summarize = section 14 reading). OOS 2026-07-01..11-23: V0 precision 0.520 (resolved 17,522), V1 0.513
(23,881); V1 median 4 min earlier than V0 (matched 84,981 / unmatched 8,498); option PF after costs V0 0.565 (n 35,910),
V1 0.545 (n 49,746). Learn (UNDERLYING only): V0 0.514, V1 0.512. Gate: PF FAIL, precision >= V0 FAIL, years FAIL ->
**NO EDGE**. Random baseline not yet computed (cannot change the verdict). Report: reports/s3/E10-result.md.

## 16. Random baseline operational reading (2026-11-28 14:5x IST, BEFORE any baseline number is read)
backtest-s3/e10-baseline.js. Same as section 14 (e11 randomBaseline: same count, same bar time, same dir, random F&O stock,
firstTouch +/-0.5 ATR, 1000 draws) with two stated mechanics: (a) POOLED over the window - per draw the target/stop counts
of every day are summed, then precision per draw -> mean and p95 (a per-day p95 cannot be averaged); (b) per-day rng seed
= 42 + yyyymmdd so each day is an independent resumable checkpoint data-s3/e10/base-<v>-<day>.json. Verdict cannot change
(PF < 1 already fails); baseline is for completeness only.
Result OOS 2026-07-01..11-23 (2026-11-28 14:59 IST, 100/100 days, 1000 draws pooled): random mean / p95 V0 0.5107 / 0.5166
(event precision 0.5198 -> beats p95 by 0.003), V1 0.5068 / 0.5117 (event 0.513 -> beats p95 by 0.001). Gate still
**NO EDGE** (PF after costs 0.565 / 0.545 < 1.3, precision >= V0 fails, years fail).
Result LEARN 2025-11-03..2026-06-30 (2026-11-28 15:31 IST, 161/161 days, 1000 draws pooled, same code): random mean / p95
V0 0.5029 / 0.5074 (event 0.514 underlying -> beats p95 by 0.007), V1 0.5030 / 0.5067 (event 0.512 -> beats p95 by 0.005).
Small, consistent margin over random in both windows; verdict unchanged **NO EDGE** (option PF after costs < 1). E10 baseline complete.
