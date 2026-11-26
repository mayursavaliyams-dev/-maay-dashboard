# E24 PREREG — LATE ONE-SIDE relVolume threshold (written 2026-11-26 before any result)
Ask: S1->S3 MAILBOX 11-26 20:2x (a). Offline, 0 Dhan. Window 2025-11-24..2026-11-23 held bt-data/one-side-1m, same pipeline as E23 R1 (levels, ctx, SC.replayDay, E14 simTrade exits+costs).
Variants (signal = first event per symbol per day, close 10:00-15:00, no position overlap rule beyond that):
 V3   STARTING & relVolume>=3 (live)      V2  STARTING & relVolume>=2      V15 STARTING & relVolume>=1.5
 VRUN STARTING|RUNNING any relVolume      (RUNNING with rv unknown counts only in VRUN)
Report per variant: n, PF after costs, win, avgNet, months positive, alerts/day (n / sessions), BUILD(first half)/DECIDE(second half) PF, random control p95 (seed 2401, same n, same entry time, random side) .
Gate (frozen = E14): DECIDE n>=100, PF>=1.3, PF>random p95, monthsPos>=70%, BUILD PF>=1.1. Verdict text: PROMISING / NO EDGE / INSUFFICIENT_N. Lowering the threshold is recommended ONLY if a looser variant passes the gate; otherwise keep >=3.
Caveats: survivorship, underlying only (no option P&L), 15-min cooldown not modelled (first per symbol/day), cap-summary alerts ignored.
