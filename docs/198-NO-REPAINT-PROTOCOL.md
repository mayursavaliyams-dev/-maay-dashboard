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

## §59 — T79: SENSEX options 1-min had 104 of 375 candles on 2026-10-12 — cause found, ours (S1, 2026-10-12 20:xx)

**Measured** (data/opt-candles/<day>.json, distinct minutes with a bar, any strike):

| Day | NIFTY | BANKNIFTY | SENSEX |
|---|---|---|---|
| 10-06 | 370 | 368 | 80 |
| 10-07 | 375 | 375 | 375 (a SENSEX page was open) |
| 10-08 | 362 | 356 | 77 |
| 10-09 | 338 | 337 | 75 |
| 10-12 | 375 | 375 | **104** (09:15, 09:20, 09:25 … one sample per 5 min, o = h = l = c; extra minutes 13:00-15:00 = page views) |

**Cause (Verified in code + data):** data/opt-candles is NOT built from the WebSocket. It is `server.js _recordOptCandle`,
fed only through `_updateOptHL` by snapshot builders (`_buildOptionSnapshot`, `/api/nifty|banknifty/options/analytics`,
`/api/option-chain-full`, the stock-quote route). alerts-engine polls NIFTY and BANKNIFTY through the two write-through
analytics routes every tick → 375/375. For SENSEX it polls `/api/options/analytics`, the Sensibull route that is
READ-ONLY toward the tracker (docs/143) → SENSEX was written only by warehouse-capture's `/api/options/chain?instrument=SENSEX`
every 300 s (`data/heartbeats.json` intervalMs 300000). The SENSEX broker chain itself arrived as often as NIFTY's (bot loop
reads `live.getOptionChain()` every 5 s; `/api/feed/index-chains` 20:49: SENSEX 28 arrivals vs NIFTY 33) — it was never
recorded. **Not** BSE / Dhan / WebSocket: no BSE segment throttle or disconnect is involved; the WebSocket option ladder
(T84) was not live on 10-12 at all (restart 20:02).

**WebSocket side checked (Verified by test):** SENSEX contracts resolve from the Dhan contract master to `BSE_FNO`
(e.g. 74500 CE 2026-10-15 → 1117383); `dhan-tick-feed.js` codes BSE_FNO = 8 (Dhan v2) and a FULL packet with segment byte 8
becomes tick `BSE_FNO:<id>`; ws-bars subscribes it on BSE_FNO. The old `dhan-ws-feed.js` (BSE_FNO coded 4, IDX_I 1 — wrong for
v2) is outside the bot's require graph. The SENSEX ATM ±10 ladder is built from 09:00 tomorrow (first live test 2026-10-13).

**Fix (live after the next restart):** `chain-arrival-recorder.js` — every broker index chain that ARRIVES at the connector
(`onChainArrival`, T68) is handed leg by leg to `_updateOptHL` (same call as the snapshot; its market-hours / zero-volume /
off-tick refusals stay). The connector always fetches the nearest expiry, so the INST|strike|TYPE key stays one contract.
Expected: SENSEX ≈ 375/375 minutes, still **sampled** bars (one REST chain sample per arrival, not trades).

**Coverage metric:** `/api/feed/index-chains` → `candleCoverage.{NIFTY,BANKNIFTY,SENSEX}` = { segment, bars:'sampled',
minutesWithBar, minutesElapsed, pct, maxGapMin, first, last, lastRecorded } and `wsOptions.bySegment[]` = WebSocket option
contracts per segment (NSE_FNO / BSE_FNO × STOCK / INDEX): contracts, withTrades, tradedMinutes, untradedMinutes.
Tests: test/chain-arrival-recorder.test.js (24).

**Open (not fixed here, owner/S1 decision):** alerts-engine's SENSEX chain is the Sensibull route whose fetcher says
"last market close" — SENSEX chain-based alerts may be reading a non-live chain. Proposed: point it at a broker
write-through SENSEX route (a signal-input change → its own task with a before/after replay).

## §60 — T78: what is still true after T83/T84 — which signal paths still read SAMPLED bars (S1, 2026-10-12 21:xx)

