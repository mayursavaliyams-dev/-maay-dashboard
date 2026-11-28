# STRATEGY-S3-E14 — EARLY 9:15 (09:15–09:30 momentum, "ScanX replica") backtest (FROZEN)

Status: PRE-REGISTERED 2026-11-24 ~00:10 IST, BEFORE any fetch, label or outcome. Do not change a rule, threshold, window or
gate after the first run. Order: S1 MAILBOX T282E (2026-11-23) + owner paste 2026-11-24. S3 = backtest only (no server code,
no live change, no orders, no AI call).

## 1. Question
Do the live EARLY 9:15 rules (early915/rules.js, T281E) select stock days that earn after costs, and which check matters?
Backtest only. INFO_ONLY. Underlying P&L is the gate; options are an ESTIMATE column.

## 2. Rules = code, imported READ-ONLY (never copied or edited)
`early915/rules.js` (evaluate, bestSide, futuresCheck, riskCheck, decide, TH), `early915/levels.js` (stockLevels, pure),
`early915/engine.js` (Early915 / replay), `oneside/scanner.js` (replayDay, laneFor) for T7.
A–checks and tabs come from `R.evaluate` unchanged. A1–A7 + >= 2 live tabs = candidate. Top-20 confirm queue as the engine.

## 3. Data (last 6 months, 218 F&O stocks)
- Test sessions: 2026-05-25 .. 2026-11-23 (every NSE session with data). Warm-up for RVOL/ATR/EMA from 2026-04-20.
- Universe: the 218 stocks of data/dhan/instrument-map.json (current F&O list; membership NOT point-in-time -> survivorship
  caveat is stated in the report). Index is not traded.
- 1-min stock candles: Dhan `/v2/charts/intraday` via backtest-s3/dhan-s3.js (S3's one door: 16:00–08:00 IST only, counted,
  S3 20,000/night). Local cache `data-s3/e14/`. Missing/failed window -> that stock-day is SKIPPED and counted, never invented.
- Futures 5-min with `oi=true` (C1): the FUTSTK contract chosen by R.pickExpiry/futuresFor. Dhan serves ONLY live contracts
  (S3 measured: expired index futures = 0 bars), so C1 is testable only on days where the picked contract has 09:15/09:20/09:25
  5-min bars with OI in the cache. A day without them = "C1 UNTESTABLE" (NOT a pass, NOT a fail): excluded from every arm
  that contains C1 and counted. Arm T6 (C1 dropped) uses all days. The C1-testable span is reported next to every result.
- Daily H/L/C for pivots + ATR14: NSE bhavcopy (bt-data/bhav-equity, official) with the 1-min bars as fallback exactly as
  levels.js does. Previous session only (no look-ahead). Prices are as-published (not corporate-action adjusted): a stock-day
  whose previous close vs its 09:15 open gaps > 20 % is dropped as a suspected corporate action and counted.
- Ban list: data-s3/lake/raw/ban/2026 dated files (EXCLUDED if banned that day). Missing file for a day = ban UNKNOWN, counted;
  stock treated as not banned.
- C2 (option bid/ask, OI, premium trend) is NOT replayable (no option quote history): **C2 UNTESTED = treated as pass**; the
  label "C2 UNTESTED" is printed on every WATCH arm. C3 PARTIAL: riskCheck with ban, prior-day same-side >= 3 % move, gap >= 3 %
  where IV is unknown -> fails (the live code's own rule); ATM IV change is not available.

## 4. Trade (all arms identical)
- Signal: decision after the 09:29 bar closes (09:30). Side from the rule (UP -> long underlying, DOWN -> short).
- Entry: OPEN of the 09:31 1-min bar (next-bar open). T7: open of the bar after the bar whose close fired the event (>= 09:31).
- Stop: entry -/+ 0.5 x ATR14 (daily, prior sessions, from levels.atr14), checked on every 1-min bar from the entry bar;
  fill at the stop price, or at the bar open if it gaps through. Stop and exit only (no target).
- Exit: OPEN of the 15:15 bar (else the last bar before 15:15 if 15:15 missing).
- Cost: 0.06 % of entry price per trade (round trip), deducted from the return.
- R = net return / (0.5 x ATR14 / entry). PF = sum(net wins)/sum(|net losses|) in % return. Win % = net > 0.
- Option columns (ESTIMATE, never gating): delta 0.5, premium = 2.25 % of entry spot, theta 4 % of premium per session-day
  fraction held (minutes / 375), cost 1 % of premium round trip, option return = 0.5 x underlying move / 2.25 % - theta - 1 %.
  Real option bars exist only for part of Aug–Oct (stock-paper backfill cache); they are NOT used (partial, would bias arms).

## 5. Trials (7 rows, each counted in the global ledger, N = ledger total at run time)
| ID | Arm | Definition |
|---|---|---|
| T1 | all WATCH | A1–A7 + tabs + C1 + C2(untested) + C3(partial) -> WATCH CALL / WATCH PUT (engine rule) |
| T2 | UP | T1 trades with side UP |
| T3 | DOWN | T1 trades with side DOWN |
| T4 | drop A5 RVOL | candidate = A1–A4, A6, A7 + tabs; then C1, C3 as T1 |
| T5 | drop A7 VWAP | candidate = A1–A6 + tabs; then C1, C3 |
| T6 | drop C1 buildup | T1 without C1 (all days, C1-untestable days included) |
| T7 | ONE-SIDE 09:30–10:00 | oneside/scanner laneFor 'ONE-SIDE' (STARTING + relVolume >= 1.5, or RUNNING), close 09:30–10:00; first event per stock/day |
Dropping a check keeps tabs, the 20-name queue (ranked tabCount, RVOL, symbol), C3 and every other rule. T2/T3 are splits of T1.

## 6. Random control
Per run: for every day with >= 1 T1 trade, the SAME number of trades; random F&O stock (with valid levels/bars that day) and
random side at 09:31; identical stop/exit/cost. 1,000 runs, seeded (seed 1409, mulberry32). Distribution of PF and mean net %;
**p95 of PF** is the bar. A real arm "beats random" when its PF > the random p95 PF (same n basis: T1 count per day; for other
arms the per-day count of that arm).

## 7. Report (Gujarati tables) and breakdowns
n, win %, PF, avg R, avg net %; by month; UP/DOWN; expiry week (the stock's option-expiry month-end week: day <= expiry and
<= 5 sessions before the last Tuesday/Thursday expiry of the picked month) vs normal; each dropped check vs T1; vs ONE-SIDE (T7);
vs random; skipped/untestable counts; data coverage.

## 8. GATE (frozen)
PROMISING = PF >= 1.3 AND n >= 100 AND PF > random p95 AND >= 70 % of calendar months with positive total net %.
Else NO EDGE. n < 30 -> "—" (not judged). No re-tuning, no extra arm, no threshold change after the verdict; any later look
is a NEW study and adds to the ledger. Study verdict = verdict of T1 (T2–T7 are explanatory and reported with their own gate line).

## 9. Honesty
- Costs 0.06 % are low for stocks; a PROMISING verdict on this cost is not a profit claim. Underlying only, paper, INFO_ONLY.
- 6 months, 218 stocks, one regime; C1 testable only on the live-contract span; C2 untested; survivorship in the universe list.
- Fetch window and counters respected; no live-bot setting, strategy, cap or order change.
