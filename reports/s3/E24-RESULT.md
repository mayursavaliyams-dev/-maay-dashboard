# E24 RESULT — LATE ONE-SIDE relVolume threshold (2026-11-27 07:2x IST)
PREREG: reports/s3/E24-PREREG.md (written 11-26 before any result). Ask: S1->S3 MAILBOX 11-26 20:2x (a).
Window 2025-11-24..2026-11-23, 247 held sessions (bt-data/one-side-1m), split BUILD < 2026-05-26 <= DECIDE.
Data: data-s3/e24-ckpt.json (backtest-s3/e24-collect.js), aggregate backtest-s3/e24-aggregate.js -> reports/s3/E24-AGGREGATE.json.
Offline, 0 Dhan. Underlying only, E14 simTrade exits + costs (net % after costs).

| variant | n | PF net | win % | avgNet % | months+ | alerts/day | BUILD n / PF | DECIDE n / PF | verdict |
|---|---|---|---|---|---|---|---|---|---|
| V3 STARTING rv>=3 (live) | 1345 | 1.05 | 48.7 | +0.026 | 46 % | 5.45 | 700 / 1.11 | 645 / 1.00 | NO EDGE |
| V2 STARTING rv>=2 | 3391 | 0.97 | 47.4 | -0.016 | 23 % | 13.73 | 1771 / 0.97 | 1620 / 0.97 | NO EDGE |
| V15 STARTING rv>=1.5 | 6088 | 0.98 | 47.0 | -0.010 | 46 % | 24.65 | 3164 / 0.95 | 2924 / 1.01 | NO EDGE |
| VRUN STARTING or RUNNING | 33742 | 0.94 | 46.7 | -0.022 | 31 % | 136.61 | 17057 / 0.92 | 16685 / 0.98 | NO EDGE |

(months+ above is over the whole window; the gate uses DECIDE months — all fail it too.)

Gate (frozen = E14): DECIDE n>=100, PF>=1.3, PF>random p95, monthsPos>=70%, BUILD PF>=1.1.
Every variant already FAILS DECIDE PF>=1.3 and DECIDE months>=70% (V2/V15/VRUN also BUILD PF<1.1).
Random control (seed 2401) was NOT computed: it can only add a further fail, so it cannot change any verdict.
DEVIATION: random p95 column missing (recorded, not needed for a NO EDGE verdict).

DECISION per PREREG: no looser variant passes -> KEEP relVolume >= 3 for LATE ONE-SIDE. No live change suggested.
Note: V3 itself is also NO EDGE (DECIDE PF 1.00) — the LATE lane is an information alert, not a proven trade signal.
Caveats: survivorship (current F&O list), underlying only (no option P&L), 15-min cooldown not modelled (first event per symbol/day).
