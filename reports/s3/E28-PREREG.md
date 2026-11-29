# E28 PRE-REGISTRATION — can 09:15–09:19 pick the BIG days among overnight critical news? (stock options)

Frozen 2026-11-29 before any E28 outcome is read. Owner order (chat 2026-11-29 "aagal nu kam chalu rakho"); follows the move8 negative controls (8,935 overnight critical NSE filings, only 0.8 % became ≥ 8 % days; CE+PE at 09:15 median −2.6 %).
Offline, 0 new Dhan calls: universe = the 7,005 control events with held Dhan rolling-ATM CE/PE 1-min (their `spot` array = the stock price per minute) + NSE F&O bhav closes + NSE prevClose (panel).

## Signals at 09:20 (bars 09:15..09:19 only)
gap = spot(09:15 open) / prevClose − 1. r5 = spot(09:19 close) / spot(09:15 open) − 1.
- H-A BOTH: |gap| ≥ 2 % AND |r5| ≥ 0.5 % AND same sign → side = that sign.
- H-B GAP: |gap| ≥ 2 % → side = sign(gap) (continuation).
- H-C FIRST5: |r5| ≥ 0.5 % → side = sign(r5).
3 trials. Thresholds fixed now; no change after results.

## Trade
Buy the side's rolling-ATM option (CE for UP, PE for DOWN) at the 09:20 bar open (strike fixed then); exit = NSE bhav CLOSE of that contract on T. Net = return − 1 % of premium (E14 option cost). Also reported (not gated): T+1 close, and the stock move 09:20 → last spot.

## Split and gate
BUILD = 2021-11-29 .. 2024-05-31, DECIDE = 2024-06-01 .. 2026-11-23.
PROMISING only if, in DECIDE: PF ≥ 1.3 AND n ≥ 100 AND PF > random p95 (1,000 draws, same events, random side, seed 2801) AND ≥ 70 % months positive; AND BUILD PF ≥ 1.1 (lesson from E26: both halves must agree).
Entries with option premium < ₹1 at 09:20 are dropped (counted). Same-day events of several stocks are kept (reported as distinct days too).
