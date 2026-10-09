# 205 — Owner specification inbox (received 2026-10-09, not yet started)

The owner pasted these two specifications on 2026-10-09 without a run instruction. They are kept here verbatim
in substance so nothing is lost; work starts only on the owner's word. Related, already built: docs/198-199
(no-repaint), docs/200 (alerts engine), docs/204 (OI-price mismatch #7).

## A. PHASE 1D — CALL WRITING / PUT WRITING ON CHART (stocks + indices)

- Detection per strike (ATM±10 indices, ATM±5 stocks; 5-min and 15-min windows): CALL WRITING = CE OI ↑ (≥ +3%
  default) and CE premium ↓/flat; PUT WRITING mirror; CALL/PUT BUYING = OI ↑ and premium ↑; CALL/PUT SHORT COVERING =
  OI ↓ and premium ↑ (squeeze fuel); UNWINDING = OI ↓ and premium ↓. Label "estimated from OI + premium". Strength 1-10
  = OI change in contracts vs that strike's 20-window average. Contracts = OI ÷ lot. Missing → "—".
- Chart overlays (Lightweight Charts v5, English labels): (1) OI profile bars at strike levels (priceToCoordinate),
  red CE / green PE, lighter segment = today's change, toggle Total | Change today | Change 15m; (2) writing zones —
  top-3 CW (red dashed "CE writing 24900 +1.2L") and PW (green dashed), thickness = strength, update each closed candle;
  (3) CE WALL / PE WALL lines, arrow marker on wall shift "CE WALL 24900→25000"; (4) candle markers for strength ≥ 7:
  CW red, PW green, CSC orange, PSC blue, hover details; (5) bottom pane "WRITING FLOW": net CE / net PE writing
  histograms (ATM±5) + PCR line; (6) S/R text box with bias. Toggles; 3m/5m/15m; click from any table opens the chart
  with overlays.
- Table "WRITING BOARD": Time | Underlying [STOCK/INDEX] | Strike | CE/PE | Type | OI Δ (contracts) | OI Δ % |
  Premium Δ % | Strength | Distance from spot % | Bias | Chart — sortable, filters.
- Links: feeds mismatch types 4, 5, 9 and squeeze triggers; new alerts P2 "Heavy CALL/PUT writing (≥ 8)", P1 "CALL/PUT
  writers covering near spot"; score CALL +1 if PE writing below spot dominates and CE writers cover (PUT mirror).
- Tests: each classification, overlay price alignment, marker candle, wall-shift arrow, index + stock render, no
  fabricated values when OI missing.

## B. CONFIG — config/option-system.json (single source of numbers)

All modules read from it; validate on start, unknown key → error; settings page edits it; every change logged
(old → new, time). Sections and defaults as pasted: universe (indices NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX;
stock strikes ±5, index ±10; next expiry if ≤ 2 days left; min stock price 50), session (09:15-15:30, entry
09:30-14:45, no new after 14:00 unless score 10, square-off 15:15, reminder 15:00), candles (5 / 15 / 3 min, warm-up
200, close grace 1500 ms), ema (9/21/50, seed "first", lookback 3, min gap 0.10 ATR, slope 3 bars), indicators (ATR/
RSI/ADX 14, ADX min 20, CHOP 14 max 61.8, Supertrend 10×3, vol avg 20, spike 1.5×, BB 20/2, squeeze 20%, VWAP band 2
SD), iv (rising +2 vs open, spike +3 in 15m, too high +30% vs 7d, percentile min 60 days, good 20-60, too high 80,
event block 3 days, snapshot 15:15), oi (window 15, improve 1%, silent build-up 3% with move ≤ 0.3 ATR, wall near 0.5
ATR, shift 1 strike), writing (snapshot 5, OI Δ 2%, premium Δ 1%, marker 6, heavy alert 8, covering 7, top 3),
mismatch (alert 7, absorption 3× vol, ≤ 0.2 ATR), multiplier (milestones 1.5/2/3/5/10/25 from day low, 2X prob 0.30,
5X 0.10, lottery 25X, burst 3×, expiry gamma 3 days), gates (room 1.5×, spread 2.5% / illiquid 3%, min option volume
500, block ban/event day, OTM blocked expiry week), score (raw max 15, trade ≥ 8, max opposite 2, weights ema_cross 3,
confirm_tf 1, iv_rising 2, oi_improving 2, volume/vwap/iv_level/market/sector/rel_strength/option_flow 1 each,
rel strength 0.5%, flow 2×), reversal (VWAP stretch 2 ATR, EMA 1.5 ATR, wick 60%, climax 3×, failed breakout 2 bars,
score 7, confirm, block after 14:30, success 1 ATR / fail 0.5 ATR / window 12), option_trade (₹25,000, ATM/OTM1,
SL 30%, target 60%, book 50% at +40%, trail EMA21/Supertrend, entry next candle ask, slippage 2 ticks), risk (₹10,000
daily loss, 3 open, 6 per day, stop after 2 losses, one per underlying), stats (30 samples, Wilson 95, paper 30 days,
backtest 12 months, walk-forward 6/2, learning 200 outcomes), alerts (dedupe 15, send ≤ 30 s, telegram false, sound,
lottery muted, quiet off, digest 09:00, summary 15:45, stale 5 min), data (chain ≥ 3.1 s, 1 WS connection, batch 100,
budget 5000).

## Conflicts with what is built and verified (to resolve before adopting B)

| key | spec | built now | note |
|---|---|---|---|
| ema.seed | "first" | SMA seed (scanner, chart, ta.js) | docs/198 §6 requires ONE seed everywhere; after 200 warm-up bars the difference is negligible, but switching means re-running the no-repaint harness |
| iv.pctile_min_days | 60 | 20 sessions (scanner IV percentile) | 60 means the percentile gate stays off for ~3 months of recording |
| session.no_new_after vs entry_end | 14:00 vs 14:45 | — | 14:00 rule with a score-10 exception overrides entry_end — confirm intent |
| option_trade.entry_price | next_candle_ask | — | historical bid/ask is not recorded; ask is only available live |
| universe.stock_strikes_each_side | 5 | blast-watch ladder ±3 | ±5 raises the Dhan feed load ~60% (within 5,000) |
