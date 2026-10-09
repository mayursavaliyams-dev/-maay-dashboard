# 211 — Phase 1E: the reversal engine, and its 12-month walk-forward test

Written 2026-10-09. Spec: `PROMPT-OPTION-SYSTEM.md` §4 Phase 1E, Phase 4, §9, §10. Paper / research only: no order
code, no broker call, no network. Files: `reversal-engine.js`, `bt-reversal-wf.js`, `test/reversal-engine.test.js`,
one added function in `ema-scanner/indicators.js` (`vwapBands`). Result file: `bt-data/reversal-wf-result.json`
(+ every labelled candidate in `bt-data/reversal-wf-trades.jsonl.gz`).

## 0. Verdict (out-of-sample only)

| Family | OOS trades | Stock success | ATM option success | Expectancy (avg R after costs) | PF after costs | PF after −2.01 pp model bias | OTM1 PF | ATM total R / max drawdown R |
|---|---|---|---|---|---|---|---|---|
| **SPEC** (shown ≥ 7 + confirmation, exactly as written) | **201** (69 days) | 31% (25–38%) | **5%** (n=193, 2–9%) | **−0.121 R** | **0.574** | 0.429 | 0.544 | −23.3 / 26.7 |
| AVAIL (same, score over available points) | 2,584 | 31% (30–33%) | 7% (6–8%) | −0.096 R | 0.671 | 0.512 | 0.647 | −240.6 / 240.9 |
| CONFIRMED (every confirmed candidate, any score) | 6,586 | 31% (30–32%) | 9% (8–9%) | −0.073 R | 0.755 | 0.586 | 0.716 | −465.4 / 467.5 |
| TRAINSEL (combinations chosen on train) | 23 | Not enough data (n=24) | Not enough data (n=23) | +0.018 R | 1.074 | 0.822 | 0.961 | +0.4 / 3.2 |

**PF after costs < 1.3 for every family → no live alerts for the reversal family (spec Phase 4).** TRAINSEL has too
few trades to judge and is below 1.3 anyway. The stock-side success (31%) is what a coin would give: for "+1.0 ATR
before −0.5 ATR" a driftless random walk hits the target first 1/3 of the time (0.5 ÷ 1.5; Estimated — it ignores
the 60-minute limit, which only lowers it). The underlying's expectancy is −0.012 R (PF 0.98) for SPEC. The option
loses more than the stock because a +40% ATM stock-option move inside one session is rare (5–9%) while theta and
costs are paid on every trade.

