# 223 — Auto Chart Pack (backend P0–P3)

Status: **built and tested, NOT mounted yet** (server.js is untouched; §9 has the exact mount lines).
Date: 2026-10-10 (S1 night work order, step 6). Paper / information only: every object is `INFO_ONLY`, never a
CALL/PUT, never an order. Owner's request: *"Auto Chart Pack backend P0–P3: discovery, M1 EMA auto signals,
pivots/zigzag, M2 trendlines, M3 fib + no-repaint replay tests. API /api/autochart. All rules INFO_ONLY."*

No detailed spec file exists. This document is the reading that was implemented. Every assumption is listed in §8.

Evidence grades: **Verified** (code read or driven and outcome observed), **Measured** (counted on data),
**Assumption** (a choice made here; owner may change it).

## Files

| File | Role |
|---|---|
| `autochart.js` | Engine: `compute()` (one causal pass over closed bars), `build()` (the API answer), recorded loaders |
| `autochart.mount.js` | HTTP: `GET /api/autochart`, `GET /api/autochart/config` |
| `config/autochart.json` | Every threshold of the pack (pivots, zigzag, trendlines, fib ratios, windows, sources) |
| `test/autochart.test.js` | 79 checks: replay, poison, truncation, `at` exactness, lag, trendline rules, fib, CPR, EMA parity, HTTP, real data |
| `test/ema-scanner.test.js` | one allow-list entry added (`autochart.js: 4`, `test/autochart.test.js: 3`), because the pack reads the scanner's modules |

## 1. P0 — discovery: what the bot already has for charts (Verified by reading)

