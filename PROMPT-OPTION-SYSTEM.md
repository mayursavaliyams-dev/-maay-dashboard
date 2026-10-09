# PROMPT-OPTION-SYSTEM — Stock + Index Option-Buy System (2X / 5X / 25X detection)

Project: `C:\Users\Admin\Downloads\Expiry-Friday-5x` · Paper first · Live only on owner's command
Version: 1.0 (merged) · Place this file in the project root and give it to Claude Code.

---

## 0. HOW TO WORK

- First read `MASTER_PROMPT.md`, `THE-ONE-DOCUMENT.md`, `REPORT-next-work-deep.md`. Their rules win over this file.
- Work in PHASES in the order of §4. After each phase: report (format §11), list acceptance checks PASS/FAIL with evidence, then STOP until the owner types `CONTINUE`.
- Finish each phase completely, including problems found on the way. No "later" items.
- Reuse what exists: Dhan token, WebSocket feed, lot registry (`window.instLot()`), `/api/options/chain`, `option-warehouse.js`, `charges.js`, `positions-book.js`, news lane (`_foLastEvents`, 1–10 lane scores). Never create a second token or an extra WS connection without proving spare capacity.
- Never invent data. Missing → `—` (null ≠ 0). Conflicts → exchange/broker data wins; list the conflict.
- Every threshold comes from `config/option-system.json` (§10). No magic numbers in code.
- Tests for every rule. Existing test suites must still pass.
- Do not commit or push.
- On-screen labels: ENGLISH. Reports to the owner: Gujarati script, simple words; numbers, stock names, labels and code identifiers in English.

## 1. GOAL

PRIMARY TARGET: catch stock-option and index-option contracts that can go **2X / 5X / 25X**, as early as possible, and explain why (multiplier tracker, potential detector, OI–price mismatch, call/put writing, reversal engine).

SECONDARY: every other alert in §8 stays ON. Primary-target alerts always come first and loudest.

Honesty: big multiples (10X–25X) happen mostly in cheap OTM options near expiry and are LOW probability. Always show probability (≈ |delta|, labelled "approx") beside every potential multiple. 25X stays in LOTTERY and never gets an automatic CALL/PUT.

## 2. UNIVERSE

A) Stocks with a LIVE NSE option chain today (Dhan instrument master `EXCH_ID=NSE`, `INSTRUMENT=OPTSTK`, or NSE `fo_mktlots.csv`). Never from memory. Any stock without an option chain → one line "Skipped — no option chain: …".

B) Indices: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY (NSE) and SENSEX (BSE, only if Dhan BSE_FNO data is available — else "SENSEX data n/a"). Expiry days and lot sizes ONLY from the instrument master / `expiry_list` API (never hard-coded).

Index rows are tagged `[INDEX]` everywhere and have their own table tab and alert tag.

Strikes subscribed: stocks ATM±5, indices ATM±10; current expiry, plus next expiry when ≤ 2 trading days remain. At Phase 1 start, count total instruments vs the 5,000-per-connection limit and report; if over, propose a split before building.

## 3. CORE RULES OF THE SIGNALS

- Candles from the existing feed: 1-min → 3 / 5 / 15-min aligned to 09:15 IST. Daily from Dhan historical. ≥ 200 bars warm-up from Dhan intraday history. 15:35 reconcile against Dhan official 1-min.
- Signals ONLY on CLOSED candles. No look-ahead. No repaint. Direction is never decided from a future bar.
- Session: entries 09:30–14:45; no new buys after 14:00 unless score = 10; reminder 15:00; square-off 15:15.

## 4. PHASES

### PHASE 0 — PROTECT DATA (do first, market closed)

- Stop opt-candles auto-delete (server.js 40-file limit). Archive instead (compress by date).
- Run `option-warehouse.js` every 300 s during market hours (Windows scheduled task or equivalent).
- Apply the pending SAFE fix: persist consec-losses BEFORE update (`execution-engine.js`, `afternoon-engine.js`). Make `/api/risk` read engine state, not env defaults.
- Start the daily IV job (Phase 3 job) now so history starts building.

