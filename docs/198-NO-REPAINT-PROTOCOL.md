# 198 — No-repaint verification protocol (Phase 2 — VERIFY), owner's specification

Received from the owner 2026-10-09 (pasted text, condensed here without changing any rule or threshold).
Scope: the primary scanner **IV + OI + EMA Cross** (EMA scanner), main timeframe **5-minute**, confirmation
**15-minute**, **EMA 9 / EMA 21 on CLOSE**. Results go to docs/199.

**Objective.** Prove that once a signal is generated from a CLOSED candle it never disappears, moves to another
candle, changes direction, or uses information unavailable at that moment. Pass only if identical in (1) historical
calculation, (2) recorded replay, (3) live closed-candle execution.

## Rules
1. Signals only from CLOSED candles. Never from the forming 5m/15m candle or any future high/low/close/EMA/ATR/
   VWAP/OI/IV. The forming candle may be displayed, never trigger a confirmed signal.
2. Session anchor 09:15:00 IST; 5m buckets 09:15-09:20, ... A candle is closed only after its interval ends — preferably
   when the first event of candle N+1 arrives, or the source marks N final. Do not rely only on local wall-clock.
3. Bucket ticks by exchange timestamp, not PC arrival. A late tick for a closed candle = LATE_TICK, logged
   (symbol, exchange time, receive time, target candle, old/new OHLCV, signal affected, reason). Unlogged mutation = FAIL.
4. Configurable finalisation buffer (CANDLE_CLOSE_GRACE_MS); once FINAL, OHLCV/timestamp frozen everywhere downstream.
5. EMA_t = α·Close_t + (1−α)·EMA_{t−1}, α = 2/(n+1); ≥ 200 warm-up bars before trusting crosses; no signals in warm-up.
6. ONE EMA seed method, identical in live scanner, replay, historical scanner, chart API and backtest; documented.
   Materially different EMAs from different seeds = FAIL.
7. Bull cross: EMA9_prev ≤ EMA21_prev and EMA9_cur > EMA21_cur (bear mirrored) on CLOSED candles.
   cross_time = CLOSE time of the current candle (10:30-10:35 candle → 10:35), unless the UI distinguishes.
8. A confirmed cross never moves (stored: symbol, direction, timeframe, cross_time, candle id, price, EMA9, EMA21,
   bars_since_cross). Moving a bar, flipping, disappearing or changing timestamp = FAIL.
9. Validity gates (cross within last 3 closed candles; EMA gap ≥ 0.10×ATR(14); EMA21 slope agrees; 15m trend) all on
   closed data only.
10. 15m confirmation uses only the latest fully CLOSED 15m candle (at 10:37 → 10:15-10:30).
11. No retroactive signals: a later 15m confirmation is a NEW event (10:45 "5m cross 10:35, 15m confirmed 10:45"), never
    a rewrite making 10:35 look confirmed.
12-17. ATR, VWAP, volume (avg20 on closed bars only, never full-day totals), OI (Δ15m both ends ≤ decision time; missing
    → OI DATA INCOMPLETE, no future backfill), IV (now / 30m ago / open / 7-day / percentile all point-in-time), news and
    events (public timestamp ≤ decision time) — no look-ahead.
18-21. Replay: feed recorded data in timestamp order through the SAME production code; at every 5m close freeze candle,
    compute indicators, evaluate, record (timestamp, symbol, OHLCV, EMA9, EMA21, ATR14, VWAP, EMA21 slope, 15m state, IV,
    OI, score, gates, side, cross status, signal id) as immutable evidence. Live vs replay must match exactly where
    deterministic (tolerance for floats; no directional or signal mismatch). Same session replayed 3× → identical.
22-24. Partial-candle tests: a temporary intrabar cross that reverts by the close → NO cross; one that survives → cross at the
    close (10:35) only; a later reversal is a new event, the old one is never erased.
25. Restart test: stop after a confirmed cross, restart, reload, continue — identical, no duplicate, nothing missing,
    bars_since_cross unchanged.
