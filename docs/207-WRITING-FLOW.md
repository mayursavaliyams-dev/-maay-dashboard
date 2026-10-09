# 207 — CALL writing / PUT writing on the chart (owner spec A, PHASE 1D)

Status: built 2026-10-09, not yet mounted in `server.js` (the two lines are in §9) · modules
`writing-flow.js` (detection, store, persistence, outcome log), `writing-flow.mount.js` (HTTP),
`public/js/writing-overlay.js` (overlay geometry), `public/chart-any.html` (overlays),
`public/writing-board.html` (the board) · alerts #25 and #26 in `alerts-engine.js` · tests
`test/writing-flow.test.js` (82 checks) and `test/alerts-engine.test.js` (96 checks) · paper/alert only,
no order code, no broker call. Spec: docs/205 §A.

## 0. Read this first — what these labels are and are not

Every label says **"estimated from OI + premium"**. A call's open interest rising while its premium
falls is *read* as call writing; nobody can see who opened the position.

| Evidence | Grade |
|---|---|
| The repository's OI build-up reading (OI panel scorecard, 20 sessions, n = 2,281 directional calls): 48.6 % vs 51.6 % for simply following the market → **−2.95 pts** (docs/204 §0) | Measured |
| Any writing / covering label here predicting the next 15 / 30 / 60 minutes | **Unknown** — the forward outcome log (§7) measures it |
| The strength scale (2.5 × ratio), the dominance factor (1.5) in the bias | Opinion (chosen, stated) |

So the board, the chart and the two alerts are DESCRIPTIVE. The alerts carry no CALL/PUT side and are
tagged `[unmeasured]` until their type has n ≥ 30 known 60-minute outcomes.

## 1. Inputs (all already recorded by the bot)

| Source | What | Cadence | Used for |
|---|---|---|---|
| Index chain polls | NIFTY, BANKNIFTY, SENSEX chains as alerts-engine already polls them (`/api/{nifty,banknifty}/options/analytics`, `/api/options/analytics` — the same reader oi-mismatch.js uses): spot, CE/PE OI and LTP per strike | every minute (alerts-engine tick, :20 s) | every index window |
| `data/blast-watch/min/<day>.jsonl.gz` | per-minute LTP, cumulative volume and OI of the stock ladder (ATM ±3 today; ±5 after the ladder change — any width is read) | every minute | every stock window |
| `data/stock-options/<day>.jsonl` (210-stock sweep) | whole-chain OI per stock | **~42 min per stock** (docs/204 §1) | **never a window** — it cannot give 5- or 15-minute windows. Shown only as a wider total-OI profile with its own timestamp (`chart.sweep`) |

No index chain OI history is archived anywhere else in the bot, so each poll is also written here as a
`snap` line (§6); that is what a restart rebuilds from. The stock minutes are alerts-engine's own parse,
attached by reference (the bot holds them once); the mount reads the file itself only when nothing is
attached or alerts-engine stopped attaching during the session.

**Contracts = OI ÷ lot.** Dhan's chain reports OI in units (measured 2026-10-09: HDFCBANK 690 CE
1,879,150 ÷ lot 650 = 2,891.0 exactly). Lot: instrument registry (index), Dhan contract master row of
that expiry (stock), else `nse-sources.lotOf`. Unknown lot → contracts and strength "—".

## 2. Classification (one strike, one side, one closed candle of 5 or 15 min; 3 min on the chart)

OI Δ % and premium Δ % are measured from the previous candle's close to this candle's close.

| OI Δ % | Premium Δ % | Type |
|---|---|---|
| ≥ +`oi_change_min_pct` (2) | < +`premium_change_min_pct` (1) (down or flat) | **CW** (CE) / **PW** (PE) |
| ≥ +2 | ≥ +1 | CB / PB (buying) |
| ≤ −2 | ≥ +1 | **CSC** / **PSC** (short covering) |
| ≤ −2 | < +1 (down or flat) | UNW (unwinding) |
| between −2 and +2, or missing | — | no class |

"Flat" groups with "down" on both sides — the spec's "premium ↓/flat" for writing, mirrored for
unwinding. Bias column = the classic reading: CW bearish (resistance), PW bullish (support), CSC bullish
(squeeze fuel), PSC bearish, CB bullish, PB bearish, UNW neutral.

**Band:** index ATM ± `index_strikes_each_side` (10), stock ATM ± `stock_strikes_each_side` (5; the ladder
is ±3 until it is widened, so today a stock shows ±3).

## 3. Strength 1-10 and the other choices

