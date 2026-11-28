# STRATEGY-S3-E11 — Which checks really verify a trend (ABLATION, PRE-REGISTRATION, FROZEN)

Frozen 2026-11-24 ~12:30 IST by S3 (unattended run) BEFORE any run or outcome read. Source: vendor/oneside-kit/MASTER-PROMPT.md STEP 2 part A, E11.
Do not add, remove or tune a check, threshold, window or gate after the first run. S3 = backtest only: no server code, no live change,
no orders, no AI call, 0 Dhan calls (local store only).

## 1. Question
Which single added check raises the precision of a trend event, with a confidence-interval lower bound above the base event?
Precision = share of events where price reaches +0.5 ATR before -0.5 ATR (side-adjusted) after the event.

## 2. Base events (run separately)
B1 Continuous STARTING . B2 Continuous RUNNING . B3 EMA 9/21 5-min cross (same definitions as vendor/oneside-kit, read-only, never edited).

## 3. Checks (ONE at a time, 8 trials = max 8)
C-a stock RVOL >= 1.5 (same time of day) — run FIRST (strongest lead in Claude's 60-day test)
C-b NIFTY first-30-min direction agrees . C-c sector >= 5 stocks on the same side . C-d price on VWAP side >= 90 % of last 30 bars
C-e futures OI quadrant agrees (long/short buildup) . C-f trade-side ATM option volume >= 2x + opposite-side OI falling
C-g ATM IV not in top 20 % of its 60-day range . C-h no entry after 15:00.
Each check = one trial in reports/s3/TRIALS.md (8 trials) before the first run; N for DSR = ledger total at run time.

## 4. Data limits (stated up front, not tuned around)
data/oneside-store: 22 regular sessions (2026-10-22..2026-11-23), bars1m 218 stocks + NIFTY, bhav NSE FO, opt1m only 1 day.
C-e needs futures OI by minute and C-f/C-g need option volume/OI/IV history: where the store does not hold them the check is reported
"NOT TESTABLE (no data)" and is NOT counted as kept. C-g needs a 60-day IV range: not available => NOT TESTABLE. Survivorship: current F&O list.
Muhurat 2026-11-08 excluded.

## 5. Measure and keep rule
Per check: precision with check vs base, delta, Wilson 95 % CI, n (cells n < 30 shown "-"), same-day random baseline (same count, random stock, same minute,
1,000 seeded draws). KEEP a check only if its CI lower bound is above the base precision AND n >= 100 AND it beats the random p95.
Option PF (ESTIMATE where opt1m missing) is shown but NEVER gates. Window ~2 calendar months: a kept check is "PROMISING, INSUFFICIENT SPAN", never "EDGE".
Output: ranked table in Gujarati, reports/s3/E11-result.{md,json}. No re-tuning after the verdict.

## 6. Data check part 1 (2026-11-27 20:2x IST, S3 unattended run, BEFORE any run; sections 1-5 unchanged)
Read-only inventory, 0 Dhan, no outcome read.
- Store sessions (NIFTY bars1m): 25 regular days 2026-10-22..2026-11-27 (11-08 Muhurat and 11-10 not in store). 218 stocks + NIFTY.
- Base event path: oneside/scanner.replayDay (live bar-by-bar path, read-only reuse). Cost: kit bench 268.9 ms/bar for 218 stocks
  => ~100 s CPU per replayed day; a run must be chunked per day (resumable) to fit the 55-min runner slot.
- ATR (base event + the +/-0.5 ATR outcome) needs daily15: data/early915/levels-*.json exist only for 11-23, 11-25..11-30.
  Earlier days need daily OHLC from bt-data/bhav-equity (held, 2014..2026-11-27) - a stated substitute, same Wilder-14 formula.
- sigma (noiseSigma) needs >= 14 prior sessions => first base-event day 2026-11-12 (15th session).
- C-a RVOL (kit relVolume, lookback 20) returns null with < 20 prior sessions => first C-a day 2026-11-20 (21st session).
  Inside the section-4 window (..11-23) that is 2 days (11-20, 11-23); with 11-25..11-27 held now, 5 days. Not tuned (lookback stays 20).
- opt1m: 4 days (11-23, 11-25, 11-26, 11-27). bhav FO zips: 4 files. C-e/C-f/C-g stay NOT TESTABLE as stated in section 4.
- Consequence (stated now, before any outcome): C-a can at most reach "PROMISING, INSUFFICIENT SPAN"; n >= 100 may hold on events
  but the span is 2-5 days. Safe default chosen: run the frozen section-4 window first (11-20, 11-23), report 11-25..11-27 as a
  separate labelled extension, never merged into the gate.
Next run: E11 runner (backtest-s3/e11-run.js) with per-day checkpoint + test/s3/e11-run.test.js; then C-a on 11-20, 11-23.
- Outcome detail fixed in backtest-s3/e11-run.js BEFORE its first run (20:23): a bar touching both levels = stop (conservative);
  neither level by the day end = UNRESOLVED, counted and shown, excluded from precision. ATR = Wilder-14 on 15 prior daily rows
  built from the store's own 1-min sessions (simpler held substitute for bhav-equity; same formula).
- Checkpoints 20:24-20:25: data-s3/e11/events-2026-11-20.json (302 B1/B2 events), events-2026-11-23.json (392); 218 stocks,
  atrMissing 0, relVolume null 0. Event mix only (no precision read yet): UNRESOLVED is large (11-20 186/302, 11-23 249/392) -
  stated here, not tuned. Next run: --report step (base vs C-a, Wilson, random p95) -> reports/s3/E11-result.{md,json}.