26. Batch (full historical) vs point-in-time event-driven: 100% same direction, candle and timestamp.
27. FUTURE-DATA POISON: identical data to time T, future after T changed dramatically → the result at T must be identical
    (EMA, ATR, VWAP, cross, score, side, gates). Any change = FAIL — LOOK-AHEAD.
28. TRUNCATION: data ending at T vs full day → output at T unchanged; repeat at several T.
29. bars_since_cross convention chosen, documented, identical in UI/API/replay/tests.
30-31. Click-to-chart opens the exact stored cross candle (canonical event, no independent recalculation); 3m/5m/15m tabs
    compute their own crosses on their own closes, no backward projection of a resampled timeframe.
32. Alert timing: candle_close_time ≤ calculation start ≤ end ≤ alert_emit_time; emit before close = FAIL.
33. Stable unique id symbol_timeframe_crossTime_direction (e.g. RELIANCE_5M_2026-10-09T10:35_BULL); no duplicates.
34. Candle data: built 1-minute candles vs broker/reference — OHLC ≥ 99% within one tick, volume within 2%, 20 symbols.
35. Indicators (EMA9, EMA21, VWAP, ATR, Supertrend) vs reference: 10 symbols × 3 timeframes, ≤ 0.05% of price, and EVERY
    EMA cross on the same candle.
36. Minimum replay sample: ≥ 5 sessions (trend-up, trend-down, sideways, high-volatility, gap/abnormal), ≥ 20 F&O symbols.
37. Edge cases: no ticks in a candle, single-tick candle, large gap, EMA9 == EMA21, cross on first post-warm-up bar, near
    open, near close, at a 15m boundary, late / duplicate / out-of-order tick, missing IV, missing OI, stale option data,
    restart, WebSocket reconnect, data pause.
38. Fail-safe: stale/incomplete data → WAIT with the exact reason (STALE DATA, 15M NOT CLOSED, OI DATA MISSING,
    IV DATA MISSING, CANDLE NOT FINAL, WARMUP INCOMPLETE).
39-43. PASS criteria — candle engine, EMA engine, no-repaint (ZERO tolerance: 0 open-candle signals, 0 disappearing/moving/
    flipping crosses, 0 retroactive confirmations, 0 poison/truncation failures, 0 nondeterminism, 0 duplicate ids),
    look-ahead (ATR, VWAP, volume, OI, IV, news, 15m, option selection, expected move), replay (3× identical, live = replay).
44. Output only "PHASE 2 — PASS" or "PHASE 2 — FAIL" (never "mostly"). On FAIL list every failure: symbol, timestamp,
    expected, actual, likely cause, module, severity, fix — then rerun after fixing.
45. Final report: 1 Candle validation, 2 EMA validation, 3 Closed-candle test, 4 Replay test, 5 Look-ahead test,
    6 Restart test, 7 Edge cases, 8 FINAL STATUS, 9 Blockers, 10 Next step (only if PASS: IV history / backtesting;
    if FAIL: fix first, no profitability testing).

---

## §46-58 — T83 / T84: candles from WebSocket trades, closed at the boundary + grace (S1, 2026-10-12 evening)

Owner order 2026-10-12 ~18:05 (P1). Status: built + tested, NOT committed, NOT live (live after the coordinator's
restart outside market hours). Paper only; no order code anywhere on these paths.

### Why
- **T83 latency.** After T77, an ema-cross stock alert was decided only on the EMA scanner's FINAL bar, which needed
  Dhan's REST 1-minute bars, read in a paced sweep (≈ 1 call / 1.1 s for ~215 symbols). Measured 2026-10-12: alert
  ≈ 3 min after the candle close, p90 4.6 min. Owner target: ≤ 30 s, aim ≤ 5 s.
- **T84 option alerts.** alerts-engine priced options from 1-minute SAMPLES (blast-watch record, index chain polls),
  not from closed candles.

