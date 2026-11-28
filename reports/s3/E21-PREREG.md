# E21 PRE-REGISTRATION (frozen 2026-11-25 11:4x IST, before any run) — S3, backtest only
Source: ORDER-20261125-1140 (S3), "Narrow Initial Balance filter" (Market Profile). Underlying only. RUN only outside 09:00-15:40. No re-tuning.
Base set: E12-14 LATE baseline = ONE-SIDE STARTING alerts with RVOL>=3, 10:15-15:00 (alerts at/after 10:15 only, so IB is complete), same alert definitions/bans as E12b, entry next 1-min open, stop 0.5 x daily ATR14, exit 15:15, cost 0.06 %.
IB = high-low of 09:15-10:15 (60 bars). Narrow day: IB / ATR14 <= 0.5.
Filter: keep alert only if narrow AND price at alert breaks IB in the alert direction (close > IB high for UP, < IB low for DOWN).
Cells: FILTERED (gated) vs UNFILTERED baseline (reference; filtered must also beat baseline PF).
Split: BUILD 2025-11-24..2026-05-22, DECIDE 2026-05-25..2026-11-23.
Gate (DECIDE only, FILTERED): PF>=1.3 after costs, n>=100 (likely fails on n; report n honestly, STATUS INSUFFICIENT_N if <100), PF > random p95 (1000 draws from the unfiltered set same size, seed 1421), >=70 % months positive; AND BUILD PF>=1.1. Trials ledger +1.
Output reports/s3/E21-RESULT.md (Gujarati table) + E21-result.json.