Accept: no file deleted for 2 sessions; warehouse runs on schedule; restart keeps consec-losses; IV job wrote today's row.

### PHASE 1 — SCANNER (EMA + IV + OI)

**EMA cross** (5-min main, 15-min confirm):
- EMA 9 / EMA 21, alpha 2/(n+1). Bull cross → CALL side, bear cross → PUT side.
- Valid only if: cross within last 3 closed candles, gap ≥ 0.10 × ATR(14), EMA21 slope agrees.
- Store per cross: cross time (IST candle close), tf, cross price, EMA9 & EMA21 at cross, bars since, % move since, 15-min trend (agrees/against), daily EMA50 side.

**IV**:
- ATM IV (CE & PE; `ivSource` feed/bsm shown) now vs 30 min ago, vs today's open, vs 7-day average.
- RISING = ≥ +2 points vs open AND above 7-day average.
- IV PERCENTILE from own stored daily ATM IV history (needs ≥ 60 days; else "IV history short").
- Flag `IV TOO HIGH` if IV > 7-day avg by 30%+, IV percentile > 80, or result/event within 3 days.

**OI**:
- Future buildup on 15-min windows: price↑OI↑ Long buildup · price↓OI↑ Short buildup · price↑OI↓ Short covering · price↓OI↓ Long unwinding.
- Options ATM±2: CALL side healthy = PE OI adding at/below ATM and CE OI unwinding; PUT side mirror. PCR vs open.
- IMPROVING = buildup agrees with side AND OI change ≥ +1% in last 15 min.

**Hard gates** (any fail → Side = WAIT, show reason):
- Room to run: CALL → distance spot → highest-CE-OI strike above spot ≥ 1.5 × spot move needed for +60% premium (≈ 0.6 × premium / delta). PUT → mirror with highest-PE-OI strike below.
- Expected move ≥ breakeven: expected move = ATR(14, 15-min) × √(15-min bars left to 15:15), capped by daily ATR(14); breakeven = premium / delta (spot points).
- After 14:00 no new buys unless score = 10. Show theta ₹ per lot per hour.
- `IV TOO HIGH`.
- Option spread > 2.5% of premium · option volume < 500 contracts (verify unit shares vs contracts, convert) · stock in F&O ban · outside 09:30–14:45 · expiry ≤ 2 trading days (use next month).

**Score** (raw 0–15 → shown 1–10 = clamp(round(raw × 10 / 15), 1, 10); also show raw "12/15"):
EMA cross 3 · 15-min agrees 1 · IV rising 2 · OI improving 2 · volume > 1.5× avg20 1 · price on the side's side of VWAP 1 · IV percentile 20–60 and rising +1 (> 80 → −1) · NIFTY 15-min EMA9/21 same side +1 (against −1) · sector index same side +1 · relative strength vs NIFTY ≥ +0.5% (CALL) / ≤ −0.5% (PUT) +1 · option premium above its own session VWAP AND option volume > 2× its 20-bar average +1.

**Side**: CALL if bull score ≥ 8 and all gates pass; PUT if bear score ≥ 8 and all gates pass; else WAIT. Always show score and +/−.

**News**: show the news-lane score 1–10 and +/−. News against the side → flag `NEWS AGAINST` → Side stays WAIT until the owner confirms.

**Option details** (ATM and 1 OTM): premium, bid/ask, spread %, IV, delta, lot (registry only), 1-lot ₹, lots for ₹25,000 (0 → "CAPITAL TOO LOW", never hide), SL −30%, target +60%, loss ₹ / profit ₹ (net via charges.js).

**Exit plan** on every CALL/PUT: book 50% at +40%, trail the rest by 5-min close vs EMA21 or Supertrend(10,3), hard SL −30%, square-off 15:15.

