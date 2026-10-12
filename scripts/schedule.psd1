# schedule.psd1 - AUTO-START KIT: the ONE schedule table (docs/246-AUTO-START-KIT.md).
# Read by setup-tasks.ps1 (to register the \EF5X\ triggers), by run-session.ps1 (fixed-job priority,
# loop caps, never-skip set, per-row timeout), by status-tasks.ps1 / catchup.ps1 (planned runs) and by
# test/auto-start-kit.test.js. Change a time HERE, then re-run scripts\setup-tasks.cmd once.
#
# Per row:
#   Kind        Loop  = may be skipped (lock busy, fixed job due); a usage-limited loop is retried at its next slot
#               Fixed = PRIORITY: waits for the lock, never skipped because of a loop
#   Days        'Daily' or a list of weekday names (Monday ... Sunday). Market days = Monday-Friday
#               (Task Scheduler does not know NSE holidays: on a weekday holiday the market-day rows run).
#   At          first start 'HH:mm'      -- or --   Times = @('HH:mm', ...) = one trigger per time
#   EveryHours  repetition interval in hours (default 1); RepeatHours = repetition length in hours
#               (0 / absent = no repetition). Runs = At, At+Every, ... up to At+RepeatHours.
#   TimeoutMin  hard cap of one run (default DefaultTimeoutMin)
#   NeverSkip   $true = if this run hits the Claude usage limit it ALSO writes a LOCAL summary
#               (no Claude call) with LocalJob = TOKEN | REPORT | PLAN (scripts\kit-usage.js local)
# ASCII only (Windows PowerShell 5.1).
@{
  Tasks = @(
    # ---- loops: FULL schedule (owner 2026-10-13: unlimited Claude usage, do NOT reduce loops) ----
    @{ Name = 'EF5X-S1-LOOP';         Session = 'S1'; Prompt = 'S1-LOOP.md'; Kind = 'Loop'; At = '07:03'; EveryHours = 1; RepeatHours = 16; Days = 'Daily'; Desc = 'S1 run loop daily hourly :03, 07:03-23:03 (17 runs)' }
    @{ Name = 'EF5X-S2-LOOP';         Session = 'S2'; Prompt = 'S2-LOOP.md'; Kind = 'Loop'; At = '07:33'; EveryHours = 1; RepeatHours = 16; Days = 'Daily'; Desc = 'S2 run loop daily hourly :33, 07:33-23:33 (17 runs)' }
    @{ Name = 'EF5X-S3-LOOP';         Session = 'S3'; Prompt = 'S3-LOOP.md'; Kind = 'Loop'; At = '16:18'; EveryHours = 1; RepeatHours = 16; Days = 'Daily'; TimeoutMin = 55; Desc = 'S3 backtest loop nightly hourly :18, 16:18-08:18 (17 runs, the 16:00-08:00 Dhan window)' }
    @{ Name = 'EF5X-S3-LOOP-WEEKEND'; Session = 'S3'; Prompt = 'S3-LOOP.md'; Kind = 'Loop'; At = '09:18'; EveryHours = 1; RepeatHours = 6; Days = @('Saturday', 'Sunday'); TimeoutMin = 55; Desc = 'S3 backtest loop Sat-Sun daytime hourly :18, 09:18-15:18 (7 runs; with the nightly row = every hour all weekend; no Dhan calls 08:00-16:00)' }
    # ---- fixed jobs ----
    @{ Name = 'EF5X-S1-NOTE';         Session = 'S1'; Prompt = 'S1-NOTE-0730.md';        Kind = 'Fixed'; At = '07:30'; Days = 'Daily'; Desc = 'S1 morning note / pre-market plan' }
    @{ Name = 'EF5X-S1-TOKEN';        Session = 'S1'; Prompt = 'S1-TOKEN-0815-CHECK.md'; Kind = 'Fixed'; At = '08:15'; Days = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'); NeverSkip = $true; LocalJob = 'TOKEN'; Desc = 'S1 read-only token check Mon-Fri (never skipped)' }
    @{ Name = 'EF5X-S2-PART';         Session = 'S2'; Prompt = 'S2-PART-1650.md';        Kind = 'Fixed'; At = '16:50'; Days = 'Daily'; Desc = 'S2 daily report part to MAILBOX' }
    @{ Name = 'EF5X-S3-PART';         Session = 'S3'; Prompt = 'S3-PART-1650.md';        Kind = 'Fixed'; At = '16:50'; Days = 'Daily'; Desc = 'S3 daily report part to MAILBOX' }
    @{ Name = 'EF5X-S1-REPORT';       Session = 'S1'; Prompt = 'S1-REPORT-1700.md';      Kind = 'Fixed'; At = '17:00'; Days = 'Daily'; NeverSkip = $true; LocalJob = 'REPORT'; Desc = 'S1 DAILY-REPORT.md (Gujarati, 8 sections; never skipped)' }
    @{ Name = 'EF5X-S1-PUSH';         Session = 'S1'; Prompt = 'S1-PUSHGATE-2100.md';    Kind = 'Fixed'; At = '21:00'; Days = 'Daily'; Desc = 'S1 push gate (TEAM-PROTOCOL 5) - the only run allowed to push' }
    @{ Name = 'EF5X-S1-PLAN';         Session = 'S1'; Prompt = 'S1-PLAN-2230.md';        Kind = 'Fixed'; At = '22:30'; Days = 'Daily'; NeverSkip = $true; LocalJob = 'PLAN'; Desc = 'S1 nightly plan (TASKS + ROADMAP; never skipped)' }
  )
  DefaultTimeoutMin  = 45   # normal hard cap of one run (a row may set TimeoutMin)
  UsageLimitPolicy   = 'retry'   # 'retry' = a usage-limited run is retried at the NEXT scheduled slot (nothing skipped; owner 2026-10-13)
                                #  'skip'  = old plan: loops skipped until the reset time (kept for an owner switch only)
  ShortRunMin        = 15   # 'skip' policy only: never-skip job on a day the limit was hit (limit already reset): cap
  StaleLockMin       = 75   # a lock older than this is moved to locks\stale\ (> the longest TimeoutMin, 55)
  LockWaitMin        = 20   # a fixed job waits this long for the session lock, then runs anyway
  LockPollSec        = 20   # how often a waiting fixed job re-checks the lock
  CapLookaheadMin    = 45   # a loop caps itself if a same-session fixed job is due within this many minutes
  CapMarginMin       = 2    # ... at (due - CapMarginMin)
  WrapUpMin          = 8    # the agent stops starting new work this many minutes before the hard stop
  CatchupLookbackMin = 60   # catch-up after logon: only a loop slot that was due in the last N minutes
}
