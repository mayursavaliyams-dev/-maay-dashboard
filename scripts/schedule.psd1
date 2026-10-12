# schedule.psd1 - AUTO-START KIT: the ONE schedule table (docs/246-AUTO-START-KIT.md).
# Read by setup-tasks.ps1 (to register the \EF5X\ triggers) and by run-session.ps1 (fixed-job
# priority + loop caps). Change a time HERE, then re-run scripts\setup-tasks.cmd once.
# Kind  : Loop  = hourly repetition starting at At for RepeatHours hours (lock-skip if busy)
#         Fixed = one run at At; has PRIORITY (waits for the lock, never skips)
# Days  : 'Daily' or a list of weekday names (Monday ... Sunday)
# ASCII only (Windows PowerShell 5.1).
@{
  Tasks = @(
    @{ Name = 'EF5X-S1-LOOP';         Session = 'S1'; Prompt = 'S1-LOOP.md';             Kind = 'Loop';  At = '07:03'; RepeatHours = 16; Days = 'Daily'; Desc = 'S1 run loop hourly :03, 07:03-23:03' }
    @{ Name = 'EF5X-S2-LOOP';         Session = 'S2'; Prompt = 'S2-LOOP.md';             Kind = 'Loop';  At = '07:33'; RepeatHours = 16; Days = 'Daily'; Desc = 'S2 run loop hourly :33, 07:33-23:33' }
    @{ Name = 'EF5X-S3-LOOP';         Session = 'S3'; Prompt = 'S3-LOOP.md';             Kind = 'Loop';  At = '16:18'; RepeatHours = 16; Days = 'Daily'; Desc = 'S3 backtest loop hourly :18, 16:18-08:18 (night)' }
    @{ Name = 'EF5X-S3-LOOP-WEEKEND'; Session = 'S3'; Prompt = 'S3-LOOP.md';             Kind = 'Loop';  At = '00:18'; RepeatHours = 23; Days = @('Saturday', 'Sunday'); Desc = 'S3 backtest loop hourly :18 all day Sat/Sun (lock prevents doubles)' }
    @{ Name = 'EF5X-S1-NOTE';         Session = 'S1'; Prompt = 'S1-NOTE-0730.md';        Kind = 'Fixed'; At = '07:30'; Days = 'Daily'; Desc = 'S1 morning note / pre-market plan' }
    @{ Name = 'EF5X-S1-TOKEN';        Session = 'S1'; Prompt = 'S1-TOKEN-0815-CHECK.md'; Kind = 'Fixed'; At = '08:15'; Days = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'); Desc = 'S1 read-only token check Mon-Fri' }
    @{ Name = 'EF5X-S2-PART';         Session = 'S2'; Prompt = 'S2-PART-1650.md';        Kind = 'Fixed'; At = '16:50'; Days = 'Daily'; Desc = 'S2 daily report part to MAILBOX' }
    @{ Name = 'EF5X-S3-PART';         Session = 'S3'; Prompt = 'S3-PART-1650.md';        Kind = 'Fixed'; At = '16:50'; Days = 'Daily'; Desc = 'S3 daily report part to MAILBOX' }
    @{ Name = 'EF5X-S1-REPORT';       Session = 'S1'; Prompt = 'S1-REPORT-1700.md';      Kind = 'Fixed'; At = '17:00'; Days = 'Daily'; Desc = 'S1 DAILY-REPORT.md (Gujarati, 8 sections)' }
    @{ Name = 'EF5X-S1-PUSH';         Session = 'S1'; Prompt = 'S1-PUSHGATE-2100.md';    Kind = 'Fixed'; At = '21:00'; Days = 'Daily'; Desc = 'S1 push gate (TEAM-PROTOCOL 5) - the only run allowed to push' }
    @{ Name = 'EF5X-S1-PLAN';         Session = 'S1'; Prompt = 'S1-PLAN-2230.md';        Kind = 'Fixed'; At = '22:30'; Days = 'Daily'; Desc = 'S1 nightly plan (TASKS + ROADMAP)' }
  )
  DefaultTimeoutMin = 45   # normal hard cap of one run
  StaleLockMin      = 60   # a lock older than this is moved to locks\stale\
  LockWaitMin       = 20   # a fixed job waits this long for the session lock, then runs anyway
  LockPollSec       = 20   # how often a waiting fixed job re-checks the lock
  CapLookaheadMin   = 45   # a loop caps itself if a same-session fixed job is due within this many minutes
  CapMarginMin      = 2    # ... at (due - CapMarginMin)
  WrapUpMin         = 8    # the agent stops starting new work this many minutes before the hard stop
}
