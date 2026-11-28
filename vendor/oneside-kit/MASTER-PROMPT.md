MASTER ORDER — kit v1.0.1 (written 19 Nov 2026, valid from 24 Nov; the ONLY main prompt; owner pastes it in the MAIN chat). Follow TEAM-PROTOCOL.md.
You are S1 (main chat, backend). The owner opens S1, S2 and S3. After this order, the owner pastes EARLY-915-PROMPT.md (same folder) as a second order.
SESSION CHECK FIRST: write a PING in MAILBOX.md for S2 and S3, then start STEP 0 at once (do not wait); check
  their heartbeat/reply after 30 min.
- If S2/S3 answer → normal mode: put part A of STEP 2 into TASKS.md for S3 and part B for S2 (as before),
  you do the backend only.
- If one of them does not answer → do that session's part yourself, same rules, after your backend steps.
Either way the S3 rules (frozen rules, pre-registration, gate, no re-tuning) stay exactly the same.
WORK ORDER: STEP 0 → 1 → 3 → 3b → 3c → 4 (backend, needed for market hours) → LIVE EDGE UI (part B of STEP 2)
→ backtests (part A of STEP 2; local data, any time; latest after 15:35). Parts A/B go to S3/S2 when they answer.
TIME RULE (market opens 09:15): if you start after 08:30, do the minimum for TODAY first, in this order:
  STEP 1 (kit install + tests) → STEP 3c.1 RECORD (bars1m from 09:15; today's data is needed for every later report)
  → STEP 3 scanner (ctx: ATR / noise / prior 20 sessions — if missing, backfill these 218 stocks × 21 days from Dhan
  history first, rate-limited) → STEP 3c.2 alerts. Everything else after that. If ctx is still missing at 09:30, rows
  show DATA_GAP (correct) — say so in the FINAL REPLY; do not invent values.
INFO_ONLY + paper only. Never place orders. Local commits; push only via the 21:00 gate.
OWNER RULE CHANGE (18 Nov 2026, write into TEAM-PROTOCOL): restarts are allowed at ANY time, including
market hours. Each restart: health check before and after (token agree, WS up, route-smoke), log reason
in boot-reasons; keep each restart short.

━━ STEP 0 — RECOVERY (PC was off overnight)
- CATCHUP missed jobs (skip the old push). Dhan token valid (refresh if < 4 h) — ONE shared token: Option5000 and any other app on this PC use the same
  Dhan account, and a newly generated token can invalidate the old one; after any refresh update every app that uses it. WS on. EF5X-* tasks Ready.

━━ STEP 1 — INSTALL THE ONE-SIDE KIT (owner placed oneside-kit.zip in the project root)
- Unzip INTO vendor/ (the zip already contains the folder oneside-kit/) → check vendor/oneside-kit/index.js exists
  (NOT vendor/oneside-kit/oneside-kit/). Do not edit files inside. Run: node --test vendor/oneside-kit/test/kit.test.js
  → must be 20/20. Run: node vendor/oneside-kit/tools/bench.js 1 and ... 218 → report perClosedBarMs
  (target ≤ 1000 ms for 218 stocks). Run: node vendor/oneside-kit/tools/fullday.js 218 → a full
  day, every minute timed; must show over1000ms = 0 and rowsVerified = all.
- Copy vendor/oneside-kit/STRATEGY-S3-E9.md → backtest-s3/STRATEGY-S3-E9.md (unchanged).
- Read vendor/oneside-kit/docs/INTEGRATION.md, API.yaml, DATA-SOURCES.md and follow them exactly.

- Use K.instruments (Dhan master) for universe, expiry and ATM±3 ladders.
  pickExpiry needs tradingDaysTo(expiry) = NSE trading days from today to expiry, BOTH inclusive, from the NSE
  holiday list (19 Nov → 23 Nov = 3 → roll to Dec on 20 Nov). A 1-min bar with no trades must be v: 0, never
  null (null volume = DATA_GAP for the day by design). NOTE: November stock expiry was
  MONDAY 23 Nov 2026 (holiday shift); from 24 Nov the current stock expiry is 29 Dec 2026 — never compute expiry
  by weekday; always take it from today's Dhan master.

━━ STEP 2 — BACKTEST (S3) + UI (S2) WORK — give to them; do it yourself only if they do not answer
A. BACKTEST → S3 ( local data, may run during market hours; Dhan fetch still 16:00–08:00):
- E9 per backtest-s3/STRATEGY-S3-E9.md (FROZEN). Use vendor/oneside-kit code read-only for all features,
  states and combos. Add E9's 6 trials to TRIALS.md first. C1 (C1a, C1b, C1-noA) → report by 14:00;
  C3 after parity test → report same evening. Gujarati 8-section report, table from section 9.
- E10 (pre-register in STRATEGY-S3-E10.md BEFORE running; 7 trials in TRIALS.md) "Earlier EMA signal":
  F&O stocks, 5-min main (owner choice), same moves, same option exits (SL −30%, 50% at +40%, trail, 15:15).
  DATA CHECK FIRST: list per year how many stocks have option 1-min/5-min history. Years without option data →
  underlying-only result, marked "UNDERLYING" in every table; the gate's option PF uses option years only.
  V0 current EMA 9/21 5-min (benchmark) · V1 V0 + intrabar trigger price (K.crossTrigger, PROVISIONAL) ·
  V2 EMA 9/21 3-min + 15-min EMA50 trend filter · V3 Hull/zero-lag 9/21 5-min · V4 K Continuous STARTING
  early + EMA 9/21 5-min cross within 6 bars as confirm.
  Metrics: minutes earlier than V0 on the same move (median), false-signal %, precision, PF after costs,
  vs random p95. Also run V5 = V0 + close vs EMA50 + RVOL ≥ 2 (same time-of-day, 20 days) + signal before 11:30
  (pre-registered from Claude's 60-day underlying test, vendor/oneside-kit/docs/EMA-BACKTEST-60D.md: cross alone
  and +EMA50/200 = PF 0.65–0.80 ≈ random; only V5 idea reached 0.95, last 30 days 1.12). Test it on 14-year data
  with OPTION prices; it is a hypothesis, not a rule. ALSO V6 = K Continuous STARTING + relVolume ≥ 1.5 (no EMA):
  in Claude's 19-day real 1-min test it was the best signal (trend PF 1.26, both halves 1.24/1.28, beats random p95
  0.99; EMA 9/21 was 0.89 = random) but it fires ~10 min AFTER the EMA cross — judge it on accuracy, not speed.
  OWNER RULE: accuracy first — a variant passes only if precision ≥ V0 AND PF gate passes;
  being earlier alone is not enough. Report in Gujarati.
  V6 VERDICT TABLE (same evening): one row per gate condition — OOS PF after costs ≥ 1.3 · n ≥ 100 · beats
  random p95 · positive in ≥ 70% of years — with the number found, ✅/❌, and final PROMISING or NO EDGE.
