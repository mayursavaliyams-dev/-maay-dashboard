# Daily OI Chain Archive — Plan + Work Record (2026-11-16)

Owner selected option "1" (daily OI archive) in the DR research chat.
Scope: **research-only** — 0 Dhan calls, 0 network, 0 bot restart,
writes only under `data/daily-oi-archive/`.

## Purpose

The OI-signal hit-rate measurements (`docs/DR-MASTER-PROBABILITY-2026-11-16.md` §2)
used only 15 OI days (oi-2026-10-09..11-16) → tiny samples (n=2–29).
This archive accumulates ONE compact digest per day so the sample grows
by ~218 stock contracts/day. When ~200+ days exist, CALL/PUT hit-rates
can be re-measured with usable statistics.

## What was built (done, verified 2026-11-16 15:1x IST)

- `tools/daily-oi-archive.js` — digests `data/ema-scanner/iv-history/oi-YYYY-MM-DD.jsonl`
  into `data/daily-oi-archive/oi-YYYY-MM-DD.json`:
  per "SYM|CE/PE" first vs last intraday OI tick, day % change, tick window.
  - **Idempotent**: existing digests are SKIPPED (never overwritten),
    actions logged to `data/daily-oi-archive/archive-log.jsonl`.
  - Verified: `--all` archived 15 days × **223 instruments** (incl. 5 indices),
    2.3M ticks/day processed; VEDL 11-16: CE +15.56% (2,068,850 → 2,390,850),
    PE −2.77%.
  - Bug fix note: first run archived 0-tick files (regex typo); those 15 files
    were renamed `.stale-0tick-*` (project convention: rename, never delete),
    then re-archived correctly.
- `scripts/run-daily-oi-archive.ps1` — runs `--all` for the day, appends to
  `data/daily-oi-archive/task-log.txt`.

## Downstream use (planned, not started)

1. `tools/dr-success-rate3.js` — currently reads raw `oi-*.jsonl`; will be
   pointed at the compact digests (100× faster) once ≥100 days exist.
2. Re-measure CALL/PUT hit-rates vs base rates (§3 of the master doc) at
   n>200; Wilson CIs narrow from [35–85] to usable width.
3. Option-P&L layer (premium history) remains the next separate item —
   blocked on the 5-year backfill (`tools/stock-paper-backfill.js`).

## SCHEDULED TASK — install prepared, owner runs one command

The classifier blocked the agent from installing a scheduled task
(system-state change); the one-liner is prepared for the owner in
`docs/DAILY-OI-ARCHIVE-INSTALL.txt` (and also:

```
schtasks /create /tn "Claude-Daily-OI-Archive" /tr "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\Admin\Downloads\Expiry-Friday-5x\scripts\run-daily-oi-archive.ps1" /sc daily /st 16:10
```

remove: `schtasks /delete /tn "Claude-Daily-OI-Archive" /f`).
Until installed, the same work runs manually / per-session:
`node tools/daily-oi-archive.js` (idempotent, one day).

## Daily research routine (2 commands, ~30 s each, after 15:15 close)

```
node tools/daily-oi-archive.js          # digest today's held OI day-file
node tools/dr-watch-v3.js               # log new V3 OI-gate rows (PENDING until EOD close lands)
node tools/dr-watch-v3.js --refill      # complete pending gates + forward outcomes
```

Note: the `dr-watch-v3` gate rows need the day's NSE official EOD close in
`data/events/events.db` (the 19:30 Claude-Event-DB-Daily job), so gates
resolve on the next-day refill; `--refill` is idempotent and safe to run
twice a day.

## Data gaps unchanged

IV series, order-book depth, ban/MWPL status — still `ડેટા મળ્યો નથી`;
this archive adds OI only.

## Files

- `tools/daily-oi-archive.js` · `scripts/run-daily-oi-archive.ps1`
- `data/daily-oi-archive/` (15 digests + archive-log.jsonl)
- `docs/DAILY-OI-ARCHIVE-2026-11-16.md` (this file)