- **strength = clamp(round(2.5 × |OI Δ contracts| ÷ avg), 1, 10)**, avg = the mean |OI Δ contracts| of the
  same strike-side over its previous 20 windows of the same timeframe (today, strictly before this
  candle), floored at 1 contract. So 1× usual → 3, 2× → 5, 2.8× → 7, 3.2× → 8, 4× → 10.
- Fewer than 5 earlier windows → no strength ("—", reason given). On 5-min candles a strike has a strength
  from ~09:50; on 15-min candles from ~11:00. (No previous-day seeding — Unknown whether it would help.)
- Net flow pane: over ATM ± 5, writing adds (OI ↑ with premium not up), covering subtracts (OI ↓ with
  premium up), buying and unwinding count 0. **No 2 % floor here**, so steady small writing adds up.
- Bias (S/R box): from the last closed 15-min candle — PE writing below spot vs CE writing above spot;
  one dominates when it is > 1.5 × the other.
- Score field: CALL +1 when PE writing below spot dominates AND CE writers cover (any CSC); PUT +1 mirror.
  **A computed field only** (`chart.sr.score`); it is not added to the EMA scanner's verified gates.

## 4. Point in time and missing data

A minute slot m is written during minute m. A candle [S, E) uses the newest observation in slots
[E−2, E−1] (never before S) for its close and [S−2, S−1] for its start, and exists only once E ≤ the
decision time. A missing end → every derived value is `null` with the reason (`no OI in 10:38–10:39`,
`first candle of the day: no earlier OI`, `lot unknown`, `OI was 0 at the start`); nothing is carried
further or filled. The profile uses the last fully elapsed minute. Closed candles never change, so the
computation is incremental; an earlier decision time is answered from a fresh pass (tested: identical).

## 5. The chart (`/chart-any.html`, Lightweight Charts **v4.2.3** — the version the page already ships;
the spec said v5, the page was not upgraded)

`?overlays=writing` opens with the overlays on (the board and the alerts use it); the existing
`?tf=&at=` deep link and its marker/scroll are kept. Spot chart, 3m / 5m / 15m (1m and 1h say why not).
Toggles: OI profile (Total | Change today | Change 15m), writing zones, CE / PE walls, markers, writing
flow pane, S/R box. English labels.

1. **OI profile** — DOM bars at `series.priceToCoordinate(strike)`, CE red just above the strike, PE green
   just below, from the pane's right edge; in Total the lighter segment is today's increase; an
   off-screen strike or a null OI draws nothing. Re-placed on scroll, zoom, resize and autoscale.
2. **Writing zones** — top `lines_top_n` (3) CW and PW strikes of the last closed candle, dashed price
   lines titled `CE writing 24900 +946`, width 1-4 from strength.
3. **CE WALL / PE WALL** — most CE OI at/above spot, most PE OI at/below spot (inside the band); a move of
   ≥ `oi.wall_shift_strikes` → an arrow on that candle, `CE WALL 25300→25200`.
4. **Markers** — CW red (above), PW green (below), CSC orange, PSC blue, strength ≥
   `marker_min_strength`; hover shows every event of the candle with OI Δ, %, premium Δ, net flow, PCR.
5. **WRITING FLOW** pane — a second chart kept on the same logical range: net PE writing up (green), net
   CE writing down (red), PCR line.
6. **S/R box** — support (PE WALL), resistance (CE WALL), bias with the numbers behind it, score field.

## 6. Persistence — `data/writing-flow/<day>.jsonl`

- `{"k":"snap","sym","at","spot","expiry","rows":[[strike, ceOi, ceLtp, peOi, peLtp]…]}` — every index
  chain poll (≈ 1.7 MB/day for three indices).
- `{"k":"candle","sym","src","tf","t","close","spot","atm","lot","rows":[[strike, side, type, ΔOI contracts,
  ΔOI %, Δprem %, strength]…],"netCE","netPE","pcr","ceWall","peWall","shifts"}` — each closed 5- and
  15-minute candle, written once (a restart reads which were written). Measured on the recorded
  2026-10-08 stock day: 21,300 lines, 5.4 MB, written in 33 ms.

## 7. Alerts #25, #26 and the forward outcome log

| # | P | Rule | Fires when (5-min candle that just closed) |
|---|---|---|---|
| 25 | P2 | `Heavy CALL writing at <strike>` / `Heavy PUT writing at <strike>` | CW / PW, strength ≥ `writing.alert_heavy_strength` (8), \|Δ\| ≥ `minContracts` (20) |
| 26 | P1 | `CALL writers covering near spot <strike>` / `PUT writers covering near spot` | CSC / PSC, strength ≥ `writing.alert_covering_strength` (7), strike within `oi.wall_near_atr` (0.5) × ATR14 of 5-min spot bars |