**7-point IV check** on every CALL/PUT: 7-day ATM CE/PE IV trend · straddle premium now vs 7 days ago · premium change split (price / IV / time) · breakeven % move · past event-day moves · IV-crush risk · days to expiry + daily theta.

Accept: unit tests for every rule; one full live session runs without crash.

### PHASE 1A — MULTIPLIER TRACKER

For every subscribed contract, on every closed 1-min and 5-min candle:
- Multiple from day low, from today's open, from previous close.
- Milestone alerts at 1.5X, 2X, 3X, 5X, 10X, 25X (from day low), each once per contract per day, with minutes taken.
- MULTIPLIER BOARD: Contract | Underlying | Strike | CE/PE | Expiry | Days left | Low → Now | Multiple | Milestone | Time taken | Delta | IV | OI Δ | Volume x | Reason (from 1B/1C/1D).

### PHASE 1B — POTENTIAL MULTIPLE DETECTOR (before the move)

- Potential X = Black-Scholes premium (current IV) if spot moves by the expected move in the side's direction ÷ current premium. Also show Potential X at 2× expected move.
- Probability = |delta| (approx, risk-neutral).
- Potential score 0–10, +1 each: EMA 9/21 cross in side's direction · spot within 0.5 × ATR of a big OI wall AND that wall's OI unwinding (writers covering → squeeze) · strike volume > 3× its 20-bar avg while premium is still ≤ its session VWAP + 2% · IV rising from IV percentile < 50 · futures OI buildup agrees · days to expiry ≤ 3 and gamma high · index/sector moving the same way · range compression (BB width in lowest 20% of last 100 bars) then breakout candle · news-lane score ≥ 7 in the side's direction · favourable mismatch type (1C). Writers covering at the nearest big wall (1D) adds +2.
- Buckets: "2X candidate" (Potential X ≥ 2, prob ≥ 0.30) · "5X candidate" (≥ 5, prob ≥ 0.10) · "25X lottery" (≥ 25, any prob; separate box, label "LOTTERY — very low probability", never auto CALL/PUT).
- Capital view: lots for ₹25,000, loss ₹ if premium goes to zero, profit ₹ at 2X / 5X / 25X.

### PHASE 1C — OI vs PRICE MISMATCH (15-min windows; futures + ATM±5 options)

1. Price ↑, FUT OI ↓ → "Short covering — fast but may fade"
2. Price ↓, FUT OI ↓ → "Long unwinding — fast but may fade"
3. Price flat (|move| < 0.3 × ATR), FUT OI ↑ > 3% → "Silent build-up — big move loading"
4. Price ↑, heavy CE OI adding above spot + PE OI unwinding → "Rally into call writers — resistance"
5. Price ↓, heavy PE OI adding below spot + CE OI unwinding → "Fall into put writers — support"
6. Spot moves the side's way but premium falls → "IV crush / theta — option underperforming"
7. Premium rises more than delta × spot move → "IV-driven premium rise — check IV"
8. Volume > 3× with < 0.2 × ATR price change → "Absorption — big player active"
9. Highest CE or PE OI strike shifts ≥ 1 strike → "Wall shifted up/down"

Each: time, type, strength 1–10, favours CALL / PUT / NONE; feeds 1B. MISMATCH BOARD + chart markers (click → chart at that candle).

### PHASE 1D — CALL WRITING / PUT WRITING ON CHART

Data: ATM±10 (index) / ATM±5 (stocks), current expiry (+ next if ≤ 2 days left). 5-min snapshots in table `oi_strike_snap`.

Classify every strike every 5 min (option OI change vs premium change):
- OI ↑ + premium ↓ → WRITING (Call Writing / Put Writing)
- OI ↑ + premium ↑ → BUYING
- OI ↓ + premium ↑ → SHORT COVERING (writers exiting)
- OI ↓ + premium ↓ → LONG UNWINDING