- E11 (pre-register STRATEGY-S3-E11.md; ablation, max 8 trials) "Which checks really verify a trend":
  Base event = Continuous STARTING, Continuous RUNNING, or EMA 9/21 5-min cross (separately). Add ONE check at a time and measure
  change in precision (+0.5 ATR before −0.5 ATR) and option PF vs base and vs random:
  C-a stock RVOL ≥ 1.5 (same time of day) · C-b NIFTY first-30-min direction agrees · C-c sector ≥ 5 stocks
  same side · C-d price on VWAP side ≥ 90% last 30 bars · C-e futures OI quadrant agrees (long buildup /
  short buildup) · C-f trade-side ATM option volume ≥ 2× + opposite-side OI falling · C-g ATM IV not in top
  20% of its 60-day range · C-h no entry after 15:00 (end-of-day reversal) · run C-a FIRST (strongest lead in the 60-day test). Keep only checks that raise
  precision with CI lower bound above base. Output a ranked table; use only kept checks in "Trend ✓".
- E12 "6-MONTH ONE-SIDE + NEWS" (pre-register STRATEGY-S3-E12.md first; groups are fixed by tools/daily/run.js):
  export the last 6 months of 1-min bars (218 stocks + NIFTY, from S3's local Dhan data) into the store format;
  fetch-bhav.js for the same 6 months; fetch-nse-news.js for the same 6 months — FIRST test it on one day and show
  5 items with times; if NSE blocks it, use any archived news the bot has and mark news groups "PARTIAL".
  Run run.js in parts (--part 1/2, 2/2), then --summary-only. Disk: about 1 GB for 6 months (bars ~0.8 GB + bhav
  ~0.2 GB) — check free space first. Runtime about 1.5 h on one core (~45 min in 2 parts). Report (Gujarati, tables): STARTING vs RUNNING vs
  random; with news BEFORE vs AFTER vs NO NEWS; time buckets; RVOL; NIFTY side; month-by-month PF; and the 4 gate
  rows (PF ≥ 1.3 · n ≥ 100 · beats random p95 · ≥ 70% of months positive). Same rules: no re-tuning after the verdict.
- E13 "STRATEGY MATRIX — which strategy works when" (pre-register STRATEGY-S3-E13.md; strategies and splits are
  fixed in vendor/oneside-kit/tools/daily/strategies.js — do not add or tune): run it on the same 6-month store as E12
  (--part 1/2, 2/2, then --summary-only). Report per instrument (stocks/futures · stock options · NIFTY/BANKNIFTY
  options) × condition (time bucket · NIFTY at 10:00 UP/DOWN/FLAT · with/against NIFTY · expiry week). Claude's
  19-day result (docs/STRATEGY-MATRIX-19D.md): only signals before 10:00 worked; for stock options RUNNING before
  10:00 (est. +20.9 %, PF 1.72) and STARTING + RVOL before 10:00 (+11.8 %, PF 1.40); after 10:00 options lost to
  time decay; NIFTY flat at 10:00 = most strategies weak. Confirm or reject on 6 months; when opt1m recordings
  exist, replace the option ESTIMATE with real option prices. Also report the LATE lane (STARTING after 10:00 with
  relVolume ≥ 3) per hour 10–11 · 11–12 · 12–13 · 13–14 · 14–15, stock and option, so the owner sees which hours work.
- reports/s3/strategy-status.json for every strategy in config/strategies.json (completed studies only).
- Nightly audit: replay today's bars through the kit; compare with what LIVE EDGE showed; mismatch > 1%
  → MAILBOX S1 (or fix it yourself if S3 is not running).
B. UI → S2: "LIVE EDGE" partition (English labels, red/green, WAIT rows grey; fixture from docs/API.yaml until
APIs are live). Tabs: ONE-SIDE (state chips, score ±, running since, move ATR, pullback %, KER, VWAP side %,
R², rel. vol, sector n, ATM CE/PE + X, Side WAIT, ↗ Broker; sector strip; chart drawer with VWAP + state
markers) · OPTIONS (ATM±3 CE/PE ladder per stock, LIVE/SNAPSHOT badge) · MOVERS (top 30) · STRATEGIES
(label WORKING/HOT-UNPROVEN/COLD/OFF, live today/5d/20d, S3 status, "why"; plus a "WHEN" box: current time bucket,
NIFTY at 10:00 UP/DOWN/FLAT, expiry week yes/no → the strategies that the E13 matrix marks best for these conditions) · ANALYSIS (Stock | Score 1–10 |
± | CALL/PUT/WAIT | strategy agreeing | one-side state | mover rank | contract | top 3 reasons | ✓) ·
VERIFY (% verified per panel, reasons) · DAILY (reports/oneside/<date>.md, date picker; NEWS tag column). UNVERIFIED rows never show CALL/PUT; nulls "—"; STALE > 2 min;
phone = ONE-SIDE + LATE ONE-SIDE alerts only (STEP 3c rules) + the daily Gujarati summary; ANALYSIS top 10 as a view. ui-qa tests.

━━ STEP 3 — CONTINUOUS MOVE SCANNER (backend, using the kit)
- Universe: all F&O stocks (point-in-time list). Pre-market 09:00: ctx per stock (ATR14 Wilder from prior
  daily, noiseSigma 14, prior 20 sessions). Each closed 1-min bar: K.computeFeatures → ContinuousState.step.
- Events → data/continuous/<date>.jsonl; alerts CONT_STARTING/RUNNING/TIRING/ENDED (P4, INFO_ONLY,
  cooldown 15 min/symbol; phone only for the STEP 3c rules: ONE-SIDE 09:30–10:00 and LATE ONE-SIDE (RVOL ≥ 3) 10:00–15:00; rest on screen) + sector alert (≥ 5 same-sector RUNNING).
- APIs exactly as docs/API.yaml: /api/continuous/board, /api/continuous/:symbol, /api/continuous/sectors.

━━ STEP 3b — EMA 9/21 FAST PATH + VERIFY CHAIN (fix late signals; existing EMA scanner)
Why late today: REST candle fetch after close (~3 min) + full recompute + 5-min candle wait.
1. BACKEND STATE (precomputed): at 15:35 save per stock × timeframe (3/5/15-min): last closed EMA9, EMA21,
   EMA50, ATR14, volume avg per minute-of-day → data/ema-state/<date>.json (from official REST candles).
   09:00 load it (no warm-up fetch). Update EMAs incrementally on each closed bar (K.Ema), O(1) per bar.
2. TRIGGER PRICE: after every closed bar compute K.crossTrigger(ema9, ema21) per stock/timeframe → the exact
   close price that makes the next bar a cross. Keep in memory + /api/ema/triggers.
3. SIGNAL STAGES (each stored with time; only VERIFIED reaches alerts/board as a signal):
   PROVISIONAL — live LTP (WS) crosses the trigger price inside the candle → grey "watch" row on screen
                 (owner: show it), no alert, no CALL/PUT.
   CONFIRMED   — candle closes beyond the trigger (WS bar) → within ~2 s of close.
   VERIFIED    — REST candle for THAT stock only (1 call; put calls in a queue that respects Dhan's documented rate
                 limits and the 50,000/day bot budget — at 09:30 many signals arrive together) agrees within tolerance → alert sent (target ≤ 60 s
                 after close). If REST disagrees → REJECTED with reason, no alert.
   FINAL       — 15:35 reconcile of every signal vs official 1-min candles: KEPT / CHANGED / REJECTED.
4. EVENING REPORT (part of FINAL REPLY and 17:00 daily): signals per stage, % kept at FINAL,
   delay candle-close → VERIFIED (p50/p90) vs old scanner delay, minutes gained by PROVISIONAL.
5. Do not change the EMA strategy rules; this is speed + verification only. Tests: trigger price exact,
   incremental EMA == batch EMA, stage transitions, REST disagreement → REJECTED.

━━ STEP 3c — RIGHT-TIME ALERTS + NEWS TAG + DAILY ONE-SIDE REPORT (owner priority, 19 Nov)
1. RECORD (from today, every trading day): closed 1-min bars of all 218 stocks + NIFTY → data/oneside-store/bars1m/
   <SYM>/<date>.json; every news item the bot receives (NSE RSS Online_announcements, Feeder, existing news panel)
   with RECEIVED time → data/oneside-store/news/<date>.jsonl {sym,t,title,source}; option 1-min bars of every
   streamed contract → data/oneside-store/opt1m/<date>/<FinInstrmNm>.json. Format: vendor/oneside-kit/tools/daily/README.md.
   Backfill the last 21+ trading days of bars1m from Dhan history (needed for ATR / noise band / volume).
2. ALERT AT THE RIGHT TIME (INFO_ONLY, ≤ 60 s after the 1-min bar close, measure p50/p90):
   - OWNER DECISION 19 Nov: phone + board alert "ONE-SIDE" ONLY for signals whose bar closes 09:30–10:00:
     (a) K STARTING with relVolume ≥ 1.5, or (b) K RUNNING. Claude's 19-day test (docs/STRATEGY-MATRIX-19D.md):
     stocks PF 1.73 / 1.66; stock-option ESTIMATE +11.8 % (PF 1.40) / +20.9 % (PF 1.72); after 10:00 options lost.
   - After 10:00 (10:00–15:00) — "LATE ONE-SIDE" lane: moves DO start later too (19-day test: 79 of 216 big moves
     started after 10:00), but most late STARTING signals fail (PF 0.91). Only STARTING with relVolume ≥ 3 was stable
     after 10:00 (PF 1.31, halves 1.29 / 1.33, n 163 ≈ 8 a day). So: phone + board alert "LATE ONE-SIDE" when K STARTING
     after 10:00 has relVolume ≥ 3; label it LATE, stock/futures view; option side column = WAIT ("late — options not
     tested"). No alerts after 15:00.
   - Every other STARTING / RUNNING after 10:00 still shows LIVE on screen (ONE-SIDE tab, grey "watch" row with
     score, ±, time, volume ×, news tag) — nothing is hidden, it just does not ring the phone.
   - Log every would-be alert (also after 10:00) with stage + time, so E12/E13 can re-check this rule.
   - Every alert/row carries: stock, ± side, score, time, ATM contract (broker format) + LTP, and NEWS TAG:
     "NEWS 12m: <headline> (source)" if that stock had news since previous close 15:30, else "NO NEWS".
     If news arrives within 60 min after the alert → update the row "NEWS AFTER 25m: …".
3. DAILY REPORT 18:45 (after NSE bhavcopy is out; if the file is not there yet, retry every 15 min until 21:00,
   then send the report without the futures/options columns and mark it "BHAV MISSING"): node vendor/oneside-kit/tools/daily/fetch-bhav.js <today> <today>
   data/oneside-store/bhav, then node vendor/oneside-kit/tools/daily/run.js --data data/oneside-store --from <today>
   --out reports/oneside → reports/oneside/<date>.md (top 15 one-side stocks + futures + ATM CE/PE + news tag + groups
   + failed starts). Show it in LIVE EDGE (new tab "DAILY") and send a short Gujarati summary (top 5 table:
   Stock | Score | ± | CALL/PUT/WAIT | news yes/no) to the phone. Same format every day.
4. Tests: node --test vendor/oneside-kit/tools/daily/daily.test.js → 6/6.

━━ STEP 4 — LIVE EDGE BACKEND (MVP order, shapes from docs/API.yaml)
WS CONNECTIONS (Dhan docs v2): up to 5 WebSocket connections per user, 5,000 instruments each, ≤ 100 per subscribe
  message; a 6th connection makes Dhan DISCONNECT THE FIRST socket (code 805). First count ALL Dhan WS
  connections open on this PC (this bot + Option5000 scanner + any other app) and log the number.
  - If total ≤ 3: open ONE extra connection for this feature (T2 + T3 below) so every ATM±3 ladder of both
    expiries is LIVE; keep the existing connection unchanged for T0/T1.
  - If total ≥ 4: do NOT open another one; use the single-connection tier plan below.
  Never let the total pass 5. Alert P3 on any 805 disconnect. If you cannot see another app's connection count
  (e.g. Option5000), assume it uses 1 per 5,000 instruments it streams, and list the assumption in the FINAL REPLY.
SUBSCRIPTION TIERS (per connection hard cap 4,800 of 5,000; measure current count first):
  T0 always: existing indices + index ladders (as today) + 218 spot + 218 current-month futures (OI, volume).
  T1 always: current expiry ATM±1 CE+PE for all 218 stocks (1,308).
  T2 dynamic: current expiry ATM±2..±3 (up to 1,744) in priority order: held/paper position > alerted in last
     30 min > RUNNING/STARTING > top-30 movers > score ≥ 6 > rest. Fill until the cap; re-rank every 5 min.
  T3 roll window (when pickExpiry says next month, e.g. from 20 Nov for the 23 Nov expiry): next expiry
     ATM±1 for stocks in T2 priority order, inside the same cap.
  SNAPSHOT for everything not streamed: Market Quote REST (≤ 1,000 instruments/request, 1 request/sec),
     refreshed every 60 s, rows flagged SNAPSHOT. Never drop T0/T1. Pinned contracts (held/alerted) are never
     unsubscribed. Re-centre a ladder when spot moves ≥ 2 strikes, max once per 5 min per stock.
  Log every subscribe/unsubscribe batch (≤ 100 per message) and the live count; alert P3 if count > 4,800.
MVP-1: /api/edge/options (ATM±3 CE/PE, current + next expiry; dynamic subscription ≤ 5,000/WS connection,
priority held/alerted > RUNNING > movers > rest; low priority by SNAPSHOT ≤ 60 s), /api/edge/movers,
verifier on every row (K.verifier.verifyRow with raw data from the store, NOT from the producer),
/api/edge/verify/stats. Stay inside bot budget 50,000/day.
MVP-2: config/strategies.json (all existing detectors + C1 + C3), live paper tracker per strategy (entry next
bar, SL −30%, 50% at +40%, trail, 15:15, full costs; today/5d/20d; vs random entries),
labels via K.stats.strategyLabel (no override). /api/edge/strategies.
MVP-3: /api/edge/analysis — Score 1–10, ±, CALL/PUT/WAIT; side only if ≥ 1 WORKING strategy agrees and
row is VERIFIED, else WAIT + reason.
Combos live: K.inPlayTop at 09:20, K.c1Signal, K.c3Signal → data/combos/<date>.jsonl (INFO_ONLY).

━━ STEP 5 — CHECKS
- Replay one recorded day: incremental events == batch events (exact). Board recompute ≤ 1 s.
- Measure end-to-end delay: candle close → row on /api/continuous/board (p50, p90).
- Restart when needed (allowed any time), with health checks.

FINAL REPLY (Gujarati tables): step | done/partial/blocked | proof | next. Include: kit tests 20/20 + daily 6/6,
alert delay p50/p90, number of ONE-SIDE alerts with / without news, link to today's reports/oneside/<date>.md,
bench ms (1 and 218), end-to-end delay p50/p90, STARTING/RUNNING counts today, top 10 one-side symbols
(state, score ±, minutes running, ATM contract + X), % rows VERIFIED per panel, which MVP is live.
