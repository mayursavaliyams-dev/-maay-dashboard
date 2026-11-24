# E16 PRE-REGISTRATION (frozen 2026-11-24 17:30 IST, before any run) — S3, backtest only
Source: ORDER-20261124-1710. Hypotheses fixed now; no re-tuning after results.
Data: the 6-12 month store E12b uses (data-s3/e14/m1, window 2025-11-24..2026-11-23, bans dropped as in E12b).
Trade model (same as E12b): entry = next 1-min open after alert bar close; stop 0.5 x daily ATR14; exit 15:15; cost 0.06 %.
Each alert = own trade. No look-ahead. Underlying only, not option P&L.
Gate (E14): PF >= 1.3 after cost, n >= 100, PF > random p95 (1000 draws), >= 70 % of months positive.

H1 LATE window: LATE lane (STARTING + RVOL >= 3) 11:00-15:00 vs current 10:00-15:00. PASS if the 11:00 version meets the gate.
H2 Side split: ONE-SIDE lane reported separately for UP and DOWN; PASS per side = same gate. If DOWN fails -> record "PUT side NO EDGE" (no new PUT rule).
H3 Top-10 rank: per day keep 10 ONE-SIDE alerts (first-come) ranked by (a) time order, (b) score desc, (c) RVOL desc, (d) score x RVOL.
   Report PF of each top-10 set vs all alerts. Winner = highest PF that passes the gate; ties -> (a).
Trials: 3 hypotheses (H1, H2 x2 sides, H3 x4 ranks) counted in the ledger when run.
Output: reports/s3/E16-RESULT.md (deviation: order names reports/backtest/, not an S3-owned folder).
Runs after the E12-19/20, E12b, E13, E15 queue. Best possible verdict stays bounded by span/regime limits.
