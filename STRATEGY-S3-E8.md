# STRATEGY-S3-E8 v2 — "One-Side Day" detection on 12-year index 1-min

**Status: FROZEN v2 (2026-10-24 14:3x IST), written BEFORE any outcome.** Owner order 2026-10-24:
"fully one-side 12-year market — which detection parameter to add; test it, then add the winner
to the bot." Paper research only, 0 Dhan calls, 0 network. The SHA-1 of this file goes into every
result. A change after results = v3 + a new run.

**v2 erratum (the v1 run of today is VOID):** v1 (spec sha c9849306…) had an IST-epoch bug —
`data-s3/min1` timestamps are TRUE epoch-seconds-UTC (09:15 IST = 03:45 UTC; measured
2017-04-03 first t = 1491191100 = 03:45Z). v1's session-day split used the wrong calendar
boundary, so most sessions measured empty and the prevalence came out 0%. v2 fixes the
helpers (`istHM`/`istDay` = +5:30 offset on true epoch seconds) and re-runs. The v1 report
files are wiped and its numbers must not be cited.

## 1. One-side day (measurement) — per index × session, on 1-min data

- Return r = close(≤15:29) ÷ open(09:15 bar open) − 1.
- Tape dominance D = # up-bars ÷ # volume>0 bars when volume exists (index 1-min has volume
  only from 2025-09, Dhan), else # up-bars ÷ # all bars (flagged `domBasis`).
- ONE_SIDE_UP = r ≥ +ONE_PCT and D ≥ DMIN; ONE_SIDE_DOWN = r ≤ −ONE_PCT and D ≤ 1−DMIN.
- Base (frozen): ONE_PCT = 0.015, DMIN = 0.65. Sensitivity grid shown, 0 trials:
  ONE_PCT ∈ {0.01, 0.015, 0.02, 0.03} × DMIN ∈ {0.60, 0.65, 0.70, 0.75, 0.80}.
- Session needs ≥ 200 in-window bars else unmeasured (counted).

## 2. Detectors ("which parameter to add") — intraday, closed bars only

| ID | Detector | Frozen params |
|---|---|---|
| K1 | VWAP deviation | close ≥ VWAP×1.008 AND 0 bars below VWAP in last 30 min (UP; DOWN mirror 0.992); needs volume → unmeasured pre-2025-09 (counted, not 0) |
| K2 | Open-drive | decided 09:45: 09:15→09:45 move ≥ +0.6% AND 09:45 close ≥ 09:45 VWAP (DOWN mirror −0.6%) |
| K3 | EMA stack (5-min) | close > EMA9 > 21 > 50 AND close − EMA50 ≥ 0.15×ATR14 (DOWN mirror) |
| K4 | Consecutive-tape | ≥ 4 consecutive same-color 5-min bars AND session r-to-date ≥ 0.8% (DOWN mirror −0.8%) |
| K5 | Half-session | decided 11:30: morning return ≥ +0.6% AND morning D ≥ 0.60 (DOWN mirror) |

First fire per detector per session; entry window 09:45–14:30; entry = open of the fire bar.
Outcomes: +1.5% target vs −0.75% adverse stop, square 15:15, 1 index point/side slippage.
Random control: 1,000 sims per side — random session, random in-window entry bar, same costs.
Expiry-day entries excluded when `data-s3/e5opt-plan.json` resolves (else UNMEASURED, said in
the report). Mock Saturdays dropped when S3_DROP_MOCK=1. OOS: train 2017–2023, test 2024–2026
(nothing fitted — all thresholds frozen here, so no walk-forward).

## 3. Decision (frozen)

- Decision rows: 5 detectors × 2 sides on the index GROUP (NIFTY, BANKNIFTY, FINNIFTY,
  MIDCPNIFTY) = 10 rows → 1 trial entry of `rows: 10` in the global ledger. SENSEX is shown,
  never gated.
- PROMISING (per row) = PF after costs ≥ 1.3 AND n ≥ 100 AND ≥ 70 % of test years positive.
  n < 30 → "—". Else NO EDGE. No re-tuning after the outcome.
- STUDY verdict = any group row PROMISING.

## 4. Bot hand-off (only if PROMISING)

S3 writes the winner's frozen params + report path. **S1** (owner's "panchi bot ma add") wires
it as a read-only INFO ONLY observation under the existing movement/alerts observer
(docs/STOCK-PAPER-MOVEMENT.md pattern): fires on closed bars, labels every line "no order",
shows the frozen backtest line (PF, n, window). S3 never edits server code; S1's restart is the
owner's approval point.

## 5. Honesty rules

No repainting (state at decision time uses only closed bars ≤ the decision bar). D on the
volume-0 era = all-bars basis, flagged per row. n < 30 → "—", never 0. Every measurement names
its window (years × indices). 0 Dhan calls, 0 network.
