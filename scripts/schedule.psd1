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
    # ---- loops: every 30 min, all day (owner 2026-11-24 "run all night": night 00:30-08:30 + NSE holidays all day).
    #      run-session.ps1 MARKET GUARD skips a loop 09:00-15:40 on an NSE trading day; fixed jobs are not guarded.
    #      Offsets keep the three sessions from starting together: S1 :00/:30, S2 :10/:40, S3 :20/:50.
    @{ Name = 'EF5X-S1-LOOP'; Session = 'S1'; Prompt = 'S1-LOOP.md'; Kind = 'Loop'; Times = @('00:00', '00:30', '01:00', '01:30', '02:00', '02:30', '03:00', '03:30', '04:00', '04:30', '05:00', '05:30', '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30', '22:00', '22:30', '23:00', '23:30'); Days = 'Daily'; TimeoutMin = 28; Desc = 'S1 loop every 30 min (:00/:30), market guard 09:00-15:40 trading days' }
    @{ Name = 'EF5X-S2-LOOP'; Session = 'S2'; Prompt = 'S2-LOOP.md'; Kind = 'Loop'; Times = @('00:10', '00:40', '01:10', '01:40', '02:10', '02:40', '03:10', '03:40', '04:10', '04:40', '05:10', '05:40', '06:10', '06:40', '07:10', '07:40', '08:10', '08:40', '09:10', '09:40', '10:10', '10:40', '11:10', '11:40', '12:10', '12:40', '13:10', '13:40', '14:10', '14:40', '15:10', '15:40', '16:10', '16:40', '17:10', '17:40', '18:10', '18:40', '19:10', '19:40', '20:10', '20:40', '21:10', '21:40', '22:10', '22:40', '23:10', '23:40'); Days = 'Daily'; TimeoutMin = 28; Desc = 'S2 loop every 30 min (:10/:40), market guard 09:00-15:40 trading days' }
    @{ Name = 'EF5X-S3-LOOP'; Session = 'S3'; Prompt = 'S3-LOOP.md'; Kind = 'Loop'; Times = @('00:20', '00:50', '01:20', '01:50', '02:20', '02:50', '03:20', '03:50', '04:20', '04:50', '05:20', '05:50', '06:20', '06:50', '07:20', '07:50', '08:20', '08:50', '09:20', '09:50', '10:20', '10:50', '11:20', '11:50', '12:20', '12:50', '13:20', '13:50', '14:20', '14:50', '15:20', '15:50', '16:20', '16:50', '17:20', '17:50', '18:20', '18:50', '19:20', '19:50', '20:20', '20:50', '21:20', '21:50', '22:20', '22:50', '23:20', '23:50'); Days = 'Daily'; TimeoutMin = 28; Desc = 'S3 loop every 30 min (:20/:50), market guard 09:00-15:40 trading days' }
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