Thresholds: OI change ≥ 2% and ≥ 1 lot-equivalent; premium change ≥ 1%. Strength = OI added (contracts) × |premium change %|, ranked 1–10 per day.

Chart layers (toggle buttons):
1. "OI Profile" panel right of the price axis: red bars = CE OI, green bars = PE OI per strike; darker = added today; hollow = unwound today.
2. "Writing Lines": thick red at max Call Writing strike (label "Call Writing 24900 | +38.2L OI"), thick green at max Put Writing strike; dotted lines for 2nd and 3rd.
3. "Writing Zone": shaded band between max Put Writing and max Call Writing strikes; colour changes when spot breaks out.
4. Candle markers (strength ≥ 6): ✎ red "CW <strike>", ✎ green "PW <strike>", ↺ "CE SC <strike>" (call writers covering, bullish), ↺ "PE SC <strike>" (put writers covering, bearish).
5. Lower pane "Writing Flow": net CE OI change vs net PE OI change (ATM±5) and PCR line; crossovers marked.
6. Hover tooltip: strike, CE/PE, OI now, OI change (day / 15 min), premium change, class, time.
7. Click marker → strike popup with that strike's OI and premium chart for the day.

WRITING BOARD: Time | Underlying | Strike | CE/PE | Class | OI Now | OI Δ 15m | OI Δ Day | Premium Δ % | Strength | Distance from spot % | Meaning ("Resistance building", "Support building", "Resistance breaking (call writers covering)", "Support breaking (put writers covering)").

Links: writers covering at the nearest big wall while spot moves through it → +2 Potential score for that side. Fresh heavy writing just above spot (CE) → −1 CALL score; just below spot (PE) → −1 PUT score.

### PHASE 1E — REVERSAL ENGINE (stocks, stock options, indices)

Signals (5-min main, 15-min confirm; TOP → PUT, BOTTOM → CALL):
1. Stretch: ≥ 2.0 × ATR(14) from session VWAP, or beyond ±2 SD VWAP band (2 pts)
2. EMA stretch: ≥ 1.5 × ATR(14) from EMA21
3. RSI(14) divergence at the extreme (2 pts)
4. Exhaustion candle (shooting star / hammer / engulfing, wick ≥ 60% of range)
5. Volume climax ≥ 3× avg20 at the extreme, next candle volume falls
6. Extreme at the biggest CE OI wall (top) / PE OI wall (bottom) with fresh writing in last 15 min
7. Mismatch type 1/2 or 4/5 (1C)
8. Failed breakout: ORB or day high/low broken, then 5-min close back inside within 2 candles
9. Confirmation (REQUIRED, 2 pts): next candle closes beyond the exhaustion candle's opposite end AND EMA9 slope changes sign
10. Market filter: NIFTY / sector not trending hard against (15-min EMA9/21 flat or turning)

Raw 0–14 → shown 1–10 with +/−. Side = PUT/CALL only if shown score ≥ 7 AND signal 9 present; else WAIT. Block after 14:30 and on result/event days.

Success definitions (shown on screen):
- STOCK success = spot moves ≥ 1.0 × ATR in reversal direction BEFORE 0.5 × ATR against, within 12 five-min bars and before 15:15. Also record MFE / MAE in ATR units.
- OPTION success = ATM (and 1 OTM separately) premium hits +40% BEFORE −30%, before 15:15; entry = next candle ask; costs via charges.js. Also record max multiple reached.

Success % sources:
1. Backtest 12 months, walk-forward (train 6, test 2, roll). Report only out-of-sample.
2. Live paper, rolling 30 trading days.
3. Show "Stock 58% (n=214, 51–64%) | Option 41% (n=214, 35–48%)" with Wilson 95% range. n < 30 → "Not enough data (n=…)".
4. Breakdowns: signal combination, score bucket (7 / 8 / 9–10), timeframe, time of day (09:30–11:00 / 11:00–13:00 / 13:00–14:30), stock, TOP vs BOTTOM, ATM vs OTM1, index vs stock.
5. Expectancy (avg R after costs) and profit factor beside every success %.

