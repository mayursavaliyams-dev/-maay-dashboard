# STRATEGY-S3-E12 — 6-month one-side + news (PRE-REGISTRATION STUB, not yet frozen)

Status: STUB written 2026-11-24 01:0x IST by S3 (unattended run). Full rules are NOT frozen yet;
the main rules are to be written before any run. Only the S1 request below is registered now.

## Added trial (S1 MAILBOX 2026-11-24 00:3x, owner decision C of 24-11)
- Trial **E12-TOP10**: "TOP-10 per lane window vs ALL signals". Same entries and exits for both arms.
  - Arm ALL: every ONE-SIDE / LATE ONE-SIDE signal is traded.
  - Arm TOP10: per lane window (ONE-SIDE 09:30–10:00, LATE ONE-SIDE 10:00–15:00) only the 10 best
    signals ranked by score, then RVOL (ties: earlier signal), as the live phone cap does.
  - Same metrics, same gate (PF >= 1.3, n >= 100, beats random p95, >= 70% months +).
  - Data: data/oneside-store (bars1m 218 + NIFTY, 22 sessions to 2026-11-23); data/continuous/<day>-alerts.jsonl
    flags sent/capped once recording runs from 2026-11-25. opt1m exists from the tick archive (partial).
- Must be added to reports/s3/TRIALS.md (+1 trial) before the first run.

---
# E12 FULL PRE-REGISTRATION (FROZEN 2026-11-24 ~12:00 IST, BEFORE any run or outcome read)
Order: S1 MAILBOX 2026-11-24 11:0x (Claude chat 10:45). Do not change a lane, threshold, window or gate after the first run.
S3 = backtest only: no server code, no live change, no orders, no AI call, 0 Dhan calls (local store only).

## 1. Question
Do the live one-side lanes (oneside/scanner.js laneFor, replayDay) earn after costs on the 6-month store, and do the news tag,
the hour of day or the phone cap (top-10) change that? Underlying P&L is the gate; option result is secondary.

## 2. Rules = code, imported READ-ONLY
`oneside/scanner.js` (replayDay, laneFor) for events and lanes; never copied or edited. Events = first event per stock/day per lane.

## 3. Data
- data/oneside-store bars1m (218 stocks + NIFTY), sessions present up to 2026-11-23 (22 regular sessions from 2026-10-22; the
  store is the ONLY source - no earlier 6-month 1-min stock bars exist locally, so the window is SHORT and stated in every result).
  Muhurat 2026-11-08 excluded. Holidays absent.
- News tag: data/oneside-store news items with RECEIVED time (no earlier than recording start). Event vs news by received time:
  BEFORE = item received before the signal bar, AFTER = received after it and before the exit, NONE = no item that day.
  Stock-days before news recording started = news UNKNOWN, excluded from the news split and counted.
- Option result: data/oneside-store opt1m where the contract is held; otherwise ESTIMATE (delta 0.5, premium 2.25 % of spot, theta
  4 % of premium per day-fraction, cost 1 % of premium) and labelled. Option columns NEVER gate.

## 4. Trade (all lanes identical to E14 and live MVP-2 config/strategies.json)
Entry = open of the bar after the signal bar. Stop = entry -/+ 0.5 x ATR14 (daily, prior sessions). Exit = open of the 15:15 bar.
Cost 0.06 % round trip. Side: UP long, DOWN short. R = net return / (0.5 x ATR14 / entry). PF on net % return. Win % = net > 0.

## 5. Sub-lanes (each counted in TRIALS.md; 18 trials)
| ID | Definition |
|---|---|
| E12-01 | STARTING, close 09:30-10:00 |
| E12-02 | STARTING + RVOL >= 1.5, 09:30-10:00 |
| E12-03 | RUNNING, 09:30-10:00 |
| E12-04..08 | LATE: STARTING + RVOL >= 3, signal hour 10, 11, 12, 13, 14 (one trial per hour) |
| E12-09 | ONE-SIDE lane (live definition, 09:30-10:00), news BEFORE |
| E12-10 | ONE-SIDE lane, news AFTER |
| E12-11 | ONE-SIDE lane, news NONE |
| E12-12 | LATE lane (10:00-15:00, RVOL >= 3), news BEFORE |
| E12-13 | LATE lane, news AFTER |
| E12-14 | LATE lane, news NONE |
| E12-15 | ONE-SIDE ALL signals |
| E12-16 | ONE-SIDE TOP10 per day (rank score, then RVOL, ties earlier signal) |
| E12-17 | LATE ALL signals |
| E12-18 | LATE TOP10 per day (same ranking) |
(E12-TOP10 stub above = E12-15..18. Total trials added to the global ledger: 18; N for DSR = ledger total at run time.)

## 6. Random control and gate (same as E14)
Per lane: same number of trades per day, random stock with valid bars, same entry minute, same stop/exit/cost, 1,000 draws, seeded.
GATE (all required): PF after costs >= 1.3, n >= 100, PF above random p95, >= 70 % of months positive.
The 22-session window covers 2 calendar months only, so the month criterion CANNOT be met: any lane is at best "PROMISING,
INSUFFICIENT SPAN", never "EDGE". Out-of-sample: first 11 sessions learn nothing (no parameters are fitted); both halves are reported.
Every result names n, window, PF, random p95, and the caveat survivorship (current F&O list) and small sample.

