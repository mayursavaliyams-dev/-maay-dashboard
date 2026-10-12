<#
  setup-tasks.ps1 - AUTO-START KIT: register all EF5X scheduled tasks (docs/246-AUTO-START-KIT.md)
  Times come from scripts\schedule.psd1 (the same table run-session.ps1 uses for priority and caps).
  Idempotent: every task is registered with -Force (re-running replaces it).
  Current user, "Run only when user is logged on" (LogonType Interactive), never wakes the PC.
  Every action is: wscript.exe "<repo>\scripts\run-hidden.vbs" <Sx> <prompt>  (no console window).
  ASCII only.
#>
[CmdletBinding()]
param([switch]$List)   # -List: print what would be registered, register nothing

$ErrorActionPreference = 'Stop'
$repo   = Split-Path -Parent $PSScriptRoot
$vbs    = Join-Path $repo 'scripts\run-hidden.vbs'
$folder = '\EF5X\'
$user   = '{0}\{1}' -f $env:USERDOMAIN, $env:USERNAME
$sched  = Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'schedule.psd1')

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
function New-TriggerFromRow($t) {
  if ($t.Days -is [string] -and $t.Days -ieq 'Daily') { $tr = New-ScheduledTaskTrigger -Daily -At $t.At }
  else { $tr = New-ScheduledTaskTrigger -Weekly -DaysOfWeek @($t.Days) -At $t.At }
  if ($t.Kind -eq 'Loop') { $tr = Add-Repeat $tr $t.At ([int]$t.RepeatHours) 1 }
  return $tr
}

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$done = 0
foreach ($x in $sched.Tasks) {
  $arg = '"{0}" {1} {2}' -f $vbs, $x.Session, $x.Prompt
  $days = $(if ($x.Days -is [string]) { $x.Days } else { (@($x.Days) | ForEach-Object { $_.Substring(0, 3) }) -join ',' })
  if ($List) { Write-Host ('{0,-22} {1,-5} {2} {3,-11} wscript.exe {4}' -f $x.Name, $x.Kind, $x.At, $days, $arg); continue }
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $arg -WorkingDirectory $repo
  Register-ScheduledTask -TaskPath $folder -TaskName $x.Name -Action $action -Trigger (New-TriggerFromRow $x) -Principal $principal `
    -Settings (New-Settings 1) -Description ('AUTO-START KIT: ' + $x.Desc) -Force | Out-Null
  Write-Host ('registered {0}{1}' -f $folder, $x.Name); $done++
}

# catch-up once at logon + 5 min: S1, S2, S3 loops in sequence (no burst); up to 3 x 45 min
$argC = '"{0}" CATCHUP' -f $vbs
if ($List) { Write-Host ('{0,-22} wscript.exe {1}' -f 'EF5X-CATCHUP', $argC); exit 0 }
$tl = New-ScheduledTaskTrigger -AtLogOn -User $user
$tl.Delay = 'PT5M'
$actionC = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $argC -WorkingDirectory $repo
Register-ScheduledTask -TaskPath $folder -TaskName 'EF5X-CATCHUP' -Action $actionC -Trigger $tl -Principal $principal `
  -Settings (New-Settings 3) -Description 'AUTO-START KIT: one S1, S2, S3 loop in sequence after logon (S3 only in its window)' -Force | Out-Null
Write-Host ('registered {0}EF5X-CATCHUP' -f $folder); $done++
Write-Host ('{0} tasks registered in {1}. Check: scripts\status-tasks.cmd   Stop: scripts\remove-tasks.cmd' -f $done, $folder)