Evidence grade: **Measured** on model option prices (Black-Scholes, previous-evening IV). On the 3 recorded days
with real per-minute option prices, the model agreed with the real outcome on 181 of 187 candidates and was
0.95 pp *less* optimistic than real (opposite sign to docs/201's +2.01 pp) — so the model is not the reason it fails.

## 1. What was built

`reversal-engine.js` (no route mounted — the routes agent mounts the exports):

| Export | What it gives |
|---|---|
| `scanSymbol({sym, kind, bars1m, tfBars?, tf, market, events, wall, mismatch, days, nowMs})` | every TOP/BOTTOM candidate with the 10 signals (true/false/null + why), raw, shown, side, reasons |
| `getReversalRows('YYYY-MM-DD' \| 'live', deps)` | page rows (spec UI columns). Past day: recorded files, labelled outcomes, cached (≈20 s first call for 213 stocks). Live: needs `deps.scanner` (the ema-scanner mount handle: `require('./ema-scanner')(app, …)` returns `{ state }`) or `deps.bars1mOf(sym)` + `deps.symbols`; it opens no feed |
| `getReversalStats()` | backtest (OOS) + rolling `stats.paper_rolling_days` paper outcomes; `lineFor(row)` = "Stock x% (n, lo–hi) \| Option y% (n, lo–hi)" for the same combination, this stock, else all stocks |
| `resolveDay(day)` | appends that day's non-WAIT rows with outcomes to `data/reversal/outcomes-<day>.jsonl` (`REVERSAL_DIR`), idempotent — call after 15:35 |
| `labelStock`, `labelOption`, `labelRow`, `wilson`, `pctCell`, `summarise`, `optionContext`, `definitions` | the pieces, tested |

Suggested mount (routes agent): `GET /api/iv-oi-ema/reversal?day=` → `getReversalRows(day || 'live', { scanner })`;
`GET /api/iv-oi-ema/reversal/stats` → `getReversalStats()` (drop `lineFor` from the JSON).

## 2. The signals, exactly as implemented

Candidate: on the timeframe's closed bars, bar **e** is a TOP if its high is ≥ every earlier high of the session and
the next bar **c** does not make a higher high (BOTTOM mirrored). Decision at the close of c, entry at the next
candle's open. A choice of this module (the spec does not define "the extreme"): the session high/low so far.

| # | Signal | Points | Rule (all numbers from `config/option-system.json`) | Null when |
|---|---|---|---|---|
| 1 | Stretch | 2 | extreme − VWAP ≥ `reversal.vwap_stretch_atr` (2.0) × ATR(`indicators.atr`) OR beyond VWAP ± `indicators.vwap_band_sd` (2) SD | no volume (index) |
| 2 | EMA stretch | 1 | extreme − EMA(`ema.slow`) ≥ `reversal.ema_stretch_atr` (1.5) × ATR | warming up |
| 3 | RSI divergence | 2 | extreme beyond the latest same-day pivot (a bar higher/lower than both neighbours, right neighbour ≤ e−1) while RSI(`indicators.rsi`) is not | RSI warming up |
| 4 | Exhaustion | 1 | wick ≥ `reversal.wick_min_pct` (60) % of range (shooting star / hammer) OR engulfing against the move | — |
| 5 | Volume climax | 1 | volume ≥ `reversal.climax_vol_x` (3) × average of the previous `indicators.vol_avg` (20) bars AND c's volume lower | no volume |
| 6 | OI wall | 1 | extreme within `oi.wall_near_atr` (0.5) × ATR of the biggest CE wall (TOP) / PE wall (BOTTOM), with CW/PW at that strike in the last `oi.window_min` (15) min — `writing-flow.js` read-only | no OI recording that day |
| 7 | Mismatch | 1 | spec 1C type 1/4 (TOP) or 2/5 (BOTTOM) = oi-mismatch ids shortCovering / callWritingRally (TOP), longUnwinding / putWritingFall (BOTTOM), in the last `oi.window_min` min, from `data/alerts-engine/mismatch-outcomes-<day>.jsonl` | no log that day |
| 8 | Failed breakout | 1 | the ORB level (ema-scanner's ORB window) or the session extreme before e broken by e, and a close back inside on e or c (`reversal.failed_breakout_bars`; c is never later than e+1, so no bar after the decision is read) | first bar, no ORB |
| 9 | Confirmation (REQUIRED) | 2 | c closes beyond e's opposite end AND EMA(`ema.fast`) slope at e and at c have opposite signs (up→down for TOP) | warming up |
| 10 | Market | 1 | NIFTY `candles.confirm_tf`-min (15) EMA fast/slow NOT trending hard against: hard = abs(gap) ≥ `ema.min_gap_atr` × ATR15 and EMA fast still moving that way; the last 15-min bar closed by the decision, same day | no NIFTY bar that day |

Score: raw → shown = clamp(round(raw × 10 / 14), 1, 10), sign − for TOP, + for BOTTOM. Side PUT (TOP) / CALL
(BOTTOM) only if shown ≥ `reversal.trade_min_score` (7) AND signal 9 (`reversal.require_confirmation`). WAIT with the
reason otherwise, and always on: decision after `reversal.block_after` (14:30) or before `session.entry_start` (09:30);
a board meeting that day announced before 09:15 (`bt-data/board-meetings.json`); fewer than `candles.warmup_bars`
(200) closed bars; a missing 5-min slot ("DATA GAP"). Sector filter: no sector index data exists locally → not used.

## 3. Conflicts and owner decisions

1. **Points add up to 13, the spec says "raw 0–14".** Applied as written (/14): the best possible shown score is 9,
   and a stock needs raw ≥ 10 to reach 7. Pinned in a test. Owner: keep /14, or divide by 13?
   Checked after the run from the trades file (not tuned, same trades): with /13 the rule takes raw ≥ 9 → OOS n=906,
   stock 33% (30–36%), ATM 6% (5–8%), avg R −0.083, **PF 0.687** — the choice does not change the verdict.
2. **Signals 6 and 7 cannot be tested on history.** The 12-month stock data has no intraday OI. Signal 6 exists only
   on days the blast-watch ladder recorded OI (2026-10-05/06/08/09: true once in 303 confirmed, un-blocked candidates). Signal 7's
   log (`mismatch-outcomes-<day>.jsonl`) does not exist for any day on disk → always "—". So in the backtest a stock
   can reach at most 11 of 14 points (10 after 2026-06-19, when the NIFTY 1-minute file ends). The AVAIL family is
   the same rule with the score divided by the points that had data — it fails too (PF 0.671).
3. **Indices can never trade under this score.** The index 1-minute files have no volume, so VWAP (signal 1, 2 pts)
   and the climax (signal 5) are "—": max raw 8 → shown 6. 0 index trades in SPEC. In CONFIRMED (context only):
   n=108, PF 1.35 on n=71 option labels (NIFTY + BANKNIFTY; SENSEX has no local option bhav) — one cell among many,
   below the n needed, not a family the spec trades.
4. **ORB window.** The engine uses the ema-scanner's ORB (09:15–09:18), which makes signal 8 true in 80% of
   confirmed candidates. Not changed (the scanner owns that key).
5. **Option entry = "next candle ask"** is not recorded historically: model price at the next candle's open +
   `option_trade.slippage_ticks` (2) ticks of ₹0.05, costs via `charges.js`. The +40% success level is
   `option_trade.partial_book_pct`, −30% is `option_trade.sl_pct`.
6. **No "no new after 14:00" for reversals**: the reversal block (14:30) is the phase's own rule.

## 4. Success labels

- **STOCK**: +`reversal.success_stock_atr` (1.0) × ATR before −`reversal.fail_stock_atr` (0.5) × ATR, within
  `reversal.success_window_bars` (12) × 5 min and before 15:15, walked on 1-minute bars from the entry minute. A minute
  touching both levels = fail. Timeout = neither (R from the last close). R = move ÷ (0.5 × ATR). MFE/MAE in ATR
  over the window. Underlying label, before costs.
- **OPTION** (ATM and OTM1 separately): +40% before −30% before 15:15. Black-Scholes (r 6.5%, copied from
  `bt-greek-buy-12y-stocks.js`) with the previous evening's ATM IV solved from bhav (ATM legs that traded ≥ 25, the
  docs/201 rule), expiry = nearest on/after the day, or the next one when ≤
  `universe.include_next_expiry_if_days_left_le` (2) trading days remain. Path: CE high from spot high, PE high from
  spot low, each minute. A gap through a level exits at the open. Qty = lots for `option_trade.capital_per_trade`
  (₹25,000), at least 1 lot for the R (0 lots → flagged CAPITAL TOO LOW: 42 of 193 SPEC trades). R = net P&L ÷ (30% of
  premium × qty). Two extra lines: **adj** = R − 2.01/30 (docs/201 measured model optimism) and **stress** = R − 4/30
  (docs/201 base cost of 4% of premium). Max multiple to square-off is recorded (median 1.08× for SPEC).

## 5. Walk-forward design (declared before the run)

Window 2025-10-08 … 2026-10-08 (`stats.backtest_months` 12 back from the last stock bar). Folds: train 6 months, test
2, rolled by 2 → tests 2026-04-08→06-08, 06-08→08-08, 08-08→10-08 (inclusive). The engine has no fitted number; train
is used only by TRAINSEL (a combination qualifies if its train ATM PF ≥ 1.3 with n ≥ 30). Only test-window trades are
reported. One position per symbol and timeframe (a candidate entering before the previous kept trade's exit is
dropped: 2 in SPEC). Timeframes: 5-min (main) and 15-min, both labelled on the same 1-minute path. Universe: the 100
stocks of `bt-data/stock-1min` + NIFTY, BANKNIFTY, SENSEX (to 2026-06-19).

Counts: 273,098 candidates; 19,808 confirmed; blocked among confirmed: after 14:30 2,883, after 15:15 1,176, before
09:30 1,123, event day 314, warm-up 277, data gap 13. Options not labelled: blocked 3,300 (by design), entry after
square-off 1,183, no evening IV 258, no bhav-stocks file for the previous session 162, no rows for that symbol in the previous session's bhav (stock or index) 163, SENSEX 150.

## 6. Out-of-sample breakdowns (SPEC unless marked)

Per fold: fold 1 n=123 PF 0.652 · fold 2 n=65 PF 0.463 · fold 3 n=13 (Not enough data) PF 0.559 — negative in every
fold, not one bad stretch.

| Breakdown | Key | n | Stock success | ATM success | ATM avg R | ATM PF | OTM1 PF |
|---|---|---|---|---|---|---|---|
| Score bucket | 7 | 196 | 32% (26–38%) | 5% (3–9%) | −0.119 | 0.579 | 0.537 |
| | 8 | 5 | Not enough data (n=5) | Not enough data (n=5) | −0.19 | 0.40 | 0.77 |
| | 9–10 | 0 | — | — | — | — | — |
| Timeframe | 5-min | 162 | 33% (26–40%) | 5% (2–9%) | −0.146 | 0.529 | 0.516 |
| | 15-min | 39 | 23% (13–38%) | 5% (1–17%) | −0.017 | 0.903 | 0.723 |
| Time of day | 09:30–11:00 | 37 | 43% (29–59%) | 6% (2–19%) | −0.217 | 0.392 | 0.308 |
| | 11:00–13:00 | 96 | 30% (22–40%) | 8% (4–15%) | −0.063 | 0.780 | 0.753 |
| | 13:00–14:30 | 68 | 25% (16–36%) | 0% (0–6%) | −0.150 | 0.382 | 0.402 |
| TOP vs BOTTOM | TOP | 91 | 35% (26–45%) | 4% (2–11%) | −0.128 | 0.557 | 0.548 |
| | BOTTOM | 110 | 27% (20–36%) | 5% (2–11%) | −0.115 | 0.589 | 0.539 |
| Index vs stock | STOCK | 201 | 31% (25–38%) | 5% (2–9%) | −0.121 | 0.574 | 0.544 |
| | INDEX | 0 | — (structurally impossible, §3.3) | | | | |
| Combination | 1+2+3+4+8+9+10 | 153 | 33% (26–41%) | 4% (2–9%) | −0.097 | 0.641 | 0.590 |
| | 1+2+3+4+5+8+9 | 33 | 30% (17–47%) | 6% (2–20%) | −0.249 | 0.274 | 0.300 |
| | 4 others | 15 | Not enough data | | | | |
| Stock | 85 stocks | ≤ 8 each | Not enough data for every stock | | | | |

CONFIRMED context (n=6,586): by time of day the ATM success falls 12% → 8% → 2% through the session; the best
large combination is 1+4+8+9 (n=256, PF 1.268) — still below 1.3, and it is the best of 92 cells (a multiple-comparison
winner, not evidence). By stock, no stock has n ≥ 30 in SPEC.

## 7. Model vs real prices (data/blast-watch, 2026-10-05/06/08; 10-09 has no bhav for 10-08 → no model)

Every confirmed, un-blocked candidate on those days was priced both ways (any score, because the days are few):
187 compared of 259 confirmed (28 strikes not in the recorded ladder, 36 with no print within 3 minutes, the rest without an option label). Same outcome 181/187; success 9 (model)
vs 8 (real); mean model − real return −0.95 pp; model entry 0.23% below real. Real-price mean R −0.122. Shown ≥ 7 on
those days: 4 (PIIND success both ways; JSWENERGY, ASHOKLEY, FORTIS timeout both ways). **Effective sample = 3 days.**

## 8. Limits

- Model option prices on 12 months; real prices on 3 days only. Stock-option spreads (docs/201: ~4%) are only in the
  stress line (PF 0.326 for SPEC).
- Signals 6, 7 and (after 2026-06-19) 10 are "—"; a family that needs them cannot be judged until the live bot has
  recorded them for months (`resolveDay` + `getReversalStats().paper` collect that).
- Same-day trades are correlated; 201 SPEC trades sit on 69 days.
- `ema-scanner.test.js` "only the named registration sites reference ema-scanner" already failed before this phase
  (`bt-ema-scanner-12m.js`, committed in 65f0718b, 18 lines; plus the other agents' `iv-oi-ema.js`, `risk-module.js`);
  this phase adds `reversal-engine.js`, `bt-reversal-wf.js` and its test to that list because the spec requires reusing
  the scanner's indicators. Fix = name them in that test's SITES (owner / scanner owner decision).

## 9. Tests

`node test/reversal-engine.test.js` — 135 assertions: vwapBands (centre = vwap(), sd, null rule, computeAll unchanged),
each signal true/false/null on fixtures (TOP and mirrored BOTTOM), thresholds read from the config object, confirmation
required, score normalisation (13 → 9, 10 → 7, clamp), WAIT at 14:35 / allowed at 14:30 / before 09:30 / event day /
warm-up / data gap, stock and option labels (before/after ordering, same-minute = fail, 60-minute window, nothing after
15:15, gap through the stop, charges.js, capital too low, real-price path), Wilson (5/10, 0/10, 10/10), n < 30 text,
PF null without losses, max drawdown in time order, **no look-ahead** (rows decided by 12:30 byte-identical after
poisoning every later bar, identical to a run without them, identical with the live clock), option context (IV
recovered, next-expiry rule, illiquid → no IV), event file (announced after 09:15 → not an event), stats reader fallback.

## 10. Run

`node bt-reversal-wf.js` (≈7.5 min; `--syms A,B` for a subset, `--no-real` to skip §7). Then `getReversalStats()`
reads the result. Nothing is written under `data/` by the backtest.

## Update 2026-10-09 evening — re-run with the index 1-minute files extended to 2026-10-09

**What changed (data only, no code, no config, nothing tuned).** `bt-data/{nifty,banknifty,sensex}-1min.json` were
extended append-only from 2026-06-19 to 2026-10-09 (77 trading days x 375 bars each, Dhan index 1-minute,
`tools/index-1min-extend.js`; originals in `backups/autopilot2_2026-10-09/`). Dhan now sends a non-zero index
"volume"; it was NOT put in these files (kept 0 = no volume, as the old rows and `loadIndex1m` expect) and is kept in
`bt-data/index-1min-volume/` instead, so signals 1 and 5 stay "—" for indices over the whole window. FINNIFTY and
MIDCPNIFTY files were created too but are NOT in the universe (it was declared in §5; adding them would be a change).
Same window (2025-10-08 … 2026-10-08), same folds, same families, same code. Run: 471 s.

So the market filter (signal 10, NIFTY 15-min EMA 9/21) now has data for the whole window, and the three indices
are evaluated after 2026-06-19 as well.

| Family (OOS) | Before: n · ATM PF | Now: n · ATM success · avg R · ATM PF · adj PF · OTM1 PF | Verdict |
|---|---|---|---|
| **SPEC** | 201 · **0.574** | **426** (122 days) · 5% (n=413, 3–8%) · −0.115 R · **0.576** · 0.427 · 0.516 | unchanged: < 1.3 → no live alerts |
| AVAIL | 2,584 · 0.671 | 2,306 · 7% (6–8%) · −0.085 · 0.698 · 0.530 · 0.678 | unchanged |
| CONFIRMED | 6,586 · 0.755 | 6,743 · 8% (8–9%) · −0.073 · 0.754 · 0.586 · 0.716 | unchanged |
| TRAINSEL | 23 · 1.074 (n too small) | 110 · 5% (2–11%) · −0.155 · **0.510** · 0.386 · 0.519 | now measurable — and worse |

SPEC per fold: 0.652 (n=123) · 0.551 (n=168, was 65) · 0.547 (n=135, was 13). The new trades are the post-June
stock candidates that can now collect signal 10 (stock max raw 11 again over the whole window); they behave like
the old ones. SPEC total −47.7 R, max drawdown 51.1 R; stress line (extra 4% of premium) PF 0.322. Stock-side
success 31% (27–36%) — the random-walk 1/3 again. By time of day 13:00–14:30 is the worst (ATM PF 0.333, n=151).

**How far index scores can reach.** Without volume (signals 1, 5) and without intraday OI / mismatch logs (6, 7),
an index can collect at most 1 (EMA stretch) + 2 (RSI divergence) + 1 (exhaustion) + 1 (failed breakout) +
2 (confirmation) + 1 (market) = raw **8 of 14 → shown 6**, below the trade threshold 7. Measured on the
775 index candidates: max raw 8, max shown 6 (raw distribution 2:6, 3:45, 4:243, 5:180, 6:144, 7:118, 8:39).
Signal 10 is now present for index candidates after June (124 of 218 true). So **0 index trades in SPEC**, as before
— structural, not a data gap any more. In AVAIL (score over available points, max 8) an index can reach 10:
INDEX n=93, stock success 28% (20–38%), underlying PF 0.858, ATM 10% (n=50, 4–21%), ATM PF 1.329 but adj PF 0.968
and stress 0.715 — one breakdown cell, n=50 over 53 days, underlying negative: not evidence of an edge (it was
3.20 on n=25 before the extension and fell as data arrived). CONFIRMED INDEX: n=265, ATM PF 1.004 (n=140).

**Verdict: unchanged. SPEC PF 0.576 < 1.3 → the reversal family stays NO SIDE / no live alerts.** Nothing was tuned
on any test window. Owner decision still open from §3.1 (/14 vs /13) — and one new one: whether Dhan's index
volume (an aggregate, not a tradable quantity) may ever feed VWAP/climax for indices; if yes it must be a declared
change with its own walk-forward, never mixed into these files.

Real-price comparison (§7): 2026-10-09 now has the previous evening's bhav and was attempted — 44 confirmed,
0 compared (not investigated here); the 3-day figures are unchanged (181/187 same outcome).
