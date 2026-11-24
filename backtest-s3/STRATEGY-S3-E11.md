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
