# Pre-Blast DIRECTION Study — Frozen Protocol (queue item 8, 2026-11-16)

The 12y pre-blast study measured P(|5d move|>5% | OI build) but showed NO
direction: the 25% build cell raised blast odds (+4.9pp) without saying
WHICH way. This study tests whether two frozen directional gates recover a
usable up-vs-down split on the SAME blast window.

READ-ONLY. 0 Dhan, 0 network. Output: outputs/dr-blast-direction/result.json.
Protocol frozen BEFORE the first run; verdict rule fixed in advance.

## 1. Signal set (frozen)

- 25% OI build days, same definitions as the 12y backtest:
  CALL-build: ce_chg ≥ +25 AND pe_chg ≤ −25 (same-day OI, 1000-contract
  minimums, active-expiry totals from opt_daily lake).
  PUT-build: pe_chg ≥ +25 AND ce_chg ≤ −25.
- Windows 2015-01-01..2026-10-08 (12y).

## 2. Directional gates (frozen, measured on the signal day's official EOD)

- G0 = no gate (the reference cell, 56.3%-style continuation does NOT apply
  here; this is the pre-blast set).
- G1 = above/below EMA200 (official closes, 200-day window; first 200
  days of a symbol = EMA_WARMUP, excluded and counted).
- G2 = 200-day close percentile: pctl = position of today's close within
  the last 200 closes. LOW ≤ 20, MID 20–80, HIGH > 80.
- Cells: {CALL-build, PUT-build} × {G0, G1a, G1b, G2L, G2M, G2H}.

## 3. Outcomes (frozen)

- UP-BLAST: close[R+5] ≥ close[R] × 1.05
- DN-BLAST: close[R+5] ≤ close[R] × 0.95
- BLAST: either. R+5 = 5 regular sessions after the signal day (the held
  trading_day calendar).

## 4. Verdict rule (frozen)

A directional gate "works" for a build side ONLY IF, in that gate cell:
n ≥ 30 days AND |P(UP-BLAST) − P(DN-BLAST)| ≥ 4pp AND the majority class
count ≥ 65% of n. Otherwise: NO_DIRECTIONS_RECOVERED (reported as such).
Per-year counts are printed so a stable vs one-year-driven pattern is
visible without any new gate being invented after the fact.

## 5. Integrity

- n is expected to be SMALL (25% build days ≈ 114 CALL + 90 PUT in 12y).
  Sub-gates will have n in the teens–fifties. The verdict rule above
  (n ≥ 30) is the floor; any cell below it is reported as INSUFFICIENT_N,
  never extrapolated. The study's allowed conclusion is either "a gate
  split recovered direction" or "direction remains unmeasured" — both
  are final, no re-shopping.
- No look-ahead: gates use the signal day's own EOD close/EMA only.