The Phase 2 FAIL of 10-12 (reports/phase2-verify-2026-10-12.md) was measured on the OLD sampled candles. After T83/T84
(live since the 20:02 restart) only these are built from **every WebSocket trade**: the EMA scanner's own stock / index
builders (WS layer, REST 1-min fallback), ema-cross's stock decisions (scanner FINAL bars), and the option builders of
ema-scanner/ws-bars.js (ema-cross stock ladder ATM ±3; NIFTY / BANKNIFTY / SENSEX ATM ±10). **Everything below is still
built from price SAMPLES** (REST chain polls, quoteBatch polls — the WS feed's latest snapshot is itself a sample when it
is polled) and now says so with `bars` in its API output (label only; no rule reads it):

| Path | API | bars |
|---|---|---|
| opt-candles + session H/L tracker (_optHL) | /api/opt-at-low, /verify, /accuracy, /api/hl-alerts, /api/early-signals | sampled |
| strike chart | /api/strike-chart | official (broker-history) / sampled (saved, live-ticks) |
| legacy snapshot candles | /api/multiconfirm/:inst, /api/signal/:inst | sampled |
| chain-poll engines | /api/gamma-blast/v2, /api/buylow/status, /api/trend-ride/status | sampled |
| market-data poller indicators | /api/market-data/indicators | sampled |
| alerts-engine | every alert row `.bars` (feed / stream / log): ws-trades (contract on FINAL WS minutes), sampled (opt-candles / blast-watch minutes, writing-flow), official (emaCross cards, chart-candle rules), null (chain / OI / news / system) | per alert |
| alerts-engine prob + scorecard | /api/alerts-engine/prob, /scorecard | sampled |
| iv-oi-ema | /table, /boards/multiplier, /option/:symbol | sampled |
| writing-flow | /board, /chart | sampled |
| blast-watch, stock-hl | /api/blast-watch, /api/stock-hl | sampled |
| ema-cross | every alert `.bars` (ws-trades / official); page candles `candleBars: 'sampled'` (display only) | per alert |
| T79 coverage | /api/feed/index-chains candleCoverage (sampled), wsOptions.bySegment (ws-trades) | — |

Already official (Dhan REST 1-min, unchanged, not relabelled — `bars` is a count there): /api/chart/candles,
chart-patterns, pattern-signals, ema-scanner cards / option crosses, highlow-zones, option-atl, iv-oi-ema chart.
Not labelled yet (mixed display paths, listed for a follow-up): /api/dashboard (historySource already says it),
/api/orb-scanner (signals decide on exact bars), /api/orb-scanner/options + /strategy (orbExact), ema-x (provider),
reversal-engine (scanner bars1m incl. sampled minutes), stock/server.js (separate stock bot), warehouse L2 history.

**Still true from the 10-12 FAIL:** every `sampled` path above can miss highs / lows (index-option OHLC 0–0.6 % match);
use official 1-min for any measurement. The WS-trade option bars are measured for the first time on 2026-10-13:
`node tools/phase2-verify-day.js --day 2026-10-13 --only ws-bars --dry` (plan, 0 calls), then after 15:45
`… --only ws-bars --fetch` (≤ 45 governed Dhan calls) → reports/phase2-verify-2026-10-13-ws-bars.json, same pass bar.

## §61 — T86: alerts-engine's SENSEX chain now comes from the broker (Dhan), not Sensibull last-close (S1, 2026-10-12 21:4x)

**Before (Verified — characterization test run before the change, output in backups/T86_2026-10-12/characterization-before.txt):**
`alerts-engine.readChains` read NIFTY / BANKNIFTY from `/api/nifty|banknifty/options/analytics` (Dhan, fetched through the
connector) but SENSEX from `/api/options/analytics` — the Sensibull route (`sensibull-fetcher.js` header: "last market
close"). The engine stamped every chain with its own POLL time (`at: t`), so the vendor's age was never seen.
**Measured** 21:35 IST: the route's `lastUpdated` = 15:32 IST, 363 min old, served as the current chain (expected after the
close; **intraday age Unknown** — not measurable with the market closed). Also measured: Sensibull sends `ltp` / `iv` as
STRINGS, so `isNum()` refused every SENSEX IV — the SENSEX IV rules never had an IV.

**After (live at the next restart):**

