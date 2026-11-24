# STRATEGY-S3-E13 — Strategy matrix: which strategy works when (PRE-REGISTRATION, FROZEN)

Frozen 2026-11-24 ~12:15 IST by S3 (unattended run) BEFORE any run or outcome read. Order: S1 queue T286A + kit MASTER-PROMPT E13.
Do not add, remove or tune a strategy, threshold, window, split or gate after the first run.
S3 = backtest only: no server code, no live change, no orders, no AI call, 0 Dhan calls (local store only).

## 1. Question
For the 13 fixed strategies in vendor/oneside-kit/tools/daily/strategies.js (STRATS, imported/run read-only, never edited),
which work after costs, and under which condition (time of signal, NIFTY at 10:00, with/against NIFTY, expiry week)?
Claude's 19-day hypothesis to CONFIRM or REJECT (not to tune): only signals before 10:00 work; stock-option RUNNING before 10:00
(est. +20.9 %, PF 1.72) and STARTING + RVOL before 10:00 (+11.8 %, PF 1.40); after 10:00 options lose to time decay;
NIFTY flat at 10:00 = most strategies weak.

## 2. Strategies (fixed, 13) — index in STRATS
EMA 9/21 (5m) · EMA + NIFTY side · EMA + RVOL >= 1.5 · STARTING · STARTING 09:30-10:00 · STARTING + RVOL >= 1.5 · RUNNING ·
ORB 15-min · ORB + In-Play (RVOL >= 1.5) · Gap & Go · STARTING + EMA aligned · ORB -> STARTING <= 30 min · ALERT RULE (09:30-10:00 or RVOL >= 1.5).
Each strategy is one trial in reports/s3/TRIALS.md (13 trials) before the first run; N for DSR = ledger total at run time.

## 3. Data
data/oneside-store (bars1m 218 stocks + NIFTY/BANKNIFTY, bhav NSE FO zips, opt1m partial). Sessions up to 2026-11-23
(22 regular sessions from 2026-10-22; strategies.js needs >= 21 prior sessions per symbol, so the usable window is shorter and is
stated in every result). Muhurat 2026-11-08 excluded. Option result = ESTIMATE (kit formula, prev-day bhav close) unless opt1m exists;
option columns NEVER gate. Survivorship: current F&O list.

## 4. Splits (the kit's own, fixed)
Overall . NIFTY day UP/DOWN/FLAT (hindsight, learning only) . NIFTY at 10:00 UP/DOWN/FLAT (usable live) . WITH/AGAINST NIFTY at signal .
EXPIRY WEEK (<= 3 trading days) vs NORMAL . time bucket 09:30-10:00 / 10:00-12:00 / 12:00-13:30 / 13:30-15:15 .
Instruments: stocks (underlying) . stock options (estimate) . NIFTY/BANKNIFTY (underlying + estimate).
LATE lane (STARTING after 10:00 with RVOL >= 3) per hour 10-11/11-12/12-13/13-14/14-15, stock and option, reported as a separate table
(computed from the E12 lane data; same entry/exit/cost).

## 5. Trade
Kit rule: entry open of the bar after the signal, stop 0.5 x daily ATR, exit 15:15, cost 0.06 % round trip. PF on net trendR.

## 6. Gate (same as E14/E12), per strategy on the stock underlying
PF after costs >= 1.3 AND n >= 100 AND PF above random p95 (same trades/day, random stock, same minute, 1,000 seeded draws) AND
>= 70 % of months positive. The window is ~2 calendar months, so the month criterion cannot be met: best verdict is
"PROMISING, INSUFFICIENT SPAN", never "EDGE". Cells with n < 30 are shown as "-" (insufficient). Splits are descriptive: a best-cell
pick after looking is hindsight, not a verdict; only the 13 whole-strategy trials carry a verdict.
Report (Gujarati, tables) reports/s3/E13-result.{md,json}; writes reports/s3/strategy-status.json only from completed studies.

## 7. Run plan
Parts 1/2 and 2/2 then --summary-only (kit), then S3 random control + gate. Runtime est. 1.5 h on one core -> own run, a night slot.

---
## DATA NOTE (2026-11-24 12:5x IST, written BEFORE any E13 run or outcome; rules/strategies/splits/gate UNCHANGED)
Order CLAUDE CHAT → S3 2026-11-24 12:10 item 3 ("Then E13"). §3's store holds only 22 sessions (the 12:1x check found 1 usable
session). S3 already holds 1-min bars for 220 instrument-map stocks from the E14 fetch, so E13 runs on an S3-PRIVATE copy in the
SAME kit store format instead of data/oneside-store (S1's live store is never written):
- store `data-s3/e13-store` built by `backtest-s3/e13-store.js`: stocks from data-s3/e14/m1 (Dhan, dhan-s3 door), NIFTY/BANKNIFTY 1-min
  from `e14-fetch.js idx` (Dhan, 10 calls), FO bhav zips copied from data-s3/lake/raw/fo (NSE public) + kit fetch-bhav.js for the
  days after 2026-10-08 (NSE public). Regular sessions only (>= 100 stocks with >= 300 bars; Muhurat drops out).
- window: 2025-11-24 .. 2026-11-23 (12 calendar months; warm-up from 2025-10-13). With 12 months the months criterion CAN be met,
  so the best verdict is PROMISING (never "EDGE" = no profit claim). The LATE-lane table stays as written (from E12 lane data).
- run: kit strategies.js --part 1/4..4/4 then --summary-only (descriptive splits), then backtest-s3/e13-gate.js (random p95 + gate,
  seed 1413, 1,000 draws, same entry minute). Trials unchanged (13, already in the ledger).


## NEWS BEFORE/AFTER RULE (ORDER-20261124-1725, added 24-11 17:40, before any run of this study)
A news item counts as BEFORE only if receivedAt <= alert time. Items from the first-poll backlog (receivedAt = 2026-11-24 but published earlier) are NOT usable as BEFORE for past days; such days are news-UNKNOWN and excluded from the BEFORE/AFTER split.
