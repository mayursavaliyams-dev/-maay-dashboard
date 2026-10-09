# 209 — Backtest of the new signals: results

Date: 2026-10-09 · Pre-registration: docs/208 · Gates: docs/195 (net > 0, both block CIs > 0, majority of test periods,
deflated Sharpe ≥ 0.95, every variant counted). Scripts: `bt-ema-scanner-12m.js`, `bt-writing-daily.js`,
`bt-mismatch-daily.js`, `bt-writing-intraday-explore.js` (shared `bt-oi-daily-lib.js`).

## Verdicts

| test | data | primary result (test period) | verdict |
|---|---|---|---|
| T1 EMA scanner v0.5 (own code, IV/OI gate off) | 100 stocks × 248 sessions of 1-min bars | 5m ELIGIBLE, stock to 15:14 after 0.10%: **−0.10%** (n 906, hit 43%, PF 0.74), train −0.08%; option −3.15% (−5.15% after model bias) | **FAIL** |
| T2 daily writing flow (CW/PW/CSC/PSC bias) | 12 years, 486,556 stock-days | next-session open→close idiosyncratic, both tails: **−0.069%** after 0.10%, hit 49.6%, 0/6 years; all 24 variants fail | **FAIL** |
| T3 daily OI-price mismatch types 1-9 | 12 years | every directional type fails; T1 "call writing into a rally" (fade) +0.120% net, CIs above 0, 5/6 years — but z 2.31 < Bonferroni 2.77, DSR ≈ 0.05, train −0.001% | **FAIL** (T1 = near miss) |
| T4 intraday writing / mismatch | 3 recorded sessions | hit ≈ 50% at +15/+30/+60 min, moves ≤ 5 bp vs 10 bp cost | exploratory, no verdict |

## What the data does say

- **Size, not direction.** An extreme daily writing bias precedes a ×1.06-1.12 larger next-day move (CIs exclude 1,
  6/6 years); a silent OI build-up (type 5) ×1.11 (×1.19 at strength ≥ 7, z 7.1). Like docs/193, these flag WHICH
  stocks move more, not which way — and implied vol is not controlled for here, so part of it may already be priced.
- **EMA cross has no edge**, now measured with the verified (no-repaint) scanner and the owner's gates: ELIGIBLE is no
  better than BLOCKED (PF 0.76 vs 0.80); higher scores do not help. Consistent with the earlier 12-year EMA study.
- **Mismatch type 1** (fade a rally on heavy call writing) is the only directional reading that held in the test half;
  it did not exist in the train half. It stays a DESCRIPTIVE alert with its forward outcome log (docs/204), not a trade.

## Limits

T1 runs without the IV/OI gate (no intraday IV/OI history); the option leg is a Black-Scholes model with a measured
~2 pp optimism. No historical F&O ban list. Daily writing uses end-of-day bhavcopy, tradable only from the next open.

## Consequence

None of the new signals is a trading edge. They remain information: the Move Watch / Writing Board / alerts show them
with measured base rates; the forward logs (B3 opening drive, mismatch and writing outcomes) keep measuring them live.
The one measured edge in this repository remains index option SELLING (docs/182, 1,329 expiries).