### Rules (unchanged no-repaint rules, new source)
46. **One candle implementation.** `ema-scanner/candles.js` `CandleBuilder` got a separate WebSocket store
    (`wsTick`, `wsFinal`, `wsAdvance`, `wsReconcile`, `wsBreak`). REST minutes and 10-s quote samples are untouched and
    never mixed with it. `ema-scanner/ws-bars.js` is only a router (feed → builder, subscription, files, reconcile calls).
47. **Bucketing by exchange time.** Each Dhan packet's LTT (seconds; IST-written-as-UTC on some segments, aligned to the
    receive clock) decides the minute. Bars are anchored at 09:15 like every other scanner bar.
48. **A packet is a trade only if the day's cumulative volume rose** (index: value or time changed). Its volume = that rise.
    A packet with unchanged volume (depth / quote update) never sets a price. The first packet after a (re)connect is a
    baseline only. Volume going down / appearing mid-stream = anomaly → re-baseline and coverage break.
49. **Close = boundary + `close_grace_ms`** (option-system `candles.close_grace_ms` = 1,500 ms, wired to the scanner key
    `candles.wsCloseGraceMs`). A minute is SEALED once the clock passes its end + grace. The REST door keeps its own
    `finalizeLagSec` (5 s, still HELD).
50. **Late tick.** A trade for a sealed minute is reported as `WS_LATE_TICK` (stocks: `data/ema-scanner/ws-bars/<day>-late-ticks.jsonl`
    through the light logger; options: same file) and never applied. The first FINAL / NO_TRADE / UNCOVERED answer for a
    slot is frozen (same object every later ask).
51. **Coverage.** A slot is answered from the WebSocket only if this id was armed with the feed connected from ≤ slot start
    to ≥ slot end + grace, and the feed has sent a message after the slot end. Otherwise UNCOVERED → `finalAt(..., { ws })`
    falls back to the REST door exactly as before (src `rest`). A feed close, or no feed message for `ws.staleMs` (20 s),
    breaks coverage for every builder.
52. **Untraded.** A covered slot with no trade = `NO_TRADE` (untraded, no OHLC — never an invented price). A covered
    minute inside a traded bar counts in `untradedMinutes`. A minute the feed did not cover stays UNKNOWN.
53. **EMA history** for a WebSocket-decided bar = earlier days' REST bars + every earlier slot of the day, each FINAL from
    the WebSocket or (where uncovered) FINAL from the REST door; anything else → WAIT `HISTORY NOT FINAL`. Resolved slots
    are cached append-only, so a decision uses exactly the bars the previous decision used.
54. **Decision time.** ema-cross decides each 5-min bucket on a timer at close + grace + 150 ms (and still on every 3-s
    tick). The bucket's own sampled display candle closing after that decision is counted (`provisionalAfterFinal`), not
    logged as LATE_TICK; a sample that arrives after the decision still is a LATE_TICK.
55. **Latency.** Every stock alert carries `src` (`ws` / `rest`) and `latencyMs` = emission time − candle close. One row per
    alert + a `DAY_SUMMARY` row → `data/orb-scanner/ema-cross-latency-<day>.jsonl` (ema-cross's dir); `/api/orb-scanner/ema-cross`
    → `latency { stockAlerts {n, p50Sec, p90Sec, maxSec}, over30s, bySource, decisions }`.
56. **Reconcile (15:35).** Stocks: every WebSocket-decided 5-min bar vs the scanner's own REST minutes (already read by its
    sweep — no new call). Tolerance one tick (0.05) on o/h/l/c, 2 % on volume (§34). Every mismatching bar →
    `ema-cross-reconcile-<day>.jsonl`; an alert on it keeps everything and gets `reconcile {status, fields, ws, official}`.
    Bars after the last official minute (equity REST ends 15:14) = UNVERIFIABLE. Ladder contracts: reconciled from the rows
    ema-cross's evening cache lanes already read (15:40+). Index options: one governed REST read each after 15:35 (126).