| Asset | Where | What the pack does with it |
|---|---|---|
| Candle API | `server.js` `GET /api/chart/candles` (`symbol`, `tf` 1/3/5/15/30/60/120, `days` ≤ 20, `strike/type/expiry` for options). Dhan `/v2/charts/intraday` via `dhan-history`, 30 s cache, contract-master resolution, refuses unlisted strikes. | **Reused as the live source.** The pack asks it for `tf=1` (1-minute) in-process through `deps.fetch` (server's `_stFetch`). No new broker path, no new token use. |
| Candle grid | `ema-scanner/candles.js` `aggregate()` (09:15 anchor, bar `t` = slot START, null volume stays null, `gapBefore`), `closedBars()` (end + `finalizeLagSec` 5 s) | **Reused.** The only door from 1-minute bars to 3/5/15/60/D bars and the only "is it closed?" rule. |
| Indicators | `ema-scanner/indicators.js` `ema()` (TradingView `ta.ema`, SMA seed), `atr()` | **Reused.** No second EMA. Periods 9/21/50, seed, ATR period all read from `config/ema-scanner.json`. |
| Scanner crosses | `ema-scanner/signals.js` `crossAt()` (UP: EMA9[i−1] ≤ EMA21[i−1] (float-tolerant) and EMA9[i] > EMA21[i]); scanner warm-up `warmup.minBars` = 200 | **Reused** for M1. Cross time = candle CLOSE (docs/198 §7). Same 200-bar warm-up. |
| Chart page | `public/chart-any.html` (Lightweight Charts; EMA 9/21/50/200 from `/api/chart/candles`; `?tf=&at=` deep link focuses a candle; writing-flow overlays via `createPriceLine` and markers) | Not edited (S2 owns pages). The answer is shaped for that page: time anchors + prices, price levels, marker-ready events. |
| Writing overlays | `writing-flow.mount.js` `GET /api/writing-flow/chart` + `public/js/writing-overlay.js` (price lines, markers, `mergeMarkers`) | Pattern to copy in S2's layer UI (price lines for CPR/fib, markers for crosses/pivots). |
| Swings elsewhere | `smart-money.js` `swings()` / `marketStructure()` | **Not reused — finding:** `marketStructure()` adopts a swing at bar `i` as soon as `swing.i <= i`, but a k-bar fractal is only knowable at `i + k`. That is a look-ahead (a repaint on a live chart). Recorded here, not fixed (out of this step's scope; `/api/smart-money/:inst` uses it). |
| Recorded 1-minute data | `bt-data/stock-1min/<SYM>.json.gz` (100 F&O stocks, ~1 year, Dhan), `bt-data/<index>-1min.json` (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX from 2025-09-01), `data/opt-candles/<day>.json` (index option premiums, ~40 days, key `NIFTY|22000|CE`) | **Recorded source** for replay (`at` in the past). Read only. |

## 2. API

```
GET /api/autochart?symbol=NIFTY&tf=5&at=<epoch s|ms>&layers=ema,pivots,zigzag,trendlines,fib,cpr
                  [&strike=22000&type=CE&expiry=YYYY-MM-DD]   option premium chart
                  [&src=auto|live|recorded]                    default auto
                  [&since=<epoch>] [&sessions=N] [&candles=1]
GET /api/autochart/config      the pack config + the scanner values it borrows (EMA periods, seed, ATR, warm-up, lag)
```

* `tf`: `3 | 5 | 15 | 60 | D`. `D` = one bar per session (09:15–15:30), built by the same `aggregate()`.
* `at`: the decision time. Seconds (< 1e12) or milliseconds. Absent = now. The answer uses only candles that were
  CLOSED at `at` (bar end + 5 s ≤ `at`); 1-minute bars starting at or after `at` are dropped before anything else.
* `layers`: any subset; default all six. Unknown layer → 400.
* `src=auto`: `at` given and the recorded file reaches it → **recorded** (history starts at the file's first bar,
  so the EMA seed and early swings are fixed forever); otherwise **live** (`/api/chart/candles?tf=1&days=15|20`).
* Display window: objects created in the last `sessions` (default 5) sessions of the data **plus every ACTIVE
  object**. `since=` pins it; `sessions=0` = everything. Dropping out of the window is a display filter, not a repaint.
* `candles=1` adds the closed bars used (`[t, o, h, l, c]`, slot-start `t`).

### Answer shape (abridged)

```
{ ok, info: "INFO_ONLY", note, symbol, tf, tfMinutes, at,
  asOf: { lastClosed:{t,end}, barsSinceCross:{ "9x21": n, "21x50": n }, trendlineAt:[{id,t,price}], activeFib },
  bars, warm, warmBars, firstBar, window:{since}, source:{kind, detail, windowAnchored, coverage, ...},
  layers: {
    ema:        { periods:[9,21,50], seed:"sma", warmBars:200, series:{9:[[t,v]],21:[...],50:[...]}, crosses:[obj] },
    pivots:     [obj], zigzag: [obj], trendlines: [obj], fib: [obj], cpr: [obj] },
  definitions: {...} }
```

### Every object

`{ id, layer, kind, info:"INFO_ONLY", createdAt, confirmedAt, status, events:[{type, at, ...}], ...anchors }`

* Times are epoch ms. `anchor.t` = the candle's slot START; `anchor.end`, `createdAt`, `confirmedAt`, `event.at` =
  a candle CLOSE. `createdAt === confirmedAt` for every object: nothing provisional is ever returned.
* An object is in the answer from `at ≥ createdAt + finalizeLagSec` (Verified by test: absent 1 ms before, present at it).
* After creation the object never changes except: `status` and appended `events`, each event stamped with the close
  of the candle that caused it.

| Layer | kind | id | Status machine |
|---|---|---|---|
| ema | `EMA_CROSS` | `SYM_5M_2026-10-09T10:35_BULL` (docs/198 §33) for 9/21; `…_BULL_E21x50` for 21/50 | `CONFIRMED` |
| pivots | `SWING_HIGH` / `SWING_LOW` | `SYM_5M_PV_H_<swing slot IST>` | `CONFIRMED` |
| zigzag | `ZIGZAG_VERTEX`, `ZIGZAG_LEG` | `SYM_5M_ZZ_H_<slot>`, `SYM_5M_LEG_<from>_<to>` | `FINAL` |
| trendlines | `SUPPORT` / `RESISTANCE` | `SYM_5M_TL_SUP_<a1>_<a2>` | `ACTIVE` → `BROKEN` \| `EXPIRED`; `TOUCH` events |
| fib | `FIB_RETRACEMENT_EXTENSION` | `SYM_5M_FIB_<from>_<to>` | `ACTIVE` → `SUPERSEDED` |
| cpr | `FLOOR_PIVOTS_CPR` | `SYM_5M_CPR_<basisDay>` | `CONFIRMED` |

`asOf` holds values that depend on `at` by definition (bars since the last cross; where each active line is at the
last closed candle). They are NOT part of any object, so they do not break the no-repaint rule.

## 3. M1 — EMA 9/21/50 auto signals

* EMA series: `indicators.ema(closes, p, cfg.indicators.emaSeed)` over the closed bars, p = scanner
  `emaFast/emaSlow/emaTrend` (9/21/50). Test: series identical, element by element, to a direct call.
* Crosses: `signals.crossAt(E[f], E[s], i)` for pairs `[fast, slow]` (the scanner's cross) and `[slow, trend]`
  (config `ema.crossPairs`). Only for `i + 1 ≥ warmup.minBars` (200) — the scanner's warm-up. Test: the 9/21 cross
  list equals `crossAt` run directly, after warm-up.
* Cross time = close of the cross candle. Fields: `pair, direction BULL|BEAR, crossTime, candle{t,end}, price
  (close), emaFast, emaSlow, gapBefore` (true when the candle follows a hole in the data — the scanner WAITs there).
* `barsSinceCross` (in `asOf`): 0 = the cross candle is the latest closed candle — the scanner's `barsAfter` convention.

## 4. P1 — pivots and zigzag

* **Swing high** at bar c: `high[c]` strictly above each of the `left` (5) bars before and ≥ each of the `right` (5)
  bars after (the first of two equal highs wins). Low mirrored. Decided at the close of bar `c + right`:
  `confirmedAt` = that close, `lagBars` = 5, `anchor` = the swing candle. Test: not present when bar c+4 closes,
  present when bar c+5 closes.
* An outside bar can be both; intrabar order is unknown, so a green bar is fed low-then-high, a red bar high-then-low.
* **Zigzag** on the confirmed pivots: the latest candidate vertex may still be replaced by a more extreme same-type
  pivot, so it is **never returned**. It becomes `FINAL` (and is returned) only when an opposite confirmed pivot at
  least `minSwingAtr` (1.5) × ATR(14) away arrives; `createdAt` = that pivot's confirmation close. A leg is returned
  when its end vertex is final. Pivots confirmed while ATR does not exist yet (first 13 bars) are not fed.

## 5. M2 — trendlines

* Support = two confirmed swing LOWS with a **rising** slope; resistance = two confirmed swing HIGHS with a
  **falling** slope. The two anchors are the 2 required touches (`touchesAtCreation` also counts earlier pivots
  within tolerance between the anchors).
* Built when the second pivot is confirmed, pairing it with the nearest earlier same-type pivot (up to
  `lookbackPivots` 3, span 5–150 bars) that gives a valid line. Valid = no candle CLOSE from the first anchor up to the
  confirming bar is beyond the line (more than `breakTolAtr` × ATR; 0 today).
* Line value at bar k = `p1 + slopePerBar × (k − k1)` in **closed-bar counts** (the chart's time scale skips nights,
  so bar index, not clock time, is the x axis — same as Lightweight Charts).
* `BROKEN`: the first closed candle whose CLOSE is beyond the line; event `{at, t, close, lineAt}`. `EXPIRED`: more
  than `maxAgeBars` (300) after the second anchor. Broken/expired lines stay in the answer with their anchors.
* `TOUCH`: a later same-type pivot within `touchTolAtr` (0.15) × ATR of an active line → event stamped at that
  pivot's confirmation; such a pivot does not start a second, almost identical line.

## 6. M3 — Fibonacci and CPR

* Fib from every FINAL zigzag leg A→B: retracement r at `B − r(B − A)` for r ∈ {0, .236, .382, .5, .618, .786, 1};
  extension e at `A + e(B − A)` for e ∈ {1.272, 1.618, 2.618}. Born with its leg; the previous fib becomes
  `SUPERSEDED` at the new leg's time. Exactly one fib is ACTIVE ("the last confirmed swing"). Test: 100→200 gives
  61.8 % = 138.2 and 161.8 % = 261.8; 200→100 gives 161.8 and 38.2.
* CPR / classic floor pivots from the previous session's H/L/C: P = (H+L+C)/3, BC = (H+L)/2, TC = 2P − BC (reported
  as top/bottom), R1 = 2P − L, S1 = 2P − H, R2 = P + (H−L), S2 = P − (H−L), R3 = H + 2(P−L), S3 = L − 2(H−P),
  `widthPct`. Created at the basis session's 15:30 close. `basisComplete: false` when the data for that day ended
  before 15:30 (Dhan equity intraday stops at 15:14 — the close used is the 15:14 close). `appliesTo` = "the next
  session after basisDay" (the next trading date is not guessed).

## 7. No-repaint evidence (Measured, `node test/autochart.test.js`: 79 passed)

| Test | Result |
|---|---|
| Replay: 7-day seeded walk, 525 closed 5-min bars fed one at a time | 0 objects disappeared / changed core / rewrote history / appeared late; every new event stamped with its own bar close; states CONFIRMED, FINAL, ACTIVE, BROKEN, SUPERSEDED all seen; 201 objects, 60 state events |
| Future-data poison, 15 decision times | every 1-minute bar after the last closed candle rewritten (×3, ×0.2, alternating) → answer at T identical (deep-equal, whole payload) |
| Truncation, 24 cut points | data ending at T, and data ending at the last closed candle, = full data at T |
| `at` exactness, 40 objects | absent 1 ms before `createdAt + 5 s`, present at it |
| Real data, RELIANCE (bt-data, last 12 sessions as history) | 150 closed 5-min bars of the last 2 sessions replayed: 0 repaints over 435 objects; poison at 6 times: identical |
| Mutation check (done once, reverted) | moving the pivot test one bar into the future made the replay test FAIL — the guard bites |
| Speed (Measured once) | RELIANCE 5m, full year 18,377 bars: 156 ms; NIFTY 3m, 33,979 bars: 378 ms; answers cached 30 s |

## 8. Assumptions and limits (owner may change any of these)

1. **"P0–P3, M1–M3"** read as: P0 discovery, P1 pivots/zigzag, M1 EMA signals, M2 trendlines, M3 fib + CPR, plus the
   tests. No spec file exists.
2. **EMA crosses after warm-up only** (200 bars, the scanner's rule). Consequence (Measured): on the live source a
   60-minute chart has ~100 bars in 20 calendar days (7 per session) and a D chart ~14, so **no crosses appear there on live**; `src=recorded`
   (one year) has them. The answer says `warm:false` and `warmBars` instead of inventing crosses.
3. **Live EMA seed slides with the calendar**: the live window is "last 15 (or 20) calendar days", the same as the
   chart page and the scanner, so the first bar moves every day. After 200 bars the seed weighs ~5e-9 in EMA21 (config
   note), so crosses do not move in practice, but a zigzag/trendline in the first swings of the window can differ from
   yesterday's answer. Replay (`at` given) therefore prefers the recorded files, whose start is fixed
   (`source.windowAnchored: true`). Within one answer and across `at` on one history, nothing repaints (tests).
4. **Recorded option premiums** (`data/opt-candles`) have no expiry in the key, so two days can be two different
   contracts. Only the day of `at` is used (`recorded.optDays` = 1). Live options go through the chart route's
   contract-master resolution and are exact.
5. **Pivot strength** 5/5, **zigzag** 1.5 ATR, **trendline** spans 5–150 bars, lookback 3 pivots, touch 0.15 ATR,
   break = any close beyond (0 ATR), expiry 300 bars, fib ratios — all in `config/autochart.json`, none tuned on data.
6. **Trendline slope rule**: support must rise, resistance must fall (a flat pair is a level, not a trendline).
7. **Bar stamps**: the pack uses slot-start `t` (scanner grid). `/api/chart/candles` stamps a bar with its first
   minute, so the two differ only when a slot's first minute is missing; the page should snap an anchor to the bar
   whose slot contains `anchor.t`.
8. **Cost of the live source**: `tf=1` is a separate 30 s cache key in the chart route from the page's own `tf=5`
   read, so viewing a chart with layers on may add one intraday read per symbol per 30 s (15 days ≈ 3 Dhan calls on the
   shared lane). Recorded replays cost nothing.
9. Not built: alerts, scoring, any CALL/PUT wording, any order path. Nothing is written to disk.

## 9. Mount (S1 adds these lines to server.js; not done in this step)

Place directly after the `/* <<< buzz-lane mount <<< */` line (≈ line 14739 today):

```js
/* >>> autochart mount (docs/223-AUTO-CHART-PACK.md) — INFO_ONLY chart drawings, read only, no order code >>> */
try { require('./autochart.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[autochart] mounted — /api/autochart, /api/autochart/config'); }
catch (e) { console.error('[autochart] mount failed:', e.message); }
/* <<< autochart mount <<< */
```

`_stFetch` is a hoisted function declaration in server.js (in-process `http://127.0.0.1:PORT`), the same helper the
alerts-engine / iv-oi-ema / news-diagram mounts use. Takes effect at the next bot restart.
Smoke after restart: `GET /api/autochart?symbol=NIFTY&tf=5` (live) and
`GET /api/autochart?symbol=RELIANCE&tf=5&at=<a past epoch>&src=recorded`.

## 10. Hand-over to S2 (chart layers UI on chart-any.html)

WORKLOCK line: `| Auto Chart Pack layers | autochart.js + autochart.mount.js (docs/223) | GET /api/autochart?symbol=&tf=3|5|15|60|D&at=&layers=ema,pivots,zigzag,trendlines,fib,cpr | chart-any.html: a Layers toggle per layer; crosses + pivots as markers, trendlines as 2-anchor lines extended by slopePerBar (bar index), BROKEN lines dashed and ending at the break, fib + CPR as price lines; every label "INFO ONLY"; pass ?at= through for replay |`

UI notes: draw only what the API returns (never compute a pivot or line in the page); ACTIVE line position at the
last bar is `asOf.trendlineAt`; show `warm:false` as "EMA crosses warming (n/200 bars)"; no CALL/PUT words.
