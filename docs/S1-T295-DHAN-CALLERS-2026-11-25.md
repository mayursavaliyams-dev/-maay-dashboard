# T295 — Dhan bot share 25-11 (50,713 / 50,000): top callers (read-only, no config/budget change)

Source: GET /api/data-panel (now.lanes.*.byCaller, in-memory since the LAST boot ~19:3x, loopback, 0 Dhan calls) +
data/api-calls/2026-11-25.json (day total, all boots). Per-caller history of earlier boots (09:15-19:3x) is NOT
persisted -> the split below covers only the last boot; the per-lane day totals are real (data 39,736 / quote 18,608 / chain 6,568).

## Top callers since last boot
| lane | caller | calls | note |
|---|---|---|---|
| data | index.intradayCached <- warmLegs <- warmup | 452 | ema-scanner warm-up (restart cost) |
| data | server._psFetchCandles <- _smcAnalyze <- gatherMasterSignal | 248 | repeated all day (last 17:05) |
| data | index.intradayCached <- warmOne <- warmup | 221 | warm-up |
| data | levels:112 / levels:125 <- mount.ensureLevels | 216 + 207 | early915 levels, 2 call sites |
| quote | range-scan.mount call/tick | 91 | last 15:30 |
| quote | index.Q <- refreshBoard | 36 | |
| chain | unknown (untagged) | 48 | no caller label -> fix label first |

## Proposal (not applied; code after review, restart only closed-market <=1/h)
1. Warm-up (673 data calls per boot): every restart/reboot re-pays this. Persist 1m cache / skip legs already cached -> saves ~600/boot (25-11 had >=3 boots).
2. gatherMasterSignal _psFetchCandles: add a per-symbol TTL cache (candles change once a minute) -> main steady data-lane caller.
3. early915 ensureLevels: both call sites 216/207 -> skip when data/early915 levels file for the day exists (evening build already did it).
4. Label the 48 untagged chain calls (callerOf gives "unknown") before cutting.
5. Day-total caller history is lost on restart: write byCaller snapshot into data-panel jsonl (small S1 change) so T295 can be exact next time.
Target < 35,000 needs ~15,700 fewer; items 1-3 are the realistic lever, exact saving unmeasured. No budget raised.
