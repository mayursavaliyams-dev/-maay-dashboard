# E16 — PRE-REGISTRATION (FROZEN before any run or outcome read)

Frozen 2026-11-24 ~23:15 IST by S3 (unattended runner). Order: Claude chat ORDER-20261124-1710 (S3 only).
S3 = backtest only: no bot code, no live change, no orders, no AI call, no Dhan call for this file.

## Data and trade model (= E12b, unchanged)
Store: the 6/12-month store E12b uses (data-s3/e13-store-v2, 218 stocks, 2025-11-24..2026-11-23). F&O-ban days dropped as in E12-19/20.
Entry = next 1-min open after the alert bar closes. Stop 0.5 x daily ATR14. Exit 15:15. Cost 0.06 %. Each alert = its own trade. No look-ahead.
Random control: 1,000 seeded draws (same trades per day, random stock/side), p95 of PF.
GATE (per hypothesis): PF >= 1.3 AND n >= 100 AND PF > random p95 AND >= 70 % of calendar months positive. n < 30 -> "—".

## Hypotheses (fixed now — no re-tuning after results)
- **H1 LATE window**: LATE lane (STARTING + RVOL >= 3) restricted to 11:00–15:00 vs the current 10:00–15:00. PASS if the 11:00 version passes the GATE.
- **H2 Side split**: ONE-SIDE lane reported separately for UP and DOWN. PASS per side = GATE. If DOWN fails -> record "PUT side NO EDGE" (no new PUT rule).
- **H3 Phone top-10 rank**: per day keep only 10 ONE-SIDE alerts (first-come = cap), ranked by (a) time order, (b) score desc, (c) RVOL desc, (d) score x RVOL.
  Report PF of each top-10 set vs all alerts. Winner = highest PF that also passes the GATE; ties -> (a).

## Trials
5 new rows (H1, H2-UP, H2-DOWN, H3 a..d counted as 4 -> total 7 comparisons registered: H1 1, H2 2, H3 4) go to the trials ledger when run; N for DSR = ledger total at run time.
Background 22-day in-sample numbers (PF 1.83 / 0.96 / 1.6 / UP 1.35 vs DOWN 0.95) are NOT a verdict and are not used.
Best possible verdict on a 12-month window with this gate: PASS/FAIL per H; no further loosening after the verdict.

## Order of work
Run AFTER E12b result exists (night queue E12b -> E13 -> E16 -> E15). Output: reports/backtest/E16-RESULT.md (n, win %, PF, random p95, months +, verdict per H).