| Piece | Change |
|---|---|
| `dhan-connector.js` | `peekChain(inst)` → the cached `{ at, data }` or null. Never fetches. |
| `server.js` | `GET /api/index-chain/latest?inst=NIFTY|BANKNIFTY|SENSEX` — the chain the bot loop already fetched (bot loop reads SENSEX every ~4.5 s in market hours; oi-snap every 60 s). No fetch, no await → **0 extra chain-lane calls**. Returns `source, segment (BSE_FNO), fetched:false, bars:'sampled', expiry, spotPrice, atmStrike, chainAt, chainAgeSec, optionChain[]`; 503 `NO_CHAIN` when nothing is held (or another connector). NIFTY / BANKNIFTY analytics now also return `chainAt` + `source` (label only). |
| `alerts-engine.js` | `CHAIN_SOURCES`: SENSEX → `/api/index-chain/latest?inst=SENSEX`, chainAt required. One rule for all three: `chainAt` older than `CHAIN_MAX_AGE_MS` = 60 s → stale → chain null. Chain objects + input panel carry `chainAt, ageSec, stale, source, bars:'sampled', url`. `at` stays the poll time (history grid unchanged). |
| fail closed | SENSEX unavailable / stale / undated / route missing → input `chain:SENSEX` = "SENSEX input unavailable — no SENSEX alerts (…)", and `contracts()` gives **no** SENSEX contracts (the minute-record put-call-parity fallback is NOT used for SENSEX; NIFTY / BANKNIFTY keep it). The Sensibull route is named nowhere in alerts-engine.js. SENSEX alerts from official 5-min candles (`/api/chart/candles`) are not chain inputs and are unchanged. |

**Expected effect on 10-13 (Estimated):** SENSEX chain alerts (walls, IV, OI-mismatch, writing-flow, candidates) now see
the live broker chain; SENSEX IV rules can fire for the first time (Dhan IV is numeric); all SENSEX strikes the broker
returns are rows (Sensibull gave ATM ±10). Before the restart the old engine keeps reading Sensibull.
**Risk:** if the bot loop is stopped (`botRunning` false) only the 60 s oi-snap read refreshes the SENSEX cache → age near
the 60 s limit → SENSEX may flap unavailable. That is the fail-closed side by design.

**Other consumers of Sensibull data (report; labelled `source:'sensibull-last-close'` where cheap):**

| Consumer | Shows last-close as live? | Label |
|---|---|---|
| `/api/options/analytics` (pages: none in public/ except the smoke list) | yes — `priceAt` is "now" | `source` added (already had `priceSource.note`) |
| `/api/options/gamma-blast` (command.html, command-pro.html, `?ai=1` → Claude prompt) | yes — SENSEX gamma alert + AI advisory on Sensibull chain | `source` added |
| `/api/position` (SENSEX paper position; command.html, trade.html) | **yes — and it is a RISK path:** the moving stop is moved on the Sensibull LTP with `stale:false` (and LTP is a string) | `source` added; **fix = follow-up task (risk path → characterization test first)** |
| pattern-signals SENSEX (`PS_INSTS.SENSEX.analytics` → `/api/options/analytics`: OI, PCR, max pain, ATM) | yes, inside the verdict | not labelled (internal object; follow-up) |
| `/api/selftest` chainSx | it PASSes on a Sensibull chain | detail now says "(Sensibull, last close — T86)" + `source` |
| `free-chain.js` (live-connector.js only — not the selected Dhan connector) | n/a while Dhan is the connector | none |

Tests: test/alerts-sensex-chain.test.js (22: measured facts, route, fresh / stale / undated / 503 / 404, NIFTY labels,
no SENSEX minute fallback, route + peek never fetch, labels present); alerts-engine 173 (non-trading-day guard now also
covers `index-chain/latest`). Backups: backups/T86_2026-10-12/.

## §62 — T88: the last SENSEX readers of Sensibull last-close now read the Dhan chain (S1, 2026-10-12 22:5x)

**Before (Verified — stage-1 characterization on the unfixed code, 6 assertions passed; kept in
backups/T88_2026-10-12/t88.characterization.test.js + characterization-before.txt):**
- `GET /api/options/gamma-blast` read `getChainAroundATM` (Sensibull) after a `getLivePrice()` quote; a 6 h-old vendor
  chain answered 200 with a blast, `source:'sensibull-last-close'`, no `stale`, no age. `?ai=1` sent that chain to the
  Claude advisory (with `changeOI` always 0 — the Sensibull path never had it).
