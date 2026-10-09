# 212 — IV · OI · EMA page (Phase 1 table, Phase 1A multiplier board, Phase 1B potential detector)

Date: 2026-10-09 · Spec: `PROMPT-OPTION-SYSTEM.md` §4 Phase 1 / 1A / 1B, §5 UI, §9 tests, §10 config ·
Status: **built, tested offline, dry-booted; Live session check pending (WAITING-MARKET)** · Paper / read only.

Files: `iv-oi-ema.js` (engine), `iv-oi-ema.mount.js` (HTTP + SSE), `public/iv-oi-ema.html`,
`public/js/iv-oi-ema-view.js`, `public/css/app.css` (new shared layer), `test/iv-oi-ema.test.js` (199 assertions).
Edited: `public/js/rail.js` (one entry), `public/js/links.js` (`agLinks.ivOiEmaUrl`), `server.js` (one guarded
mount block, §9). Backups: `backups/phase-1_2026-10-09/`.

---

## 1. What it is — and what it is not

- It is **built on the EMA 9/21 scanner** (`ema-scanner/` v0.5, no-repaint verified, docs/199). It is **not a
  second scanner**: every EMA cross shown is a cross the scanner already decided on FINAL candles and stored in
  `data/ema-scanner/cards-<day>.jsonl`; EMA sides and "bars since" are the scanner board's decided-bar values;
  ATR / VWAP / relative volume are the scanner's own last-closed-bar values (`/api/ema-scanner/symbol/:sym`).
- It adds the spec's **0–15 score**, the **ten hard gates**, **Side CALL / PUT / WAIT**, the **option details**
  (ATM + OTM1), the **exit plan**, the **7-point IV check**, the **multiplier board** (1A) and the **potential
  multiple detector** (1B) with the LOTTERY box.
- **Paper only.** No order code, no order route, no order button. Side CALL / PUT is the spec's label for
  "every rule passed"; nothing acts on it. The EMA family's own backtest is **FAIL** (docs/209 T1, PF 0.74 < 1.3),
  so no live trade alert is sent for it — the page says so on every load.

## 2. Inputs — no broker call, no token, no WebSocket

