# EMA 9/21 + EMA50/200 backtest (Claude, 18 Nov 2026) — underlying only, NOT options
Data: Yahoo 5-min, 218 F&O stocks (217 used; ICICILIFE short history), 2026-08-21 → 2026-11-18, first 5 days warm-up.
Rules: signal = 5-min close cross, 09:30–14:45; entry next bar open; SL k×ATR14(5m), target 2R, exit on
opposite cross or 15:15; cost 0.06% round trip. Random baseline = random time + random side, same exits.
Tool: tools/research/ema_bt.py <rawdir> <cost> <slMult>

| Variant | n | win % | PF (SL 1 ATR) | PF (SL 3 ATR) | 1st half / 2nd half (3 ATR) | random p95 (3 ATR) |
|---|---|---|---|---|---|---|
| V0 9/21 | 28,595 | 30–33 | 0.66 | 0.77 | 0.73 / 0.80 | 0.71 |
| V1 + close vs EMA50 | 21,476 | 31–33 | 0.66 | 0.78 | 0.75 / 0.82 | 0.71 |
| V2 + close vs EMA200 | 14,302 | 30–32 | 0.65 | 0.78 | 0.73 / 0.83 | 0.71 |
| V3 9>21>50>200 | 7,490 | 30–32 | 0.64 | 0.80 | 0.76 / 0.83 | 0.73 |
| V4 + EMA50 slope | 10,529 | 30–33 | 0.65 | 0.80 | 0.75 / 0.85 | 0.71 |
| V5 V1 + RVOL ≥ 2 | 3,159 | 32–34 | 0.65 | 0.81 | 0.73 / 0.88 | 0.77 |
| V6 V1 + RVOL ≥ 2 + before 11:30 | 999 | 33–35 | 0.75 | 0.95 | 0.75 / 1.12 | 0.83 |
Without cost every variant ≈ PF 1.00–1.08 = same as random.

Findings: (1) the cross alone has no edge; (2) EMA50/200 only cut the trade count, PF barely moves;
(3) volume (RVOL ≥ 2) + early time is the only direction that helps (V6), still below gate 1.3 → hypothesis only;
(4) on 5-min, cost with a 1-ATR stop eats ~0.28 R per trade.

## Part 2 — volume + volatility filters on the 9/21 cross (SL 3 ATR, cost 0.06%, n base 23,699)
| Filter | n | PF | 1st / 2nd half | random p95 | Note |
|---|---|---|---|---|---|
| base | 23,699 | 0.79 | 0.76 / 0.80 | 0.79 | = random |
| RVOL ≥ 2 | 3,634 | 0.80 | 0.71 / 0.86 | 0.83 | no help alone |
| ATR expansion ≥ 1.6 (same time-of-day) | 855 | 1.03 | 1.28 / 0.92 | 0.94 | unstable |
| Bollinger squeeze | 8,950 | 0.73 | 0.68 / 0.77 | 0.79 | worse |
| NIFTY agrees (vs NIFTY day open) | 12,442 | 0.91 | 0.88 / 0.92 | 0.79 | most stable single filter |
| before 11:30 | 7,828 | 0.87 | 0.75 / 0.95 | 0.79 | |
| RVOL2 + VWAP + NIFTY + <11:30 | 561 | 0.99 | 0.70 / 1.19 | 0.96 | |
| RVOL2 + ATRx1.3 + <11:30 | 334 | 0.99 | 0.95 / 1.01 | 1.01 | |
Nothing reaches the 1.3 gate; 21 filters were tried on the same 60 days, so the best numbers are partly luck.
Conclusion: filters on top of a 5-min EMA cross do not create an edge. Keep NIFTY-agree + ATR expansion as
E11 candidates only; test on 14 years with option prices.

## Part 3 — ONE-SIDE kit scanner vs EMA 9/21 (real Yahoo 1-min, 218 stocks, 19 days 2026-10-22 → 11-18)
Kit code unchanged (tools/research/oneside_bt.js). Loader fix: Yahoo 1-min bars with null/0 volume set to 1 (else VWAP null).
Prior-session context from 5-min bars expanded to 1-min. Entry next 1-min open. u = 0.5 × daily ATR14.
"1:1" = +u target / −u stop; "trend" = −u stop, hold to 15:15. Cost 0.06%.
| Signal | n | per day | 1:1 win % | 1:1 PF | trend PF | trend 1st/2nd half | random p95 (trend) |
|---|---|---|---|---|---|---|---|
| EMA 9/21 5m | 9,694 | 510 | 46.6 | 0.86 | 0.89 | 0.79 / 1.03 | 0.89 |
| EMA + NIFTY | 4,700 | 247 | 48.1 | 0.93 | 1.01 | 0.82 / 1.26 | 0.91 |
| ONE-SIDE STARTING | 4,164 | 219 | 49.7 | 1.03 | 1.09 | 1.06 / 1.13 | 0.92 |
| STARTING + NIFTY | 2,815 | 148 | 50.3 | 1.05 | 1.09 | 1.04 / 1.14 | 0.94 |
| STARTING score ≥ 7 | 2,843 | 150 | 50.7 | 1.07 | 1.13 | 1.08 / 1.18 | 0.94 |
| **STARTING + RVOL ≥ 1.5** | 1,312 | 69 | 51.4 | 1.12 | **1.26** | **1.24 / 1.28** | 0.99 |
| ONE-SIDE RUNNING | 2,093 | 110 | 49.0 | 1.05 | 1.10 | 0.98 / 1.26 | 0.96 |
| RANDOM | 12,357 | 650 | 46.5 | 0.84 | 0.87 | 0.86 / 0.88 | — |
Timing: same stock/day/side pairs 2,475 — STARTING comes a median 10 min AFTER the EMA cross (first only 40%).
Conclusion: One-Side is NOT earlier, but it is more accurate and stable than EMA; STARTING + RVOL ≥ 1.5 is the
best candidate (still below the 1.3 gate; 19 days; underlying only; 8 groups tried).
