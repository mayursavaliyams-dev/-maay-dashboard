# E26 PRE-REGISTRATION — index direction at 09:20 from the first 5 minutes (index + option flow)

Frozen 2026-11-29 before any E26 data is fetched or any outcome is read. Owner order (chat 2026-11-29): "don't wait for 9:15/9:20, work now on held + fetched data"; owner earlier asked for index + CALL + PUT mapping. S3 = backtest only, INFO_ONLY, no live change.

## Why this and not a repeat
Already NO EDGE and NOT re-tested here: E18 ORB (09:15–09:19 range break, stocks), E20 NIFTY 09:15–09:45 sign → stocks, E13 ORB-15/EMA/STARTING. New in E26: the **option flow** of the index's own ATM CALL vs PUT in 09:15–09:19, and the trade is on the index (underlying + its ATM option).

## Universe, window, data
NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX. Sessions 2025-11-24 .. 2026-11-27 (NSE F&O bhav days).
BUILD = 2025-11-24 .. 2026-05-22 (sanity only). DECIDE = 2026-05-25 .. 2026-11-27 (verdict uses DECIDE only).
Data: Dhan 1-min index (IDX_I, ids 13/25/27/442/51) + Dhan rolling ATM CE/PE 1-min (expiryCode 1; NIFTY/SENSEX WEEK, others MONTH; SENSEX BSE_FNO) via the S3 door; exits from NSE/BSE F&O bhav close of the fixed contract.

## Signals (computed from bars 09:15..09:19 only; decision at 09:20)
- r5 = index close 09:19 / open 09:15 − 1. ce5 / pe5 = ATM CE / PE close 09:19 / open 09:15 − 1 (each its own rolling-ATM series).
- H1 PRICE: UP if r5 ≥ +0.10 %, DOWN if r5 ≤ −0.10 %, else no trade.
- H2 FLOW: UP if (ce5 − pe5) ≥ +10 percentage points, DOWN if ≤ −10, else no trade.
- H3 BOTH: H1 and H2 give the same side.
Three hypotheses = 3 trials (ledger). No threshold changes after results.

## Trade (per index-day, one per hypothesis)
Underlying: enter 09:20 bar open, exit 15:15 bar open, signed by side, cost 0.02 % per round trip. PF = gross wins / gross losses of net %.
Option (reported, not gated): buy the side's rolling-ATM option at the 09:20 bar open (strike fixed then), exit = bhav close of that contract.

## Gate (DECIDE window, underlying net)
PF ≥ 1.3 AND n ≥ 100 (all 5 indices pooled) AND PF > random p95 (1,000 draws: same days/entries, random side, seed 2601) AND ≥ 70 % of calendar months positive. Pass = PROMISING (never EDGE on one year). Per-index results are descriptive only.

## Known limits
One year; indices are correlated on the same day (pooled n overstates independence — reported per index too); weekly vs monthly expiry differs; bhav close ≠ 15:15 exit for options.