| input | source | cadence / note |
|---|---|---|
| EMA sides, last cross, LTP, change %, ATM strike + quote | `/api/ema-scanner/board` (in-process, memory) | scanner board refresh |
| ATR / VWAP / relVol / close per tf | `/api/ema-scanner/symbol/:sym` (memory) | closed bars only |
| decided crosses + gates (ban, event day, cross gap, EMA21 slope) + news lane | `data/ema-scanner/cards-<day>.jsonl` | read incrementally |
| ATM IV now / open / 30 min ago | `data/ema-scanner/iv-history/iv-<day>.jsonl` (point-in-time store) | as known |
| IV 7-day avg, IV percentile, straddle 7 days ago | `data/iv-history/iv_history.jsonl` (Phase 0 `iv-snapshot.js`) | daily |
| stock chain (OI, LTP, bid/ask, volume, IV per strike) | `data/stock-options/<day>.jsonl` | ~42 min / stock (docs/204) |
| index chain (+ feed delta / theta) | `data/warehouse/L0_raw/chain/<INST>/<day>.jsonl` | 300 s; NIFTY, BANKNIFTY, SENSEX only |
| stock option minutes (LTP, day volume, OI) | `data/blast-watch/min/<day>.jsonl.gz` | 1 min, ladder ATM ±3 (STOP #5) |
| index option minutes | `data/opt-candles/<day>.json` | 1 min closes, no volume |
| daily ATR(14) | `data/ema-scanner/warm/<SYM>.daily.json` | closed days only |
| measured P(2X/5X/25X) | `data/alerts-engine/prob-table.json` (`alerts-prob.js`) | n ≥ `stats.min_samples_for_pct` |
| mismatch / wall alerts (1C) | `data/alerts-engine/alerts-<day>.jsonl` | read incrementally |
| results / board meetings | `bt-data/board-meetings.json` | event within N days |
| writing (1D) | `writing-flow.js` process-wide instance | same object as `/api/writing-flow/*` |
| reversal (1E) | `reversal-engine.js` **if present** (guarded require) | else "coming in Phase 1E" |

**The one exception, by design:** `/api/iv-oi-ema/chart/:symbol` reads candles from the existing
`/api/chart/candles` route — the route `chart-any.html` already uses (30 s cache, the shared paced Dhan lane,
aligned to the scanner's 15-day window per docs/199 E2). It runs **only when a person opens a chart**. The table,
the boards, the timer and the SSE push never call it (asserted in the test).

The module **writes nothing** (asserted: the fixture directory is byte-identical after every call).

## 3. Score (spec §4 Phase 1) — raw 0–15 → shown 1–10

`shown = clamp(round(raw × 10 / raw_max), 1, 10)`; the raw is shown beside it ("10/15"), and how many factors
had data ("8/12 data"). A factor without data is "—" — **not** 0 points and not a pass.

| key (config `score.weights.*`) | points | rule as built |
|---|---|---|
| ema_cross | 3 | the 5-min last cross is today, in the side's direction, ≤ `ema.cross_lookback_bars` bars ago, and the scanner card's `crossGap` (≥ `ema.min_gap_atr` × ATR) and `slowSlope` gates passed |
| confirm_tf | 1 | the 15-min EMA side agrees |
| iv_rising | 2 | IV now − IV at the open ≥ `iv.rising_points_vs_open` AND IV now > 7-day average |
| oi_improving | 2 | CALL: PE OI at ATM…ATM−2 up ≥ `oi.improve_min_pct` % in `oi.window_min` AND CE OI at ATM…ATM+2 falling; PUT mirrored |
| volume | 1 | scanner relVol > `indicators.vol_spike_x` |
| vwap | 1 | 5-min close on the side's side of VWAP |
| iv_level | +1 / −1 | IV %ile in [`pctile_good_low`, `pctile_good_high`] and IV up since the open → +1; > `pctile_too_high` → −1 |
| market | +1 / −1 | NIFTY 15-min EMA 9/21 side same → +1, against → −1 |
| sector | 1 | sector index 15-min side agrees (BANKNIFTY for NIFTY BANK members, FINNIFTY for other Financial Services; otherwise "—": there is no other sector index in the scanner) |
| rel_strength | 1 | change % − NIFTY change % ≥ `score.rel_strength_min_pct` (CALL) / ≤ −that (PUT) |
| option_flow | 1 | ATM premium above its session VWAP AND its 5-min volume > `score.option_flow_vol_x` × its 20-window avg (stocks; index option minutes carry no volume → "—") |
| writing (1D link) | −1 | fresh heavy writing (CW for CALL / PW for PUT, strength ≥ `writing.alert_heavy_strength`) at the first two listed strikes above / below spot |

The opposite side's raw is computed too and returned (`score.opposite`) for reference; `score.max_opposite` is
not applied (the spec gives it no rule).

## 4. Gates — each PASS or FAIL(reason); missing input FAILS ("data missing: …")

| gate | rule |
|---|---|
| Room to run | CALL: highest-CE-OI strike above spot − spot ≥ `gates.room_to_run_x` × (`option_trade.target_pct`/100 × premium / \|delta\|); PUT mirrored with the PE wall below. No wall in the chain read → FAIL (room unknown) |
| Expected move ≥ breakeven | expected move = ATR(14, 15-min) × √(15-min bars left to `session.square_off`), capped by daily ATR(14); breakeven = premium / \|delta\| |
| No new buys after 14:00 | after `session.no_new_after` only shown = `no_new_after_exception_score` passes |
| IV TOO HIGH | FAIL if IV > 7D avg × (1 + `too_high_vs_7d_pct`%), or IV %ile > `pctile_too_high`, or a result / board meeting within `event_block_days`. With history short the gate says "partial: IV history short (n/20)" — it cannot invent a percentile |
| Spread | (ask − bid) / mid ≤ `gates.max_spread_pct` |
| Option volume | units ÷ lot ≥ `gates.min_option_vol_contracts` (Dhan reports units; OI in units is measured, docs/207; volume assumed the same unit — verify in Phase 2) |
| F&O ban | from the scanner card's `foBan` gate (index: no ban list) |
| Entry window | `session.entry_start` … `session.entry_end` |
| Expiry | trading days to expiry > `universe.include_next_expiry_if_days_left_le` ("use next month") |
| No event today | scanner card `eventDay` gate, else the board-meeting calendar |

**Side** = CALL / PUT only when shown ≥ `score.trade_min` AND all ten gates PASS AND no NEWS AGAINST; else
WAIT with every reason listed. NEWS AGAINST = the scanner card's news-lane direction opposite to the side.

Option details (ATM + OTM1 of the side): premium, bid/ask, spread %, IV, delta (index: feed; stock: Black-Scholes
on the sweep IV with r = 0 — an assumption, THE-ONE-DOCUMENT F3), lot (index: instrument registry; stock: the
scanner's lot = NSE lot file = Dhan master), 1-lot ₹, lots for `option_trade.capital_per_trade` (0 → "CAPITAL
TOO LOW", loss / profit null, never hidden), SL −`sl_pct`%, book +`partial_book_pct`%, target +`target_pct`%,
loss / profit ₹ net of `charges.js` (rates UNKNOWN per E1 → labelled estimate). Theta ₹/hr = daily theta × lot ÷
session hours (from `session.open`/`close`).

7-point IV check: (1) 7-day ATM CE/PE IV from iv_history; (2) straddle now vs 7 days ago; (3) premium change
split price / IV / time — a Black-Scholes model split from the first IV reading of the day; (4) breakeven %;
(5) past event-day moves — "—" (not computed in Phase 1); (6) IV-crush risk from the event calendar and IV
level; (7) trading days to expiry + theta ₹/lot/day.

## 5. Phase 1A — MULTIPLIER BOARD

Every recorded contract (stocks: blast-watch ladder; indices: opt-candles strikes) with a multiple from its day
low ≥ the first milestone. Columns: Contract · Underlying · Strike · CE/PE · Expiry · Days left · Low → Now ·
Multiple (from low / open / previous close — prev close only where the index chain gives it; stocks "—") ·
Milestone (1.5/2/3/5/10/25X, `multiplier.milestones`) · Time taken (minutes from the low to the first minute at
k×) · Delta · IV · OI Δ (since the first record today) · Volume x (last 5-min window vs its average) · Potential X ·
Reason (1B bucket, the latest 1C mismatch alert, the latest 1D writing event at that strike). Closes only — a
FACT, not a forecast. Milestone **alerts** stay with alerts-engine (rule #3, once per contract and day).

## 6. Phase 1B — Potential X, Prob, buckets, LOTTERY

- **Potential X** = BS premium at the square-off time if spot moves the expected move the contract's way, at the
  CURRENT IV, ÷ current premium. Also at 2 × the expected move.
- **Prob** = \|delta\|, labelled "approx (risk-neutral)". Beside it, the **measured** frequency from
  `alerts-prob.js` for the contract's bucket (INDEX/STOCK × premium band × time of day × days to expiry ×
  moneyness) — shown only where n ≥ `stats.min_samples_for_pct`, else "not enough data". Example from the
  2026-10-09 fixture: GMRAIRPORT 95 CE Potential 2.6X, prob 0.34 approx — measured P(2X) **1.0 %** (n = 104).
  That gap is the honest point of the column.
- **Buckets** (on Potential X at 1× the expected move): LOTTERY first (≥ `multiplier.lottery_min_x`, any prob,
  separate box "LOTTERY — very low probability", **never a CALL / PUT** — rows carry "NO SIDE"), then 5X candidate
  (≥ 5, prob ≥ `candidate_5x_min_prob`), then 2X candidate (≥ 2, prob ≥ `candidate_2x_min_prob`).
- **Potential score 0–10**, +1 each: EMA cross in the side direction · spot within `oi.wall_near_atr` × ATR of the
  wall AND the wall's OI falling over `oi.window_min` · strike volume > `strike_vol_burst_x` × avg while premium ≤
  VWAP + 2 % · IV rising from IV %ile < 50 · futures buildup ("—": no futures feed) · ≤ `expiry_gamma_days` to
  expiry (near-ATM strike = high gamma, by definition) · index / sector same way · range compression → breakout
  ("—" in the table: needs the bar series) · news-lane ≥ 7 the side's way · favourable mismatch (1C) · **+2 writers
  covering at the nearest wall (1D)**. Shown with "n of 11 checks had data".
- **Capital view**: lots for the capital, zero-risk ₹ (what is lost if the premium goes to 0), profit ₹ at 2X /
  5X / 25X net of charges.

## 7. API

| route | answer |
|---|---|
| `GET /api/iv-oi-ema/table?type=stock\|index&side=CALL\|PUT\|WAIT&minScore=1..10[&force=1]` | rows (cached 60 s) |
| `GET /api/iv-oi-ema/chart/:symbol?tf=3\|5\|15&at=<epoch s>` | closed candles, EMA 9/21, VWAP ± `vwap_band_sd` SD (stocks), volume, today's crosses with labels, focus candle + info box, top-3 OI walls, writing layers |
| `GET /api/iv-oi-ema/option/:symbol[?tf=]` | ATM/OTM1, ATM CE/PE premium bars + SL / book / target lines, IV series, OI series, theta, potential, 7-point check |
| `GET /api/iv-oi-ema/boards/multiplier\|mismatch\|writing\|lottery\|reversal` | the boards |
| `GET /api/iv-oi-ema/reversal[?day=YYYY-MM-DD|live]` | Phase 1E rows from `reversal-engine.js` (run in a worker thread — an uncached day measured ~9 s, it must not block the bot), cached 5 min per day; today, else the previous trading day (labelled). The family's walk-forward verdict is applied: PF after costs 0.574 < 1.3 → every row **NO SIDE**, no live alert, said on the REVERSAL tab. `live` needs the scanner handle server.js does not keep → the engine's own reason is returned |
| `GET /api/iv-oi-ema/reversal/stats` | reversal-engine stats (functions stripped); 404 "pending" while the module is absent |
| `GET /api/iv-oi-ema/stream` | SSE `rows` = rows that changed, after each closed 5-min candle (+ `close_grace_ms`) and once more 60 s later |
| `GET /api/iv-oi-ema/status` | inputs read, last build ms, errors |

A broken `config/option-system.json` → 503 with the config error (fail closed, no fallback number).

## 8. Page — `/iv-oi-ema.html`

Tabs STOCKS · INDEX · MULTIPLIER BOARD · MISMATCH BOARD · WRITING BOARD · REVERSAL · LOTTERY · ALERTS · SETTINGS.
English labels. Rail entry (Options group), `fit.js` (one `data-fit` region — the page does not scroll, the table
does), `links.js`. Filters (side, min score, flag, search), sort on every header, data age, **STALE rows grey**
(row age > `alerts.stale_after_min`). SETTINGS edits the numeric keys of score / gates / iv / oi / multiplier /
option_trade / session / alerts through `POST /api/option-system` (validated, logged old → new); ALERTS shows the
alerts-engine feed and links `alerts.html`.

**Deep-link contract:** `/iv-oi-ema.html?symbol=SBIN&tf=5&at=<epoch seconds of the candle open>` opens the chart on
exactly that candle (`focusIndex`: the candle whose [open, open + tf) contains `at`). The same `at` convention as
`chart-any.html`; `agLinks.ivOiEmaUrl(sym, tf, at)` builds it. Clicking a symbol, an EMA Cross cell or any board
row opens it. The chart: 5-min candles (3m / 5m / 15m tabs), EMA 9 (blue) + EMA 21 (orange), VWAP ±2 SD toggle,
volume pane, ▲/▼ markers "EMA 9×21 @ HH:MM, ₹price" for every cross of today, a price line at the focus, info box
(time, price, EMA values, bars since, % since), CE / PE OI wall lines, writing zones; second pane ATM CE / PE
premium with SL / +book / target lines and the ATM IV line. A side panel shows gates, score parts, option details,
potential, the 7-point IV check, the writing link and the exit plan.

Screenshots (headless Edge, fixture server :3195 pinned to 14:20 IST on the recorded 2026-10-09 files, scanner
answers recorded once from the live bot with GET only): `…\scratchpad\ivoiema\*.png` at 1440 and 390 px.
Measured by attempting to scroll: page scroll 0 / 0 on every tab at both widths.

## 9. server.js — documented mount lines (written here BEFORE they were added)

server.js is protected. Backup: `backups/phase-1_2026-10-09/server.js` (sha256 prefix d2b8b8f2c36309dc).
ONE guarded block, inserted directly after the `writing-flow mount` block and before the `option-system mount`
block. Nothing else in server.js changes.

```js
/* >>> iv-oi-ema mount (docs/212-IV-OI-EMA-PAGE.md) — Phase 1 / 1A / 1B page; read only, no order code >>> */
try { require('./iv-oi-ema.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000) }); console.log('[iv-oi-ema] mounted — /iv-oi-ema.html, /api/iv-oi-ema/*'); }
catch (e) { console.error('[iv-oi-ema] mount failed:', e.message); }
/* <<< iv-oi-ema mount <<< */
```

`reversal-engine.js` (Phase 1E agent) is reached only through this block: `iv-oi-ema.js` requires it guarded (absent or
throwing → "coming in Phase 1E") and the mount serves `/api/iv-oi-ema/reversal` + `/reversal/stats`. No separate
server.js line is needed for it.

**Undo:** delete the four lines above from server.js (or copy the backup back), delete the five new files, restore
`public/js/rail.js` and `public/js/links.js` from `backups/phase-1_2026-10-09/public/js/`. No data file is created,
so nothing else needs cleaning. The live bot picks the page up only at the owner's next restart.

## 10. Tests — `node test/iv-oi-ema.test.js` (199 assertions, in `npm test`)

Score normalisation (15 → 10, 12 → 8, 0 → 1, negatives clamp) · every gate PASS / FAIL and missing → FAIL · forced
WAIT (NEWS AGAINST at 10/10, IV TOO HIGH, 14:00 with 9/10) · sizing, CAPITAL TOO LOW (loss / profit null, 1-lot ₹
shown) · BS put-call parity and a known price · expected move and its cap · Potential X = BS(spot ± move) ÷ premium
· buckets, LOTTERY at any prob, LOTTERY rows "NO SIDE" · milestones and minutes taken, a peak before the low is
not a milestone · the deep-link candle (no off-by-one) and the "EMA 9×21 @ 10:55, ₹100.00" focus · forming candle
not drawn · missing → null everywhere · IV percentile only from days before today · the mount (routes, filters,
400s, 404 pending, SSE pushes only changed rows, client set empties) · broken config → 503 · 200 symbols < 10 s
· the module writes nothing · the page contract (tabs, 38 columns, rail, fit, links, no order button, no lot table).

## 11. Honest limits (Verified / Unknown)

- **Unknown (needs the live session):** whether the scanner board's age and the chain sweep's ~42-min cadence keep
  most stock rows fresh enough; STALE greys a row the moment the scanner's minute is older than 5 min.
- **Verified gap:** no futures feed → "OI Buildup" is the ATM ± 2 **options** OI with the spot (labelled), and the
  futures-buildup potential check is always "—".
- **Verified gap:** `iv_history` holds backfilled days for some underlyings (NIFTY 61, BAJAJHLDNG 59) and only today
  for most stocks → "IV history short" on most stock rows until 20 days accrue. Some backfilled values are outliers
  (e.g. a 217.18 PE IV on 2026-09-29) — the 7D average shows them as they are; Phase 3 should clean the backfill.
- Index option minutes have no volume → option flow / strike-volume burst "—" for indices; an index has zero
  volume → no VWAP for indices (V1).
- FINNIFTY / MIDCPNIFTY have no captured chain (CAPTURE_INSTRUMENTS) and no registry lot → their option columns "—".
- Stock rows ride the STOP #5 decision: the ladder stays ATM ±3, so OTM1 and the ATM ± 2 OI window fit, ±5 does not.
- The page's chart candles come from `/api/chart/candles` (Dhan); the stored crosses come from the scanner ledger.
  docs/199 E2 aligned the two windows; Phase 2 checks them against tv.dhan.co.
- Live session check pending (**WAITING-MARKET**): one full session without crash, SSE pushes at each 5-min close,
  STALE greying, and the deep link from an alert.
