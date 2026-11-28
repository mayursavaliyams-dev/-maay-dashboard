# 12-Year IV Study — Frozen Protocol (2026-11-16, Day 1 queue item 3)

Owner context: 7-point IV checklist item 1 ("7-day ATM IV") was `ડેટા મળ્યો
નથી` — local IV files hold only 16 days. This study reconstructs an IV proxy
for 12 years from the SAME NSE official premiums already loaded in
`opt_daily`, so the checklist's IV items become measurable.

READ-ONLY. 0 Dhan, 0 network. Tool: `tools/dr-iv-12y.py`.
Output: `outputs/dr-iv-12y/result.json`.

## 1. IV reconstruction (frozen)

- Contract day: active nearest monthly = expiry with largest total OI on the
  day (same rule as the 12y backtest); ATM strike = nearest to the day's
  underlying official EOD close within ±8%.
- IV = Black-Scholes implied volatility of that ATM contract's published
  CLOSE premium, S = underlying official EOD close, T = calendar days to the
  contract's expiry / 365, r = 6.5% (labeled approximation; sensitivity run
  at r = 4.5% and 8.5% to check stability of the verdict).
- Solver: bisection on IV ∈ [0.5%, 400%], 60 iterations. No-solution cases
  (premium below intrinsic, T ≤ 0, no active expiry, ATM outside ±8%) are
  counted as IV_UNAVAILABLE, never filled.
- Both CE and PE are solved; the day's IV signal = max(CE_iv, PE_iv)
  (labeled; mixing is not a model claim).

## 2. Day IV classes (frozen)

For each stock-day with an IV value: the IV PCTL = percentile of that day's
IV within the stock's own last 252 IV days.
  LOW  = pctl ≤ 25 · MED = 25 < pctl ≤ 75 · HIGH = pctl > 75
(a stock with < 60 prior IV days = IV_WARMUP, excluded and counted).

## 3. Question cells (frozen, buy-side only)

A. OI signal × IV class: the 5% OI CALL/PUT cells (from the 12y backtest
   definitions) split by LOW/MED/HIGH IV-day — underlying fwd5 hit% per
   cell + Wilson95 vs the OI-only cell.
   Verdict rule: IV-gate "works" on a side iff |Δ| ≥ 3pp between HIGH and
   LOW cells AND the interval excludes 0 overlap AND each n ≥ 200.
B. Option BUY P&L × IV class: the Study-A single-side BUY cells (enter D+1
   close, exit D+5 close, raw premium) split LOW/MED/HIGH — win% + mean +
   trimmed10. Hypothesis under test: buying on HIGH-IV days loses more
   (crush), LOW-IV days win more — measure, do not assume.
C. Base: IV class without OI signal (same IV split, no gate) — the
   reference the B cells are read against.

## 4. Integrity

- Premiums are the exchange's published CLOSE values; no intraday fill,
  no spread, no costs — same caveat as all option layers in this chat.
- 2015-01..09 warm-up: the 252-day percentile needs a year of history, so
  IV classes exist from 2016-01; 2015 cells report n and are not merged
  into verdicts (labeled PARTIAL).
- Expiry mix: the active-expiry rule is labelled, not nearest-month-only.
- T uses calendar days; Muhurat/special sessions do not change T.
- If IV_UNAVAILABLE > 20% of a cell's days, the cell is reported as
  LOW-CONFIDENCE, not dropped silently.