---
# E12 ADDENDUM — expiry-week sub-lanes E12-19 / E12-20 (FROZEN 2026-11-24 12:2x IST, BEFORE any run of these two lanes)
Order: CLAUDE CHAT → S3 2026-11-24 12:10 (item 2). Hypothesis source: E14 T7 (in-sample, 2026-05-25..11-23): ONE-SIDE expiry week
(≤ 4 days) PF 1.35 vs normal 1.16. It MUST be confirmed OUT-OF-SAMPLE; the in-sample E14 numbers are context, never evidence.
Note: E12-01..18 already ran at 11:58 (commit b4cc99ad3) before this order arrived; those 18 lanes and their result are unchanged.

| ID | Definition |
|---|---|
| E12-19 | ONE-SIDE lane (live definition = E14 T7 = E12-15: oneside/scanner laneFor 'ONE-SIDE', close 09:30-10:00, first event per stock/day), day in EXPIRY WEEK = R.tradingDaysLeft(day, stock monthly expiry) <= 3 (expiry day = 0) |
| E12-20 | same lane, NORMAL = tradingDaysLeft > 3 |

- OUT-OF-SAMPLE window: 2025-11-24 .. 2026-05-22 (sessions E14 never traded; 05-25 onward is E14's window and is EXCLUDED).
  Warm-up from 2025-10-13 (scanner 20 prior sessions; ATR14 from NSE bhavcopy). Forward sessions >= 2026-11-24 are a second
  OOS block, reported separately when >= 20 sessions exist (not part of tonight's verdict).
- Data: Dhan 1-min NSE_EQ (backtest-s3/e14-fetch.js m1, same door/window/budget, cache data-s3/e14/m1), 218/220 instrument-map stocks.
- Expiry: NSE stock monthly = last Tuesday (rule since Sep 2025; whole OOS window), moved earlier over holidays; holiday = a weekday
  with no session in the data. Same function as e14-run.js.
- Trade, cost, stop, exit: identical to E14 §4 (entry = open of the bar after the signal bar, stop 0.5 x ATR14, exit 15:15 open,
  cost 0.06 % round trip). Gap > 20 % stock-days dropped, ban files as E14 (missing = UNKNOWN, counted).
- Random: per real trade, a random stock (valid bars that day) and random side at the SAME entry minute, same stop/exit/cost;
  1,000 runs, seed 1419, p95 PF is the bar.
- Option: ESTIMATE (E14 §4 formula) reported separately, never gating. opt1m: none is held for the OOS window (stated as 0 days);
  forward days use opt1m wherever data/oneside-store/opt1m holds the contract.
- GATE per lane (E14): PF >= 1.3 AND n >= 100 AND PF > random p95 AND >= 70 % calendar months positive -> PROMISING, else NO EDGE.
  HYPOTHESIS CONFIRMED only if E12-19 = PROMISING AND PF(E12-19) > PF(E12-20). Else REJECTED. No re-tuning after the verdict.
- Trials: +2 in the global ledger before the run (study 'S3-E12 oneside+news', run 'e12-addendum-expiry-2026-11-24').

---
# E12b — RE-RUN OF THE 18 E12 SUB-LANES ON THE 6/12-MONTH S3 STORE (FROZEN 2026-11-24 14:2x IST, BEFORE any run)
Order: CLAUDE CHAT -> S3 2026-11-24 14:20 (item 1). Reason: the first E12 run used data/oneside-store = only 7 usable sessions
(2026-11-13..11-23) although E12 was pre-registered for the 6-month store. That run is an IMPLEMENTATION ERROR, marked
INVALID-WINDOW in TRIALS.md (rows kept, never deleted); its numbers are NOT evidence.
- Lanes E12-01..E12-18: IDENTICAL definitions, thresholds, trade (E14 section 4), cost 0.06 %, gate (PF >= 1.3, n >= 100, > random p95,
  >= 70 % months positive). Nothing re-tuned. Same lane list (SUB imported from e12-run.js).
- Data: S3 store data-s3/e14/m1 (Dhan 1-min NSE_EQ, same cache E14 / E12-19/20 / E13 use) + bt-data/bhav-equity daily levels.
  Window 2025-11-24 .. 2026-11-23 (warm-up from 2025-10-13). F&O-ban symbols dropped per day as in E12-19/20 (ban file missing = UNKNOWN, counted).
- News split (E12-09..14): only days with news in data/oneside-store (recording since 2026-11-13) are usable; all other days = news UNKNOWN,
  excluded and counted. Expect n far below 100 -> NO EDGE / INSUFFICIENT n for those lanes, stated.
- Random control: per real trade a random stock (valid levels) + random side at the same entry minute, 1000 runs, seed 1412.
- Verdict per lane: full gate passed -> PROMISING, else NO EDGE. No re-tuning after the verdict.
- Runner: backtest-s3/e12b-run.js, runs in tonight's night script AFTER E12-19/20 (e12x). 0 extra Dhan calls (cache already fetched).
- Trials: +18 (study 'S3-E12 oneside+news', run 'e12b-2026-11-24') added to the ledger before the run.


## NEWS BEFORE/AFTER RULE (ORDER-20261124-1725, added 24-11 17:40, before any run of this study)
A news item counts as BEFORE only if receivedAt <= alert time. Items from the first-poll backlog (receivedAt = 2026-11-24 but published earlier) are NOT usable as BEFORE for past days; such days are news-UNKNOWN and excluded from the BEFORE/AFTER split.
