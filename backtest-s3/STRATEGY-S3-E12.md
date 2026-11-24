# STRATEGY-S3-E12 — 6-month one-side + news (PRE-REGISTRATION STUB, not yet frozen)

Status: STUB written 2026-11-24 01:0x IST by S3 (unattended run). Full rules are NOT frozen yet;
the main rules are to be written before any run. Only the S1 request below is registered now.

## Added trial (S1 MAILBOX 2026-11-24 00:3x, owner decision C of 24-11)
- Trial **E12-TOP10**: "TOP-10 per lane window vs ALL signals". Same entries and exits for both arms.
  - Arm ALL: every ONE-SIDE / LATE ONE-SIDE signal is traded.
  - Arm TOP10: per lane window (ONE-SIDE 09:30–10:00, LATE ONE-SIDE 10:00–15:00) only the 10 best
    signals ranked by score, then RVOL (ties: earlier signal), as the live phone cap does.
  - Same metrics, same gate (PF >= 1.3, n >= 100, beats random p95, >= 70% months +).
  - Data: data/oneside-store (bars1m 218 + NIFTY, 22 sessions to 2026-11-23); data/continuous/<day>-alerts.jsonl
    flags sent/capped once recording runs from 2026-11-25. opt1m exists from the tick archive (partial).
- Must be added to reports/s3/TRIALS.md (+1 trial) before the first run.
