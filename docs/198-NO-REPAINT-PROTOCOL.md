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