UI tab REVERSAL: Time | Symbol | Type | Score ± | Signals hit | Price | VWAP dist (ATR) | RSI div | OI wall | Mismatch | Stock Success % (n) | Option Success % (n) | Avg R | Side | ATM/OTM1 premium | Lots ₹25,000 | SL/Target | Flags. Row "Success %" = history of the same signal combination for that stock (fallback all stocks). Click → chart at the reversal candle with marker, VWAP ±2SD bands, EMA 9/21, RSI pane with divergence line, OI wall lines, outcome shading for past signals. Page REVERSAL STATS: summary cards, all breakdowns, paper equity curve, best/worst setups.

### PHASE 2 — VERIFY (market open; tv.dhan.co open beside)

- Built candles vs Dhan official 1-min, 20 symbols: OHLC ≥ 99% match (1-tick tolerance), volume within 2%.
- EMA 9/21, VWAP, ATR, Supertrend vs tv.dhan.co, 10 symbols × 3 timeframes: diff ≤ 0.05% of price; every cross on the same candle. Record EMA seed decision (first vs SMA).
- Replay a recorded day tick-by-tick: closed-candle signals never change (no repaint).
- Writing board vs Dhan/NSE option-chain OI change for 5 strikes: units confirmed (contracts).

### PHASE 3 — IV HISTORY

- Daily 15:15 job: ATM CE/PE IV + straddle premium per underlying → table `iv_history`.
- Backfill ≥ 60 trading days from Dhan expired-options data (rollingoption, ATM, `iv` field).

Accept: IV percentile filled for ≥ 90% of universe; gaps listed.

### PHASE 4 — BACKTEST (same code as live, no fork)

- 12 months, 5-min candles + rollingoption premium (ATM / ATM±1). Entry next candle open/ask, exits per exit plan, costs via charges.js + slippage ticks. No look-ahead.
- Report for EMA/IV/OI signals, 2X/5X candidates and reversal engine: trades, win %, avg R, expectancy, profit factor after costs, max drawdown, by score bucket, time of day, factor, stock vs index. For 2X/5X candidates: % that actually reached 2X / 5X, median time to reach.
- Profit factor after costs < 1.3 for a signal family → stop and propose fixes (no live alerts for it).

### PHASE 5 — PAPER TRADING (4 weeks or ≥ 100 trades)

- Every CALL/PUT auto-enters paper. Open positions persisted (survive restart) with entry IV, delta, score and all factors.
- Paper vs backtest gap reported (fill, slippage, win %); gap > 20% → investigate.

### PHASE 6 — ACCOUNT RISK

One risk module: max daily loss ₹, max open trades, max trades/day, stop after 2 consecutive losses, one position per underlying. All persisted (survive restart). Read-only first, then enforce on paper.

### PHASE 7 — ALERTS (§8)

### PHASE 8 — LEARNING

After 200 outcomes: win rate / avg R per factor, score bucket and signal family; propose weight or gate changes with evidence. Never auto-apply; owner approves.

### PHASE 9 — LIVE (only if the owner types `ENABLE LIVE`)

Static IP registered, LIMIT orders only (ask + 1–2 ticks), Super Order with SL/target, ≤ 1 order/s, kill-switch tested, 1 lot only, manual confirm for the first 2 weeks. Verify current SEBI / Dhan retail-algo rules before enabling.

## 5. UI (English labels)

Page `public/iv-oi-ema.html` (+ `/public/js/iv-oi-ema-view.js`, shared `/public/css/app.css`). Tabs: STOCKS · INDEX · MULTIPLIER BOARD · MISMATCH BOARD · WRITING BOARD · REVERSAL · LOTTERY · ALERTS · SETTINGS.