57. **Options (T84).** One builder per contract: ema-cross's stock ladder (ATM ±3, ≈ 2,984) + NIFTY / BANKNIFTY / SENSEX
    ATM ± `universe.index_strikes_each_side` (10 → 126, fixed for the day from the price before the open). FINAL 1-min
    and 5-min answers each minute + grace; FINAL 1-min bars → `data/ema-scanner/ws-bars/<day>-1m.jsonl.gz`. alerts-engine
    prices a covered contract on its last FINAL 1-min close and lays the FINAL closes over the minute record (untraded
    minute = NaN; uncovered minute keeps the record). Volume / OI arrays stay the record's.
58. **Subscription budget.** option-config `wsEstimate` now counts the index ladder: 3,840 + 126 = **3,966 = 79.3 %** of
    5,000 (limit 90 % = 4,500); `universe.index_strikes_each_side` is now a WS key. At run time ws-bars never takes the
    live feed above 90 % of 5,000 (underlyings first, then the stock ladder, then index options) and refuses the index
    options whenever `wsEstimate` is over its line; refusals are counted in `/api/ema-scanner` `health.ws.subscription`.

### Evidence (test/ws-candles.test.js, 70 assertions, synthetic — no WebSocket trades were ever stored)
| Check | Result |
|---|---|
| boundary + grace | 09:20:01.499 WAIT, 09:20:01.500 FINAL; a 09:19:59 trade arriving 09:20:01.2 counts |
| late tick | arriving 09:20:01.6 → WS_LATE_TICK, not applied; answer frozen (same object) |
| poison / truncation | builder: 21 bars to 11:00 identical; ema-cross: alerts to 11:30 identical |
| latency | stock alert 1.65 s after the close (p50 = p90 = 1.65 s), src ws, 39/39 buckets on WS bars |
| untraded | covered slot with no trade → NO_TRADE (no OHLC); uncovered minute stays unknown |
| reconcile | 39 bars → 38 match, 1 mismatch (c, h) flagged on 2 alerts; alert otherwise byte-identical |
| budget | live feed capped at 4,500; index options refused when wsEstimate is over |
| replay | synthetic recording replayed 3× identical and equal to live |

**Real recorded day (2026-10-12, 213 stocks, 0 broker calls)** — `node tools/phase2-verify-day.js --day 2026-10-12 --only ema-cross-ws`
→ `reports/phase2-verify-2026-10-12-ema-cross-ws.json`. No trade ticks were ever stored, so each official minute is turned
into four exchange-stamped trades (o :05, extremes :20 / :40, c :55, received +300 ms) and fed through the production
`wsTick` → `finalAt({ ws })` → ema-cross boundary decision. Result: 15,336 bucket decisions, all from WebSocket bars;
**782 alerts (437 stock + 345 raw) identical to the REST-FINAL replay**, 0 repaints against the official candles,
poison and truncation at 12:00 identical (389 alerts), stock-alert latency p50 = p90 = 1.65 s (the REST-FINAL replay with
an assumed 20-s read delay: 26 s; measured live on 10-12: ≈ 3 min, p90 4.6 min). Verdict PASS. This proves the path on a
real day; it does not measure the live feed's accuracy (the ticks reproduce the official minutes by construction).

**Resource estimate** (synthetic full session, 3,110 option builders, 40 % of minutes traded, 3 trades each): + 89 MB heap
at 15:30, option minute job p50 2.3 ms / max 16 ms, `wsTick` 0.23 µs; 213-stock boundary decision 53 ms. Estimated.

### Not measured yet (Unknown until the first live session)
- Real exchange→bot delay vs the 1.5 s grace: if `WS_LATE_TICK` counts are high, raise `candles.close_grace_ms`
  through the config API (it only moves the WebSocket close; the REST door stays 5 s).
- Real WS-vs-official mismatch rate (the 15:35 reconcile will measure it per bar).
- Raw ticks are still not persisted (only FINAL option 1-min bars are), so a live = replay check on real ticks needs a
  tick recorder (not built tonight: ≈ 40 MB/day for the underlyings alone, estimated).
- S2 follow-up: the option-system page's WebSocket preview formula should add `breakdown.indexStrikesOnWs` (126).
