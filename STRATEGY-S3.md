# STRATEGY-S3 — ORB + High/Low map + EMA 9/15/21/50/200 on 3-minute candles

**Status: DRAFT (not frozen).** The owner's prompt was cut at "no trades after". This file is frozen (SHA-1
written into every result file) only when the full text has arrived and no rule below is still open.
After freezing, no rule changes; a change = a new version (STRATEGY-S3 v2) and a new run, never an edit.

## 1. Data and bars

- 3-min bars built from 1-min, buckets aligned to 09:15 (09:15–09:17, 09:18–09:20, …, last bucket ends 15:29).
  A bucket with < 3 minutes is kept and flagged. No bar is invented; a missing minute stays missing.
- Sources and depth: see `reports/s3/step0-data-discovery-2026-10-13.md` (underlying 1-min mid-2017 →, option
  1-min ~2020-Q3 →, daily 2006 →).
- Instruments: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, plus a liquid-stock list chosen for each year by
  the PREVIOUS year's option turnover in the F&O bhavcopy (top 50), so nothing from the future is used.

## 2. Levels (the High/Low map), known before the session opens unless stated

| Level | Definition | Known at |
|---|---|---|
| ORB high / low | high / low of the opening range | end of the range |
| Previous day H / L / C | from the daily bar of the previous trading day | 09:15 |
| Previous week H / L | from the last completed Mon–Fri week | 09:15 |
| CPR | P = (H+L+C)/3, BC = (H+L)/2, TC = 2P − BC (previous day) | 09:15 |
| Session VWAP | Σ(typical price × volume) / Σ volume from 09:15; index has no volume → index uses its futures volume if available, else VWAP is UNAVAILABLE for that bar (never a price-only stand-in without saying so) | each bar |

ORB variants (only these): **3 min** (09:15–09:18), **15 min**, **30 min**.

## 3. Indicators

- EMA 9, 15, 21, 50, 200 on 3-min closes; alpha = 2/(n+1); seeded with the SMA of the first n bars; carried
  across days; a bar is usable only after ≥ 600 bars of warm-up.
- Daily EMA 50 / 200 on daily closes (trend filter), value of the previous day.
- ATR(14) on 3-min bars (Wilder), used for the level distance and the stop.

## 4. Entries

LONG (CALL) at a 3-min close when ALL hold:
1. close > ORB high
2. EMA 9 > EMA 15 > EMA 21 > EMA 50
3. close > EMA 200
4. close > session VWAP
5. the next mapped level above (prev-day H, prev-week H, CPR TC/P/BC, whichever is nearest above the close)
   is ≥ 1 × ATR(14) away (no level above = condition passes, said on the trade).

SHORT (PUT): the exact mirror (close < ORB low, EMA 9 < 15 < 21 < 50, close < EMA 200, close < VWAP, next level
below ≥ 1 × ATR away).

Entry variants (only these):
- **A — breakout close:** enter at the OPEN of the next 3-min bar after the signal bar.
- **B — retest:** after a signal, wait for a bar whose low (long) / high (short) touches the ORB level and whose
  close holds beyond it; enter at the next bar's open. No retest by the cut-off time = no trade.

Daily trend filter (daily EMA 50 / 200): reported as a SPLIT of results (with / against / mixed), not as a gate,
so it cannot be chosen after seeing the numbers.

## 5. Exits

Underlying (all years):
- SL = the other side of the ORB or 1.5 × ATR(14) from entry, whichever is CLOSER to the entry.
- Target = next mapped level in the trade direction, or 2R if there is no level (R = entry − SL).
- Trail: exit at a 3-min close beyond EMA 21 (below for long, above for short).
- Square-off at 15:15. Same-bar SL and target → SL is assumed first (worst case).

Option (only years with real premiums, ~2020-Q3 →): ATM option of the signal side at entry (CE long, PE
short, nearest expiry listed in that day's bhavcopy); SL −30 %, book half at +40 %, target +60 %, square-off 15:15.
Fill = next 1-min open + half the measured spread + 2 ticks; costs from `charges.js`.

## 6. Trade limits

- One trade per side per instrument per day.
- No new trades after **[OPEN — owner text cut here]**.

## 7. Measurement

- Per instrument, per year, per regime (regime definitions: OPEN — to be taken from the owner's full text;
  proposed default: India VIX tercile of the previous 250 days × daily EMA 50/200 trend).
- n, win %, PF after costs, average R, max drawdown (₹ and R), longest losing streak.
- Underlying-only results have no instrument cost: reported (a) gross in points and (b) with index-futures
  costs (`charges.js` futures + 1 tick each side). Labelled UNDERLYING ONLY.
- Random baseline: same instrument, same entry minutes, side by a seeded coin, same exits, 2,000 draws →
  median PF and p95; "beats random" = PF > p95.
- n < 30 in a cell → "—". Multiple variants (3 ORB × 2 entries = 6) → Bonferroni note; deflated Sharpe on the
  chosen variant. Walk-forward: no parameter is fitted, so every year is out-of-sample by construction.

## 8. Open items before freezing

1. "No trades after …" time (§6).
2. The rest of the owner's prompt (steps after STEP 1, regime definition, report format).
3. VWAP for indices (no index volume) — futures volume, or report without the VWAP gate for indices.
