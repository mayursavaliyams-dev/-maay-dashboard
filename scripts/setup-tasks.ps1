<#
  setup-tasks.ps1 - AUTO-START KIT: register all EF5X scheduled tasks (docs/246-AUTO-START-KIT.md)
  Idempotent: every task is registered with -Force (re-running replaces it).
  Current user, "Run only when user is logged on" (LogonType Interactive), never wakes the PC.
  ASCII only.
#>
[CmdletBinding()]
param([switch]$List)   # -List: print what would be registered, register nothing

$ErrorActionPreference = 'Stop'
$repo   = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $repo 'scripts\run-session.cmd'
$catch  = Join-Path $repo 'scripts\catchup.cmd'
$folder = '\EF5X\'
$user   = '{0}\{1}' -f $env:USERDOMAIN, $env:USERNAME

function New-Settings([int]$hours = 1) {
  New-ScheduledTaskSettingsSet -WakeToRun:$false -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours $hours)
}
function Add-Repeat($trigger, [string]$at, [int]$durHours, [int]$durMin) {
  # copy an hourly repetition pattern onto a daily/weekly trigger
  $tmp = New-ScheduledTaskTrigger -Once -At $at -RepetitionInterval (New-TimeSpan -Hours 1) `
    -RepetitionDuration (New-TimeSpan -Hours $durHours -Minutes $durMin)
  $trigger.Repetition = $tmp.Repetition
  return $trigger
}
function Daily([string]$at) { New-ScheduledTaskTrigger -Daily -At $at }
function Hourly([string]$at, [int]$durHours) { Add-Repeat (Daily $at) $at $durHours 1 }
$weekdays = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday')

# name, session, prompt, trigger(s), description
$defs = @(
  @{ n = 'EF5X-S1-LOOP';   s = 'S1'; p = 'S1-LOOP.md';   t = @(Hourly '07:03' 16); d = 'S1 run loop hourly :03, 07:03-23:03' },
  @{ n = 'EF5X-S2-LOOP';   s = 'S2'; p = 'S2-LOOP.md';   t = @(Hourly '07:33' 16); d = 'S2 run loop hourly :33, 07:33-23:33' },
  @{ n = 'EF5X-S3-LOOP';   s = 'S3'; p = 'S3-LOOP.md';   t = @(Hourly '16:18' 16); d = 'S3 backtest loop hourly :18, 16:18-08:18 (night)' },
  @{ n = 'EF5X-S3-LOOP-WEEKEND'; s = 'S3'; p = 'S3-LOOP.md'; t = @(Add-Repeat (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Saturday, Sunday -At '00:18') '00:18' 23 1); d = 'S3 backtest loop hourly :18 all day Sat/Sun (lock prevents doubles)' },
  @{ n = 'EF5X-S1-NOTE';   s = 'S1'; p = 'S1-NOTE-0730.md';        t = @(Daily '07:30'); d = 'S1 morning note / pre-market plan' },
  @{ n = 'EF5X-S1-TOKEN';  s = 'S1'; p = 'S1-TOKEN-0815-CHECK.md'; t = @(New-ScheduledTaskTrigger -Weekly -DaysOfWeek $weekdays -At '08:15'); d = 'S1 read-only token check Mon-Fri' },
  @{ n = 'EF5X-S2-PART';   s = 'S2'; p = 'S2-PART-1650.md';        t = @(Daily '16:50'); d = 'S2 daily report part to MAILBOX' },
  @{ n = 'EF5X-S3-PART';   s = 'S3'; p = 'S3-PART-1650.md';        t = @(Daily '16:50'); d = 'S3 daily report part to MAILBOX' },
  @{ n = 'EF5X-S1-REPORT'; s = 'S1'; p = 'S1-REPORT-1700.md';      t = @(Daily '17:00'); d = 'S1 DAILY-REPORT.md (Gujarati, 8 sections)' },
  @{ n = 'EF5X-S1-PUSH';   s = 'S1'; p = 'S1-PUSHGATE-2100.md';    t = @(Daily '21:00'); d = 'S1 push gate (TEAM-PROTOCOL 5) - the only run allowed to push' },
  @{ n = 'EF5X-S1-PLAN';   s = 'S1'; p = 'S1-PLAN-2230.md';        t = @(Daily '22:30'); d = 'S1 nightly plan (TASKS + ROADMAP)' }
)

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$done = 0
foreach ($x in $defs) {
  $arg = '/d /s /c ""{0}" {1} {2}"' -f $runner, $x.s, $x.p
  if ($List) { Write-Host ('{0,-22} cmd.exe {1}' -f $x.n, $arg); continue }
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $arg -WorkingDirectory $repo
  Register-ScheduledTask -TaskPath $folder -TaskName $x.n -Action $action -Trigger $x.t -Principal $principal `
    -Settings (New-Settings 1) -Description ('AUTO-START KIT: ' + $x.d) -Force | Out-Null
  Write-Host ('registered {0}{1}' -f $folder, $x.n); $done++
}

# catch-up once at logon + 5 min: S1, S2, S3 loops in sequence (no burst); up to 3 x 45 min
$argC = '/d /s /c ""{0}""' -f $catch
if ($List) { Write-Host ('{0,-22} cmd.exe {1}' -f 'EF5X-CATCHUP', $argC); exit 0 }
$tl = New-ScheduledTaskTrigger -AtLogOn -User $user
$tl.Delay = 'PT5M'
$actionC = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $argC -WorkingDirectory $repo
Register-ScheduledTask -TaskPath $folder -TaskName 'EF5X-CATCHUP' -Action $actionC -Trigger $tl -Principal $principal `
  -Settings (New-Settings 3) -Description 'AUTO-START KIT: one S1, S2, S3 loop in sequence after logon (S3 only in its window)' -Force | Out-Null
Write-Host ('registered {0}EF5X-CATCHUP' -f $folder); $done++
Write-Host ('{0} tasks registered in {1}. Check: scripts\status-tasks.cmd   Stop: scripts\remove-tasks.cmd' -f $done, $folder)
