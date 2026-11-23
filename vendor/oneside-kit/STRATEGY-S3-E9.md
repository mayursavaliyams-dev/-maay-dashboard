# STRATEGY-S3-E9 — Strategy Combinations for One-Side / Big Moves (FROZEN)

Status: PRE-REGISTERED. Frozen 18 Nov 2026 (owner answers). Do not change rules after the first run.
Owner: S3 (backtest only). Data: local disk only (no new fetch needed) — may run during market hours.

## 1. Owner decisions (fixed)
- Accuracy = BOTH: (a) direction hit-rate of the stock, (b) option P&L after costs.
- Combos tested now: C1 (In-Play ORB) and C3 (One-Side + Options Confirm).
- Universe: F&O STOCKS only (no indices). Point-in-time F&O list per date.
- Expiry day: report separately (expiry day vs all other days), never mixed.

## 2. Data
- Underlying 1-min OHLCV: 2017 → latest available.
- Stock options 1-min (price, volume, OI if present): 2020 → latest available.
- Daily OHLC for ATR14 (Wilder), computed from PRIOR completed days only.
- Point-in-time: F&O list, lot size, expiry calendar, corporate-action adjusted prices.
- Closed bars only. No look-ahead. Missing data = skip that event and count it in a "skipped" table.

## 3. Common definitions
- ATR = ATR14 daily (prior days). Session 09:15–15:30. Forced exit 15:15.
- Option contract: ATM strike of the nearest monthly expiry (if days to expiry ≤ 2, use next month);
  CE for long, PE for short. Option entry = open of the next 1-min bar after the signal bar.
- Liquidity filter (fixed): median 1-min volume of that strike in the previous 30 minutes ≥ 1 lot;
  else record "no liquid contract" (direction metric still counted).
- Costs: existing cost model (charges.js, read-only) — brokerage, STT, exchange, SEBI, stamp, GST —
  plus slippage = max(half observed spread, 0.5% of premium) on entry and on exit.
- Direction hit (primary): after entry, underlying reaches +1.0 ATR in trade direction BEFORE
  −0.5 ATR against, by 15:15. Secondary: +0.5 ATR before −0.5 ATR.
- 2X: option high reaches 2.0 × entry premium before the exit.

## 4. Combo C1 — In-Play ORB (families A Participation + B Price trigger + E Context)
- RVOL5 = volume 09:15–09:20 / average volume of the same 5 minutes over the previous 14 sessions.
- At 09:20: keep stocks with RVOL5 ≥ 1.0, rank by RVOL5, take top 20.
- Direction: first 5-min candle close > open → long only; close < open → short only; equal → skip.
- Entry: first 1-min bar (09:20–11:00) whose high > opening-range high (long) / low < OR low (short).
  Underlying entry = OR level + 0.05% slippage. One trade per stock per day.
- Context (E): skip if NIFTY 09:15–09:20 candle direction is opposite to the trade.
- Variants (2 trials):
  - C1a (paper-faithful exits): stop = 0.10 × ATR from entry on underlying; else exit 15:15.
    Option exits when the underlying exit fires (next bar open).
  - C1b (bot standard option exits): option SL −30%; book 50% at +40%; trail rest 10% from best
    premium; 15:15.
- Control (1 trial): C1-noA = C1a WITHOUT the RVOL top-20 filter (all F&O stocks), to measure what
  the participation filter adds.

## 5. Combo C3 — One-Side + Options Confirm (families C Persistence + D Options + A Participation)
- Persistence (C) = Continuous Move state RUNNING exactly as the backend spec of 19 Nov 2026:
  moveATR ≥ 0.8, pullback ≤ 35%, VWAP side share (last 30 bars) ≥ 90%, score ≥ 7.5,
  after STARTING (moveATR ≥ 0.4, KER30 ≥ 0.35, VWAP side ≥ 75%, score ≥ 6 for 3 bars).
  Use the kit feature code read-only when available; until then implement from this spec and run a
  parity test (≥ 99.5% identical states on 20 random days) before reporting C3.
- Options confirm (D), trade-side ATM and ATM±1, over the last 15 minutes:
  - Option volume ≥ 2.0 × its same-time-of-day average (previous 10 sessions), AND
  - If intraday OI exists: long → CE OI falling ≥ 5% while CE price rising (short covering);
    short → PE OI falling ≥ 5% while PE price rising. Without OI: volume-only, labelled "OI-less"
    (separate row, not a new trial).
- Participation (A): stock day-so-far volume ≥ 1.5 × same-time-of-day average (20 sessions).
- Entry window 09:30–14:30; first bar where all are true; one trade per stock per day.
- Variants (2 trials):
  - C3a (state exits): TIRING → exit 50%; ENDED or 15:15 → exit rest.
  - C3b (bot standard option exits): SL −30%; 50% at +40%; trail rest 10%; 15:15.
- Control (1 trial): C3-noD = C3a without the options confirm.

## 6. Method
- No parameter fitting (all numbers fixed above). Report each calendar year and two halves:
  2017–2021 and 2022–2026 (option metrics from 2020).
- Random baseline: 1,000 simulations per variant — same entries per day, random stocks from that
  day's universe, random minutes in the same entry window, same direction mix, same exits.
- Deflate with the global trial count in TRIALS.md (add E9's 6 trials first).
- Expiry day (stock option expiry date) vs other days: separate rows in every table.

## 7. Metrics (per variant, per year, expiry vs non-expiry)
- n events, skipped (by reason), no-liquid-contract count.
- Direction hit-rate (+1 ATR before −0.5 ATR) with 95% Wilson CI; secondary +0.5 ATR rate.
- Option: win %, PF after costs, average R, median R, max drawdown, 2X rate, avg holding minutes.
- vs random: percentile for hit-rate and for PF.

## 8. Gate (unchanged)
PROMISING only if: OOS PF after costs ≥ 1.3, n ≥ 100, beats random p95, positive in ≥ 70% of years.
Otherwise NO EDGE. No re-tuning after a verdict. PROMISING → MAILBOX to S1 (or the main chat itself if S3 is not running) with frozen rules and
update reports/s3/strategy-status.json.

## 9. Order and timing
1. Copy this file to backtest-s3/STRATEGY-S3-E9.md unchanged; add 6 trials to TRIALS.md.
2. Run C1 (C1a, C1b, C1-noA) first — target report by 14:00.
3. Then C3 (after parity test) — report the same evening.
4. Report in Gujarati, 8-section layout, tables:
   Variant | Group (year / expiry) | n | Hit-rate (CI) | +0.5 ATR rate | Option win % | PF after costs |
   2X rate | vs random pct | Max DD | Decision.
