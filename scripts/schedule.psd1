# schedule.psd1 - AUTO-START KIT: the ONE schedule table (docs/246-AUTO-START-KIT.md).
# Read by setup-tasks.ps1 (to register the \EF5X\ triggers), by run-session.ps1 (fixed-job priority,
# loop caps, never-skip set, per-row timeout), by status-tasks.ps1 / catchup.ps1 (planned runs) and by
# test/auto-start-kit.test.js. Change a time HERE, then re-run scripts\setup-tasks.cmd once.
#
# Per row:
#   Kind        Loop  = may be skipped (lock busy, usage limit, fixed job due)
#               Fixed = PRIORITY: waits for the lock, never skipped because of a loop
#   Days        'Daily' or a list of weekday names (Monday ... Sunday). Market days = Monday-Friday
#               (Task Scheduler does not know NSE holidays: on a weekday holiday the market-day rows run).
#   At          first start 'HH:mm'      -- or --   Times = @('HH:mm', ...) = one trigger per time
#   EveryHours  repetition interval in hours (default 1); RepeatHours = repetition length in hours
#               (0 / absent = no repetition). Runs = At, At+Every, ... up to At+RepeatHours.
#   TimeoutMin  hard cap of one run (default DefaultTimeoutMin)
#   NeverSkip   $true = runs even while Claude is usage-limited: then it writes a LOCAL summary
#               (no Claude call) with LocalJob = TOKEN | REPORT | PLAN (scripts\kit-usage.js local)
# ASCII only (Windows PowerShell 5.1).
@{
  Tasks = @(
    # ---- loops: market days (Mon-Fri) ----
    @{ Name = 'EF5X-S1-LOOP';         Session = 'S1'; Prompt = 'S1-LOOP.md'; Kind = 'Loop'; At = '08:03'; EveryHours = 1; RepeatHours = 8; Days = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'); Desc = 'S1 run loop Mon-Fri hourly :03, 08:03-16:03 (9 runs)' }
    @{ Name = 'EF5X-S2-LOOP';         Session = 'S2'; Prompt = 'S2-LOOP.md'; Kind = 'Loop'; At = '08:33'; EveryHours = 2; RepeatHours = 8; Days = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'); Desc = 'S2 run loop Mon-Fri every 2 h: 08:33 10:33 12:33 14:33 16:33 (5 runs)' }
    @{ Name = 'EF5X-S3-LOOP';         Session = 'S3'; Prompt = 'S3-LOOP.md'; Kind = 'Loop'; Times = @('02:48', '22:48'); Days = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'); TimeoutMin = 60; Desc = 'S3 backtest loop Mon-Fri at night: 02:48 and 22:48 (2 runs)' }
    # ---- loops: weekend (Sat-Sun) ----
    @{ Name = 'EF5X-S1-LOOP-WEEKEND'; Session = 'S1'; Prompt = 'S1-LOOP.md'; Kind = 'Loop'; At = '07:03'; EveryHours = 1; RepeatHours = 16; Days = @('Saturday', 'Sunday'); Desc = 'S1 run loop Sat-Sun hourly :03, 07:03-23:03 (17 runs)' }
    @{ Name = 'EF5X-S2-LOOP-WEEKEND'; Session = 'S2'; Prompt = 'S2-LOOP.md'; Kind = 'Loop'; At = '07:33'; EveryHours = 1; RepeatHours = 16; Days = @('Saturday', 'Sunday'); Desc = 'S2 run loop Sat-Sun hourly :33, 07:33-23:33 (17 runs)' }
    @{ Name = 'EF5X-S3-LOOP-WEEKEND'; Session = 'S3'; Prompt = 'S3-LOOP.md'; Kind = 'Loop'; Times = @('02:48', '06:48', '18:48', '22:48'); Days = @('Saturday', 'Sunday'); TimeoutMin = 60; Desc = 'S3 backtest loop Sat-Sun: 02:48 06:48 18:48 22:48 (4 runs, all inside the 16:00-08:00 Dhan window)' }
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
  ShortRunMin        = 15   # never-skip job on a day the usage limit was hit (limit already reset): cap
  StaleLockMin       = 75   # a lock older than this is moved to locks\stale\ (> the longest TimeoutMin, 60)
  LockWaitMin        = 20   # a fixed job waits this long for the session lock, then runs anyway
  LockPollSec        = 20   # how often a waiting fixed job re-checks the lock
  CapLookaheadMin    = 45   # a loop caps itself if a same-session fixed job is due within this many minutes
  CapMarginMin       = 2    # ... at (due - CapMarginMin)
  WrapUpMin          = 8    # the agent stops starting new work this many minutes before the hard stop
  CatchupLookbackMin = 60   # catch-up after logon: only a loop slot that was due in the last N minutes
}