Both PARTIAL (inputs in §1), on by default, message line 3 `DESCRIPTIVE — estimated from OI + premium;
OI build-up rules measured no edge`, a Gujarati line, the chart link with the overlays. Each detection
is logged to `data/writing-flow/outcomes-<day>.jsonl` with the spot 15 / 30 / 60 min later and at the
close; hit = the spot moved the way the classic reading implies (CW, PSC down; PW, CSC up). Hit % is
shown from n ≥ 30; until then `[unmeasured]` (`GET /api/writing-flow/scorecard`,
`/api/alerts-engine/status → writingFlow`). `minContracts` lives in config/alerts.json (my choice, like
volBurst's floor); every strength comes from config/option-system.json.

Not done from spec A: "feeds mismatch types 4, 5, 9 and squeeze triggers" (oi-mismatch.js computes its
own walls and was not changed).

## 8. Config — `config/option-system.json` (`require('./option-config.js').get(...)`)

Read on every computation (a change applies from the next candle); writing-flow registers itself as the
consumer of `writing.*` (7 keys), `universe.stock_strikes_each_side`, `universe.index_strikes_each_side`,
`oi.wall_near_atr`, `oi.wall_shift_strikes`. If the module is missing, the spec's defaults are used and
the bot logs `option-config missing, using spec defaults`.

Differences between the spec's text and the config, resolved to the config: OI Δ floor **2 %** (spec A
text says 3 %); markers from strength **6** (spec A text says ≥ 7). Module-local choices (§3): 20-window
baseline, 5 windows minimum, scale 2.5, dominance 1.5, ±2-slot staleness, flow band ±5.

## 9. Mount — the lines to add to `server.js`

After the alerts-engine mount block (order does not matter: both use one process-wide instance):

```js
/* >>> writing-flow mount (docs/207-WRITING-FLOW.md) — read only, no order code >>> */
try { require('./writing-flow.mount.js').mount(app); console.log('[writing-flow] mounted — /writing-board.html, /api/writing-flow/*'); }
catch (e) { console.error('[writing-flow] mount failed:', e.message); }
/* <<< writing-flow mount <<< */
```

APIs: `GET /api/writing-flow/board?tf=5|15|both&scope=today|last&type=&minStrength=&src=INDEX|STOCK`,
`GET /api/writing-flow/chart?sym=&tf=3|5|15[&day=]`, `GET /api/writing-flow/status`,
`GET /api/writing-flow/scorecard`. Without the mount, alerts #25-26 and the snap/candle files still run
(alerts-engine owns the feed); only the HTTP surface is missing.

## 10. Tests and verification

- `node test/writing-flow.test.js` — 82 checks: 13 classification cases + each type on a NIFTY fixture;
  strength scaling and the 5-window minimum; point in time (a later poll changes no earlier candle;
  incremental = one pass); no fabricated value when OI is missing (null + reason, JSON never NaN); the
  marker on the 10:35 candle; the CE WALL 25300→25200 arrow on the 10:00 candle; profile geometry
  against a linear `toY`; net flow; score; stock path (±2 and ±5 ladders, attached parse = own read);
  board columns, filters, scope; snap/candle persistence and restart; outcome log and n ≥ 30 gate;
  config source; the HTTP mount; the page rules.
- Headless Edge against a fixture server on :3196 (public/ + the mount + stub candles), 1700×1050:
  NIFTY 3m / 5m / 15m and zoomed, stock ABC 5m, a board link → profile bars within **0.05 px** of
  `priceToCoordinate(strike)` every time; 6-10 markers; tooltip on the 11:45 candle reads `CSC 25100 CE ·
  strength 10 · OI −2.3K contracts (−6.31%) · premium +10.66%`; 1m says why it has no overlays; board
  page scrolls 0 px; no page errors.

## 11. Known limits

- Stock: only the ladder strikes (±3 today), so a stock's "wall" is the biggest of 7 strikes, not of the
  chain (Measured design).
- ATR for "near spot" is of minute closes (understates a true ATR); none before ~10:30.
- No strength before 5 earlier windows; no previous-day baseline.
- Index needs alerts-engine running (it is the poller); BANKNIFTY/SENSEX the same as NIFTY.
- First computation after a mid-session restart over 213 stocks takes ~0.5 s once (measured 466 ms on the
  full 2026-10-08 day), then incremental.
- Outcomes are of the underlying's spot, not of the option.
