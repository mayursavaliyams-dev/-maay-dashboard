# Backfill launcher stderr recovery — 8 November 2026

Read-only inspection around 01:40 IST found no running stock-paper backfill Node
worker. PID21728 in the lock/checkpoint was absent. The scheduled task was Ready,
with last run 7-Nov19:34 IST, result1 and next trigger 8-Nov16:00 IST.

Checkpoint: cursor1436/428370, bars4807636, data1394, empty42, failed0. Its
`DOWNLOADING` status was last written 7-Nov20:13 IST and was stale runtime evidence.
The last successful Dhan result was HTTP200/587 bars for
`INDIANB_CE_ATM-3_2026-10-15_2026-10-15`. The next Oct16 request had a call-ledger
entry but no result. These facts do not prove that the full task was completed.

## Verified defect and limit of the diagnosis

`scripts/run-stock-paper-backfill.ps1` used Windows PowerShell5 with
`$ErrorActionPreference='Stop'` and a native `2>&1 | Out-File` pipeline.
`safe-write.js` sends normal new-file notices to stderr. Windows PowerShell5
converts native stderr into `NativeCommandError`, so a warning can abort this
pipeline. A harmless no-file/no-network child fixture reproduced that behavior.

This launcher defect is the strongest explanation for the observed abrupt exit.
The exact historical exception is **not conclusively retained**: the console log
was empty and Task Scheduler Operational history was disabled. Neither was altered
during the diagnosis.

## Scoped fix

The launcher now uses `Continue` only while collecting native stdout/stderr,
converts both streams to log text, and restores the original error preference in
`finally`. Log-write errors remain terminating. The real Node exit code is checked,
logged and propagated to Task Scheduler; a nonzero worker exit is not reported as
success. Start/exit timestamps are appended to the existing console history.

No worker, manifest, cache, auth, STOP, quota, subscription or scheduling rule is
changed. The worker remains responsible for its16:00–08:00 IST window,20GiB reserve,
tools20k/global90k limits, token check, checkpoint and singleton lock.

Existing `tools/stock-paper-backfill.js::acquire()` checks the lock PID. If it is
absent, the exact old lock is renamed to `.stale-<timestamp>` before the replacement
lock is created. It refuses a second active worker. No manual lock deletion is
needed. Resume uses the saved cursor and valid per-day cache; do not run `prepare`
or recreate the manifest as part of recovery.

Validation: `node test/stock-paper-backfill-launcher.test.js` — **28 checks PASS**
on actual Windows PowerShell5, with isolated fake workers only. Cases include
stderr+exit0, stderr+exit23, quiet exit0, continued execution after stderr, append
history, unchanged arguments/cwd, and actual lock acquisition against a completed
dummy PID (archive preserved and duplicate live worker refused). No Dhan calls or
production data writes. Runtime resume and its evidence belong in PROGRESS-CODEX.md.
