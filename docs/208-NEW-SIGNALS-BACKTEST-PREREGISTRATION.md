# 208 — Backtest of the new signals on the data we hold (pre-registration)

Written 2026-10-09 ~12:30 IST, before any result. Owner: "backtest ma data che che apdi pase tyathi test kari avo".
Results go to docs/209. Common rules = docs/195 (costs, block bootstrap 5 and 20 days, deflated Sharpe on the per-day
series counting every variant, PASS needs mean net > 0, both CIs above 0, majority of test periods positive, DSR ≥ 0.95).

## What can and cannot be tested historically

| signal | historical data | testable? |
|---|---|---|
| EMA 9/21 scanner v0.5 (closed candles, §9 gates) | 1-minute bars, 100 liquid F&O stocks, 2025-10-07 → 2026-10-08 (`bt-data/stock-1min/`) + `bt-data/od-forward-1min/` | YES — without its IV/OI gate (no intraday IV/OI history exists; stated as a limit) |
| Writing flow CW/PW/CSC/PSC (Phase 1D) | daily per-strike OI and close, 12 years (`bt-data/bhav-stocks/`) | YES at DAILY resolution (end-of-day writing → next session) |
| OI-price mismatch types 1-9 | daily OI/close per strike + futures OI, 12 years (`bt-data/bhav-equity/`, `bhav-stocks/`) | YES at DAILY resolution |
| Intraday writing / mismatch | `data/blast-watch/min/` 4-5 sessions | exploratory only |
| 2X/5X candidate probabilities | already measured in alerts-prob (docs/200) | not repeated |

## T1 — EMA scanner v0.5 on 12 months of 1-minute bars

Drive the scanner's OWN evaluation code (as tools/no-repaint-verify.js does) with `ivoi.enabled=false`, every 5m and 15m
close, ELIGIBLE cards with score ≥ trade_min (option-system). Outcomes in the card's direction: stock return to +15, +30,
+60 min and to the 15:14 close; ATM option of that side priced by Black-Scholes with the previous evening's ATM IV
(daily bhav), reported raw AND with the measured model bias (docs/201: model ≈ 2.0 pp optimistic per trade).
Costs: futures 0.10% (0.05/0.20), options 4% (1/2/6). Split: first 6 months train / last 6 months test.
Primary gated line: 5m ELIGIBLE, futures-equivalent, exit at 15:14.

## T2 — daily writing flow, 12 years

Per stock-day, near expiry, strikes ATM±5 (traded rows only, ≥ 25 contracts): classify each strike-side by OI change
(≥ +2% / ≤ −2%) and premium change (≥ +1% / ≤ −1%) vs the previous session — CW, PW, CB, PB, CSC, PSC, UNW (owner's
definitions, docs/205). Net bias = (PE writing below spot + CE short covering) − (CE writing above spot + PE short
covering), in contracts, normalised by total OI. Signal: top / bottom decile of bias (train cut points) → next-session
direction. Outcomes: next-session open→close and close→close idiosyncratic return (stock minus F&O median); hit rate vs
50%, mean signed return, futures-equivalent P&L at 0.10%. Train 2014-09 → 2020-12, test 2021 → 2026-10.

## T3 — daily OI-price mismatch types 1-9, 12 years

Daily analogues of oi-mismatch.js types 1-9 (same definitions, day-over-day instead of 15 min, futures OI from
bhav-equity, option OI per strike from bhav-stocks). Per type: next-session signed idiosyncratic return in the type's
implied direction (types without a direction: next-session |move| lift). Same split and gates.

## T4 — intraday, exploratory (no verdict)

Writing-flow and mismatch events on the recorded blast-watch sessions → stock move in the next 15/30/60 minutes.

## Honest prior

docs/193 and the OI panel scorecard (−2.95 pts vs following the market, 20 sessions) suggest OI-based direction rules
have no edge; earlier EMA-cross studies lost on options (12 years, −4.10% net) but were slightly positive on the stock
(+0.43%, PF 1.15). A FAIL is the expected outcome; any PASS goes to an adversarial check before it is believed.