- `/api/selftest` `chainSx` PASSed on `/api/options/analytics` (Sensibull) with no age.
- pattern-signals SENSEX (`PS_INSTS.SENSEX.analytics = '/api/options/analytics'`): OI / PCR / max pain inside the verdict
  came from Sensibull, no source, no stale flag.

**After (live at the next restart):** new `sensex-dhan-chain.js` — `readSensexChain(live)` = `live.peekChain('SENSEX')`
(cache read, no fetch, no await → **0 extra Dhan calls**), the T86/T87 rule: `chainAt` set and ≤ 60 s old, else
unavailable with a reason. Never a Sensibull fallback.

| Consumer | Now | Fail closed |
|---|---|---|
| `/api/options/gamma-blast` | Dhan chain ATM ±10 (same window as Sensibull) into a FRESH `OptionAnalyzer` (the shared one is no longer re-initialised); spot = the chain's own underlying (the `getLivePrice()` quote read is gone); response `source:'dhan-chain', fetched:false, chainAt, chainAgeSec, maxAgeSec:60, stale:false`. AI advisory gets real `changeOI`. | stale / undated / none / no peek / throw / no underlying → **503 `SENSEX_INPUT_UNAVAILABLE`, stale:true**, "SENSEX input unavailable — …", no blast, **no AI call** |
| `/api/selftest` chainSx | PASS "N strikes (Dhan chain, X s old)", stale:false | held but stale/undated → WARN stale:true (normal after the close); nothing held → FAIL |
| pattern-signals SENSEX | `PS_INSTS.SENSEX = { analytics:null, dhanChainPeek:true }`; `_psFetchAnalytics` computes PCR / bias / max pain / avg IV from the chain with the NIFTY route's arithmetic; read fresh every call (no 30 s cache); labelled `source:'dhan-chain', chainAt, ageSec`. `/api/pattern-signals` rows add `oiSource`, `oiChainAgeSec`, `oiUnavailable`. | throws `SENSEX_INPUT_UNAVAILABLE` → every caller already maps a throw to "no analytics" (`oiAvailable:false`); the reason is in `oiUnavailable` |
| `/api/options/analytics` (command.html, command-pro.html) | NOT moved (the pages read the whole Sensibull analytics object) | always `stale:true` + `staleReason` (Sensibull = last market close; live chain = `/api/index-chain/latest?inst=SENSEX`) |

**Expected effect on 10-13 (Estimated):** in market hours the bot loop refreshes the SENSEX chain about every 4.5 s, so
all three should be fresh; after the close they say "SENSEX input unavailable". **Risk:** the bot loop stopped → only the
60 s oi-snap refresh → may flap (fail-closed by design). **Unknown:** intraday SENSEX gamma-blast output on Dhan data vs
the old Sensibull output — not measurable with the market closed.

Tests: test/sensex-dhan-chain-t88.test.js (39: reader fresh / 59 / 61 / stale / none / no peek / throw / undated ×4;
analyzer window + numeric LTPs; pattern arithmetic; route fresh + `?ai=1` + 7 fail-closed cases; selftest PASS / WARN /
FAIL; pattern SENSEX fresh / stale / no cache / NIFTY unchanged; analytics stale:true); alerts-sensex-chain now 24. The
stage-1 file FAILS on the fixed code as it should (characterization-after-fix.txt). Backups: backups/T88_2026-10-12/.

## §63 — T80: the "54 duplicate card ids" were the scanner's own pick lines, counted as cards by the verifier (S1, 2026-10-12 22:5x)

**Measured (Verified, data/ema-scanner/cards-2026-10-12.jsonl):** 2216 lines = 2162 EVENT lines + 54 `_update` lines.
All 54 "duplicate" ids are an event line followed by its `_update` (the option pick, written as a second line for the
same id — ema-scanner/index.js `saveCard` / `loadCards`, docs/199 D1/D2). 0 ids with two event lines; 0 ids sharing
(symbol, tf, bar close, side); every id = `SYMBOL_<tf>M_<bar close IST>_<side>` from the card's own fields. So it was
**not** a restart re-emit, **not** two timeframes sharing an id (tf is in the id), **not** a late tick.
`tools/phase2-verify-day.js` counted every LINE as a card — the 54 picked cards were also counted twice in repaint
`fired` (108 → really 54).