Main table columns:
Time | Symbol | Side | Score x/10 ± | Raw /15 | EMA Cross | Cross Time | Cross Price | Bars Since | % Since Cross | IV Now | IV Δ Open | IV vs 7D | IV %ile | OI Buildup | OI Δ 15m | PCR | Vol x | VWAP | NIFTY | Sector | RS % | Opt Flow | Room % | Exp Move % | BE Move % | Theta ₹/hr | Potential X | Prob | Mismatch | ATM/OTM1 Premium | Lot | 1-Lot ₹ | Lots | SL/Target | Loss/Profit ₹ | News ± | Flags

Chart (opens immediately on click of EMA Cross cell, symbol, or any board row; URL `?symbol=&tf=5&at=<epoch>`):
- 5-min candles, EMA 9 + EMA 21 (different colours), VWAP (+ ±2SD bands toggle), volume pane.
- Auto-zoom to the relevant candle (cross / mismatch / milestone / reversal) with ▲/▼ marker labelled e.g. "EMA 9×21 @ 10:35, ₹1,234.50"; line at that price; info box (time, price, EMA values, bars since, % since).
- Writing layers from 1D; CE/PE OI wall lines.
- Tabs 3m / 5m / 15m with all of today's crosses marked.
- Second pane: ATM CE/PE premium with SL / +40% / target lines and IV line.
- Filters, sort, data age; stale > 5 min → grey "STALE".

API: `GET /api/iv-oi-ema/table`, `/chart/:symbol?tf=`, `/option/:symbol`, `/boards/:name`, `/reversal/stats`, WS push per closed candle.

## 6. LEARNING LOG

Store every candidate and alert with all inputs, score, gates, side and paper outcome (max multiple reached, time to 2X, SL hit). Used by Phases 4, 8 and the 15:45 summary.

## 7. DATA STORAGE (new tables)

`signals`, `oi_strike_snap`, `iv_history`, `multiplier_events`, `mismatch_events`, `reversal_events`, `alerts_log`, `paper_trades`, `config_changes`. Timestamps stored UTC, shown IST.

## 8. ALERTS (final)

Channels: Telegram (token in keyring) + on-page toast + sound + alert log page (`public/alerts.html`). Every alert tagged `[STOCK]` or `[INDEX]` with priority and a chart deep-link to the exact candle. No duplicate of the same type + contract within 15 min unless it upgrades (e.g. 2X → 5X). Sent within 30 s of candle close.

P1 — TARGET (loud, always on)
1. 2X candidate · 2. 5X candidate · 3. Multiplier milestone 1.5X–25X with minutes taken · 4. OI wall squeeze (spot near wall + writers covering) · 5. Silent build-up · 6. Squeeze reversal at an OI wall

P2 — TRADE SIGNALS (normal sound)
7. EMA 9/21 CALL/PUT (score ≥ 8, gates passed) · 8. Reversal TOP/BOTTOM (with stock and option success % and n) · 9. Mismatch strength ≥ 7 · 10. Heavy Call Writing / Put Writing (strength ≥ 8) · 11. Writing wall shifted · 12. IV spike +3 pts in 15 min · 13. Strike volume burst > 3× · 14. Range breakout after squeeze · 15. 25X LOTTERY (muted by default)

P3 — RISK & EXIT (short beep, open positions)
16. +40% book half / +60% target / −30% SL · 17. Trail exit (EMA21 / Supertrend) · 18. IV crush on open position · 19. Reversal against open trade → "Exit warning" · 20. 15:00 reminder, 15:15 square-off · 21. Daily loss limit / 2 consecutive losses → stop for the day

P4 — INFO (silent, digest)
22. News-lane score ≥ 7 (score 1–10, ±, CALL/PUT/WAIT) · 23. Results/events next 3 days · 24. F&O ban changes · 25. NIFTY/BANKNIFTY 15-min trend change · 26. Expiry-day notice

P5 — SYSTEM HEALTH (silent unless critical)
27. Data STALE > 5 min, WS disconnect/reconnect, token problem, Data API plan not Active · 28. Option-chain rate limit hit, missing data > 10% of universe

Message format (Gujarati text, symbols/labels English):
```
[P1][INDEX] NIFTY 24850 CE (exp <date>) — 5X candidate
Premium ₹12.40 | Potential 5.8X | Prob 0.12 | Score 8/10 + | Side CALL
OI wall 24900 CE unwinding | IV 13.2 ↑ | Lots for ₹25,000: … | Zero-risk ₹… | Chart: <link>
```

Schedule: 09:00 pre-open digest (P4) · live 09:15–15:30 · 15:45 day summary: every P1/P2 alert with outcome (max multiple after alert, time to 2X, SL hit or not).

Settings page: each alert type on/off, thresholds, mute LOTTERY, quiet mode (P1 only). All in config.

## 9. TESTS (minimum)

Cross detection + no-repaint replay · IV rising / level / percentile · OI buildup · each gate · score normalisation · forced WAIT · multiplier milestones · potential X calculation · each mismatch type · writing classification + chart lines/markers · reversal signals + success labelling (stock and option) + Wilson interval + n<30 rule · alert dedupe and upgrade · chart deep-link opens at the right candle · IV daily job · config validation.

## 10. CONFIG — `config/option-system.json`

Create with exactly these keys and defaults. Validate on start (unknown key → error). Settings page edits it; every change logged (old → new, time) in `config_changes`. Owner will set `risk.max_daily_loss_rs` and capital values after deciding total option capital.