**Fix (the reader, not the scanner):** `tools/phase2-compare.js cardLedger(lines)` reads the ledger like `loadCards`: one
card per event; reports a second EVENT for an id (`dupEventIds`), two ids for one (symbol, tf, close, side) (`keyClash`),
an `_update` that changes cross/state/close/tf/barEnd/score (`updateMismatch`), an `_update` without an event
(`orphanUpdates`). The verifier uses it. The scanner's write-once guard (`st.ids`, restart reloads the ledger → a
re-emit is refused and counted in `health.duplicateRefused`) was already right and is covered by
test/ema-scanner-live.test.js ("restart … nothing duplicated", 178).

**Re-run 10-12 (0 Dhan calls, cached bars):** cards 2162, grid / barEnd / id-time / calc / emit 2162/2162, **dupIds 0**,
keyClash 0, updateMismatch 0, orphans 0, repaint 0 of 2162 (fired 54). C4 for scanner cards: FAIL → **PASS**. The other
Phase 2 FAILs (C1/C2/C3, ema-cross repaint) are unchanged. Tests: test/card-ledger-t80.test.js (11, 3 measured on the
real ledger, skipped when absent). Backups: backups/T80_2026-10-12/.

## §64 — T132: the alert scorecard and the 2X/5X census re-run on OFFICIAL 1-min bars (S1, 2026-10-13 01:4x)

**Why.** Both measurements priced every option on SAMPLED minutes (index: data/opt-candles = REST chain polls; stock:
data/blast-watch/min = one LTP a minute). Phase 2 (10-12) found sampled index-option OHLC equal to the official 1-min
bar on only 0-0.6 % of minutes, so +40 % / SL / 2X hits could be wrong (T78 rule: official 1-min for any measurement).