```json
{
  "universe": {
    "stocks_from": "dhan_master_OPTSTK",
    "indices": ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"],
    "stock_strikes_each_side": 5,
    "index_strikes_each_side": 10,
    "include_next_expiry_if_days_left_le": 2,
    "min_stock_price": 50
  },
  "session": {
    "tz": "Asia/Kolkata", "open": "09:15", "close": "15:30",
    "entry_start": "09:30", "entry_end": "14:45",
    "no_new_after": "14:00", "no_new_after_exception_score": 10,
    "square_off": "15:15", "reminder": "15:00"
  },
  "candles": { "main_tf": 5, "confirm_tf": 15, "fast_tf": 3, "warmup_bars": 200, "close_grace_ms": 1500 },
  "ema": { "fast": 9, "slow": 21, "trend": 50, "seed": "first", "cross_lookback_bars": 3, "min_gap_atr": 0.10, "slope_bars": 3 },
  "indicators": {
    "atr": 14, "rsi": 14, "adx": 14, "adx_min": 20, "chop": 14, "chop_max": 61.8,
    "supertrend_period": 10, "supertrend_mult": 3, "vol_avg": 20, "vol_spike_x": 1.5,
    "bb_period": 20, "bb_sd": 2, "squeeze_pct": 20, "vwap_band_sd": 2
  },
  "iv": {
    "rising_points_vs_open": 2, "spike_points_15m": 3, "too_high_vs_7d_pct": 30,
    "pctile_min_days": 60, "pctile_good_low": 20, "pctile_good_high": 60, "pctile_too_high": 80,
    "event_block_days": 3, "snapshot_time": "15:15"
  },
  "oi": {
    "window_min": 15, "improve_min_pct": 1.0, "silent_buildup_pct": 3.0,
    "silent_buildup_max_move_atr": 0.3, "wall_near_atr": 0.5, "wall_shift_strikes": 1
  },
  "writing": {
    "snapshot_min": 5, "oi_change_min_pct": 2.0, "premium_change_min_pct": 1.0,
    "marker_min_strength": 6, "alert_heavy_strength": 8, "alert_covering_strength": 7, "lines_top_n": 3
  },
  "mismatch": { "alert_min_strength": 7, "absorption_vol_x": 3, "absorption_max_move_atr": 0.2 },
  "multiplier": {
    "milestones": [1.5, 2, 3, 5, 10, 25], "base": "day_low",
    "candidate_2x_min_prob": 0.30, "candidate_5x_min_prob": 0.10, "lottery_min_x": 25,
    "strike_vol_burst_x": 3, "expiry_gamma_days": 3
  },
  "gates": {
    "room_to_run_x": 1.5, "max_spread_pct": 2.5, "illiquid_spread_pct": 3.0,
    "min_option_vol_contracts": 500, "block_fo_ban": true, "block_event_day": true,
    "otm_block_expiry_week": true
  },
  "score": {
    "raw_max": 15, "trade_min": 8, "max_opposite": 2,
    "weights": {
      "ema_cross": 3, "confirm_tf": 1, "iv_rising": 2, "oi_improving": 2, "volume": 1,
      "vwap": 1, "iv_level": 1, "market": 1, "sector": 1, "rel_strength": 1, "option_flow": 1
    },
    "rel_strength_min_pct": 0.5, "option_flow_vol_x": 2
  },
  "reversal": {
    "vwap_stretch_atr": 2.0, "ema_stretch_atr": 1.5, "wick_min_pct": 60, "climax_vol_x": 3,
    "failed_breakout_bars": 2, "trade_min_score": 7, "require_confirmation": true,
    "block_after": "14:30", "success_stock_atr": 1.0, "fail_stock_atr": 0.5, "success_window_bars": 12
  },
  "option_trade": {
    "capital_per_trade": 25000, "strikes": ["ATM", "OTM1"],
    "sl_pct": 30, "target_pct": 60, "partial_book_pct": 40, "partial_book_qty_pct": 50,
    "trail": "ema21_or_supertrend", "entry_price": "next_candle_ask", "slippage_ticks": 2
  },
  "risk": {
    "max_daily_loss_rs": 10000, "max_open_trades": 3, "max_trades_per_day": 6,
    "stop_after_consecutive_losses": 2, "one_position_per_underlying": true
  },
  "stats": {
    "min_samples_for_pct": 30, "ci": "wilson95", "paper_rolling_days": 30,
    "backtest_months": 12, "wf_train_months": 6, "wf_test_months": 2, "learning_min_outcomes": 200
  },
  "alerts": {
    "dedupe_min": 15, "send_within_s": 30, "telegram": false, "sound": true,
    "lottery_muted": true, "quiet_mode_p1_only": false,
    "predigest_time": "09:00", "summary_time": "15:45", "stale_after_min": 5
  },
  "data": {
    "chain_min_interval_s": 3.1, "ws_max_connections_this_bot": 1,
    "ws_batch": 100, "ws_instrument_budget": 5000
  }
}
```

Rule: do not tune any value on the backtest test period. All defaults are starting points, not proven values.

## 11. REPORT FORMAT (every phase report and daily report)

Gujarati script, simple words; numbers, stock names, labels in English; tables. Fixed 8 sections:

1. Header (date, phase/run, universe count)
2. Short summary (max 5 lines)
3. Market table (NIFTY / BANKNIFTY / sector direction; counts: crosses, IV rising, OI improving, all gates passed, 2X/5X candidates, mismatches, reversals)
4. Ranked main table (score 1–10, +/−, CALL / PUT / WAIT, Potential X, Prob, Room %, Exp vs BE)
5. Top-3 detail (exit plan + 7-point IV check)
6. Avoid list (WAIT + reason)
7. Calendar (results / events / expiries in the next 3 days)
8. Unverified list + disclaimer ("માહિતી માટે છે, રોકાણ સલાહ નથી.")

End every report with the recommended next step.

## 12. ORDER OF EXECUTION

Phase 0 → 1 → 1A → 1B → 1C → 1D → 1E → 2 → 3 → 4 → 5 → 6 → 7 → 8 → (9 only on `ENABLE LIVE`). Stop and report after each.