**How (method unchanged, only the bars swapped).** `tools/official-option-bars.js` fetched Dhan official 1-min candles
(POST /v2/charts/intraday via the governed dhan-history module, chart gap 1.6 s, no Upstox/5paisa fallback, token held
once, never minted) for, in priority order: (1) every sampled contract whose best move reached >= 1.5X (1,099), (2) every
P1/P2 alert's own contract (537), (3) the random-side mirror contracts (532, cut by the budget in a seeded random
order). One call covers 10-09 and 10-12 (one 5-day window). Stored as bt-data/official-opt-1min/<day>.json.gz.
`alert-scorecard.js --bars official` and `tools/capture-census.js <day> --bars official` keep the SAME contract
universe, ATM pick, mirror strike, costs, seeded random side (B0/p95/pct), random-time recall, flat-print rule (index)
and ">= 1 lot traded in the minute" rule (stock; now the minute's own volume). A contract without official bars is
UNMEASURED with the reason, never priced on sampled bars. Outputs carry `bars:'official'`:
data/alerts-engine/scorecard-official.json, data/capture-census/official/<day>.json; the sampled files are unchanged.
`tools/official-compare.js` writes the side-by-side (reports/official-compare-2026-10-13.json) with Wilson 95 % intervals.

**Dhan calls: 1,933** (3 trial + 1,930), 0 failures, 0 rate refusals, 915,077 bars, finished 01:42 IST.

**Coverage (Measured).** Index contracts 537 / 1,175 (45.7 %), stock 1,905 / 5,988 (31.8 %) of the sampled universe;
every alerted own contract (scorecard premium measured 2,096 vs 2,092 sampled); mirrors ~56 % -> paired n 1,038 vs
1,238 (stock 689 / 887). Every sampled 2X contract (251/251) has official bars. 16 contracts: Dhan returned no bar.
Sanity: same contract/expiry — sampled prices sit inside the official bar range on 99.7 % (index) / 98 % (stock) of
minutes; median close difference 0.6 % (index) / 0 % (stock).

**Results (10-09 + 10-12).**

| | sampled | official |
|---|---|---|
| Scorecard PF after costs, all P1/P2 | 0.53 | 0.54 |
| — INDEX / STOCK | 0.62 / 0.48 | 0.59 / 0.52 |
| Paired PF vs random B0 / p95 (all) | 0.72 vs 0.41 / 0.45 | 0.77 vs 0.43 / 0.48 |
| Beats random (PF > p95) | yes | yes |
| 2X / SL / +40 % (own leg) | 2.4 / 15.2 / 11.1 % | 2.6 / 15.9 / 11.8 % |
| Census 2X moves / 5X moves | 251 / 0 | 294 / 3 (lower bound) |
| Early recall all (random ~12 %) | 28.7 % | 31.0 % |
| — INDEX (random ~10 % / ~7 %) | 71.1 % | 73.6 % |
| — STOCK (random ~14 %) | 5.0 % | 5.4 % (below random) |

Verdicts unchanged: the alerts lose money after costs on both bar types; the side choice beats a random side; index
"early" recall comes from 2-3 morning squeeze alerts (4 of 7 clusters); stock recall is below random. 245 of 251 sampled
2X moves are confirmed on official bars; 49 more appear only on official bars (sampled minutes missed the wick); one
sampled 4.19X (BANKNIFTY 63500 CE 10-12) never traded above 1.45X. The census moved > 10 % (2X moves +17 %, 5X 0 -> 3).
Lower bound: of 978 fetched contracts whose sampled best was < 1.5X, 3 reached official 2X (0.3 %, Wilson 0.1-0.9 %) ->
~14 more 2X moves may sit in the ~4,700 unfetched contract-days (Estimated; that probe is not a random sample).

**Not done / next.** 10-13 (today) after 15:45: `node tools/official-option-bars.js --days 2026-10-13 --fetch --max 400`
(T132's 400 calls/day; partial coverage stated) then the two `--bars official` builds and official-compare. The two API
routes (`/api/alerts-engine/scorecard?bars=official`, `/api/alerts-engine/capture?bars=official&day=`) are in
alerts-engine.mount.js and go live at S1's next restart. Reports (Gujarati): reports/alert-scorecard-official-2026-10-13.md,
reports/capture-census-official-2026-10-13.md. Tests: alert-scorecard 59 (+11), capture-census 62 (+6),
official-option-bars 11 (new), bars-labels 26 (scorecard label now read from the file). Backups: backups/T132_2026-10-13/.

## §65 — T199: fetch order own → mirror → census + an evening deadline that works (S1, 2026-10-19 18:0x)

**Why.** The 10-13 plan (`bt-data/official-opt-1min/plan-2026-10-13.json`, 1,612 contracts: census 926 / own 295 / mirror 391)
is sorted census first, so any capped fetch (T132 used 400 per day) spent the whole cap on census legs and measured 0
alerted contracts. Nightly 10-14 decision: own → mirror → census, cap ≤ 1,000 calls per session day (S1 tools share);
census legs past the cap stay "not fetched" (unmeasured), never counted as misses.

**Found while preparing it.** The fetch deadline test was `now >= deadline && now < 15:30`: right for the morning
default (08:30 — an evening start runs through the night), but an EVENING deadline such as 18:36 could never be
reached, so an evening fetch ran on past the loop stop time. Now: a deadline < 15:30 behaves as before; a deadline
≥ 15:30 is reached at/after it or once past midnight.

**How.** `--order own,mirror,census` (names: census | own | mirror; an unknown name is refused) re-sorts the plan by
priority only; inside a priority the plan seeded-shuffle order is kept (stable), so a cap still drops a random subset.
No `--order` = the old order. Example: `node tools/official-option-bars.js --days 2026-10-13 --reuse-plan --fetch
--order own,mirror,census --max 1000 --deadline 18:36`. Test: official-bars-order-t199 11 (failed first: helpers missing).
Backup: backups/s1-t199-1815_2026-10-19/. No server code; nothing to restart.

## §66 — T136: /api/options/analytics retired → 410 ROUTE_RETIRED (S1, 2026-10-19 23:0x)

**Why.** It was the last Sensibull route (§62): the vendor's own fetcher calls its data "last market close", so since
T88 every answer carried `stale:true`. Its only readers were public/command.html + command-pro.html, both
data-retired (T8). Step 1 (10-14 08:4x, grep of *.js / *.html / *.json / *.mjs / *.afl outside backups, archive,
deprecated, dist, reports, tmp): **0 live callers** — no page, no server self-fetch, no AFL. Re-checked 10-19 23:0x:
the only list entry left is public/_smoke-routes.json (S2-owned, T148). `/api/nifty/options/analytics` and
`/api/banknifty/options/analytics` (Dhan) are different routes and unchanged.

**What it answers now.** `GET /api/options/analytics` → **410** `{ ok:false, code:'ROUTE_RETIRED', reason, use:
'/api/index-chain/latest', example: '/api/index-chain/latest?inst=SENSEX' }`. No chain, price or vendor field. The
handler is synchronous and reads nothing (no Sensibull fetch, no live price, no option-analyzer, no H/L tracker).
A 410 instead of deleting the route: a bare "Cannot GET" reads like a broken build (same rule as T223). The
`getChainAroundATM` import in server.js now has no caller; left in place (no behaviour, smallest change).

**Tests.** New `test/options-analytics-retired-t136.test.js` (10; cuts the handler out of server.js and runs it on a
fake res) — failed first on the old route. The four suites that sliced the old route body changed in the same commit:
data-truth (§7 code count + §8), spike-filter §3 (0 `_withLegHistory` calls now, was 2 read-only), alerts-sensex-chain
(the last Sensibull route is retired), sensex-dhan-chain-t88 D. Backup: backups/s1-t136-2314_2026-10-19/.

**Live** only at the next bot restart (after the close, ≤ 1/hour). S2 T148 can then swap the route-smoke entry to
`/api/index-chain/latest` (before the restart the old route still answers 200 stale:true).

## §67 — T263: "no BANKNIFTY quote" → 503 NO_QUOTE, not 500 (S1, 2026-10-21 08:5x)

**Why.** S2 14:0x (10-20 holiday sweep) saw three BANKNIFTY routes answer 500 on every page poll after the 13:15
boot, while the NIFTY twins answered 200 MARKET_CLOSED_HOLIDAY. **Measured** (data/logs/server.log, the four boots
10-19 22:47 → 10-21 08:49): after the 10-20 13:15 and 16:40 boots the `[banknifty] fetch error:` line says
"Dhan returned no usable price for BANKNIFTY" 28 times and "no usable price" for NIFTY / SENSEX 0 times — Dhan's
one IDX_I quote batch (dhan-connector `_allIndexPrices`) carried NIFTY + SENSEX but no usable BANKNIFTY price on the
holiday, and nothing was cached since boot. Older lines in the same log: "quote timed out after 2500ms" 23, Dhan
quote 429 7. After the 10-21 08:49 trading-day boot: 0 errors, `GET /api/banknifty` 200 (08:54). Why Dhan sent no
BANKNIFTY price on the holiday: Unknown (not fetched again; 0 Dhan calls by this change).

**What it answers now.**
- `GET /api/banknifty`: no live quote AND no quote recorded since boot → **503** `{ error:'Failed to fetch BANKNIFTY
  data', code:'NO_QUOTE', reason:'no BANKNIFTY quote from the feed and none recorded since boot (<feed message>)',
  marketOpen, marketStatus }`. Same `error` text as before; no price field. A recorded quote still answers 200
  `source:'cache'`; a live quote 200 `source:'dhan'` (unchanged). The console line is unchanged.
- `GET /api/trade-plan/:inst`: an error whose message is exactly "No recorded <INDEX> quote is available" (thrown by
  getLive*Price) → **503** `{ ok:false, error, code:'NO_QUOTE' }`; every other failure stays 500 (a real fault is not
  hidden).
- Not changed: `GET /api/options/snapshot?instrument=BANKNIFTY` (500 OPTION_SNAPSHOT_FAILED on the holiday) — its
  failing step was not measured (chain vs price); left for a measured look on the next holiday/no-quote boot.

**Tests.** New `test/banknifty-no-quote-t263.test.js` (14; cuts both handlers out of server.js and runs them on a
fake res with stubbed free variables) — failed first on the old code ("no quote and no cache → 503"). Unchanged and
passing: contract-expiry-t177, dashboard-data, fail-closed-t11, trade-planner, ui-dash-trade, ui-smoke-routes,
testing-rule, repo-integrity, perf-budget, route-snapshot, data-path-overrides, doc-numbering. Backup:
backups/s1-t263-0859_2026-10-21/server.js.

**Live** only at the next bot restart (after the close, ≤ 1/hour; written before the 09:15 open, no market-hours
restart). Pages: S2 said they stay error-free either way; a page may now show "no data yet" on `code:'NO_QUOTE'`.

**Side fix in the same commit (full suite 09:01–09:05: 433/434).** test/docker-context failed: build context 18,075.6 MB
(limit 40 MB) — outputs/ (offline research outputs, 18,052.8 MB) was not in .dockerignore. Added `outputs` (no root *.js
reads outputs/ at runtime) → 22.8 MB, docker-context 25/25. No limit raised.
