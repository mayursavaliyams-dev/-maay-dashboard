<#
  setup-tasks.ps1 - AUTO-START KIT: register all EF5X scheduled tasks (docs/246-AUTO-START-KIT.md)
  Times come from scripts\schedule.psd1 (the same table run-session.ps1 uses for priority, caps and
  the never-skip set). Idempotent: every task is registered with -Force (re-running replaces it), and
  an \EF5X\ task that is no longer in the table is unregistered.
  Current user, "Run only when user is logged on" (LogonType Interactive), never wakes the PC.
  Every action is: wscript.exe "<repo>\scripts\run-hidden.vbs" <Sx> <prompt> -Task <name>  (no console window).
  -List: build every trigger and print the table + the planned runs per day; registers NOTHING.
  ASCII only.
#>
[CmdletBinding()]
param([switch]$List)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'kit-lib.ps1')
Set-KitConsoleUtf8
$repo   = Split-Path -Parent $PSScriptRoot
$vbs    = Join-Path $repo 'scripts\run-hidden.vbs'
$folder = '\EF5X\'
$user   = '{0}\{1}' -f $env:USERDOMAIN, $env:USERNAME
$sched  = Import-KitSchedule $PSScriptRoot

function New-Settings([int]$minutes) {
  New-ScheduledTaskSettingsSet -WakeToRun:$false -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes $minutes)
}
function New-TriggersFromRow($t) {
  $out = @()
  foreach ($s in @(Get-KitTriggerSpecs $t)) {
    if ($t.Days -is [string] -and $t.Days -ieq 'Daily') { $tr = New-ScheduledTaskTrigger -Daily -At $s.At }
    else { $tr = New-ScheduledTaskTrigger -Weekly -DaysOfWeek @($t.Days) -At $s.At }
    if ($s.ForHours -gt 0) {
      # copy a repetition pattern onto the daily/weekly trigger; +1 min so the last slot is included
      $tmp = New-ScheduledTaskTrigger -Once -At $s.At -RepetitionInterval (New-TimeSpan -Hours $s.EveryHours) `
        -RepetitionDuration (New-TimeSpan -Hours $s.ForHours -Minutes 1)
      $tr.Repetition = $tmp.Repetition
    }
    $out += $tr
  }
  return $out
}
function Get-DaysText($days) {
  if ($days -is [string]) { return $days }
  $d = @($days | ForEach-Object { $_.Substring(0, 3) })
  if (($d -join ',') -eq 'Mon,Tue,Wed,Thu,Fri') { return 'Mon-Fri' }
  if (($d -join ',') -eq 'Sat,Sun') { return 'Sat-Sun' }
  return ($d -join ',')
}
function Get-WhenText($t) {
  $specs = @(Get-KitTriggerSpecs $t)
  $parts = foreach ($s in $specs) {
    if ($s.ForHours -gt 0) { '{0} every {1} h for {2} h' -f $s.At, $s.EveryHours, $s.ForHours } else { $s.At }
  }
  return ($parts -join ' + ')
}

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$done = 0
foreach ($x in $sched.Tasks) {
  $arg = '"{0}" {1} {2} -Task {3}' -f $vbs, $x.Session, $x.Prompt, $x.Name
  $triggers = New-TriggersFromRow $x   # built in -List too, so a bad time fails here
  $timeout = $(if ($x.TimeoutMin) { [int]$x.TimeoutMin } else { [int]$sched.DefaultTimeoutMin })
  # task limit = run cap + the fixed-job lock wait + 10 min slack
  $limitMin = $timeout + [int]$sched.LockWaitMin + 10
  if ($List) {
    $flags = @()
    if ($x.NeverSkip) { $flags += ('never-skip/' + $x.LocalJob) }
    Write-Host ('{0,-22} {1,-5} {2,-8} {3,-34} cap {4,2}m {5}' -f $x.Name, $x.Kind, (Get-DaysText $x.Days), (Get-WhenText $x), $timeout, ($flags -join ' '))
    continue
  }
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $arg -WorkingDirectory $repo
  Register-ScheduledTask -TaskPath $folder -TaskName $x.Name -Action $action -Trigger $triggers -Principal $principal `
    -Settings (New-Settings $limitMin) -Description ('AUTO-START KIT: ' + $x.Desc) -Force | Out-Null
  Write-Host ('registered {0}{1}' -f $folder, $x.Name); $done++
}

# catch-up once at logon + 5 min (catchup.ps1 runs only a loop slot that was due in the last 60 min)
$argC = '"{0}" CATCHUP' -f $vbs
if ($List) {
  Write-Host ('{0,-22} {1,-5} {2,-8} {3,-34}' -f 'EF5X-CATCHUP', 'Logon', 'any', 'at logon + 5 min (missed loop slot only)')
  Write-Host ''
  Write-Host 'Planned runs per day (from schedule.psd1):'
  $base = (Get-Date).Date
  $mkt = $base; while ($mkt.DayOfWeek -eq 'Saturday' -or $mkt.DayOfWeek -eq 'Sunday') { $mkt = $mkt.AddDays(1) }
  $sat = $base; while ($sat.DayOfWeek -ne 'Saturday') { $sat = $sat.AddDays(1) }
  foreach ($day in @($mkt, $sat)) {
    Write-Host ('  {0} ({1}):' -f $day.ToString('yyyy-MM-dd'), $day.DayOfWeek)
    foreach ($s in 'S1', 'S2', 'S3') {
      $loops = @(); $fixed = @()
      foreach ($x in @($sched.Tasks | Where-Object { $_.Session -eq $s })) {
        foreach ($t in @(Get-KitRuns $x $day $day.AddDays(1))) {
          if ($x.Kind -eq 'Loop') { $loops += $t } else { $fixed += ('{0} {1}' -f $t.ToString('HH:mm'), ($x.Prompt -replace '\.md$', '')) }
        }
      }
      $loops = @($loops | Sort-Object)
      Write-Host ('    {0} loop {1,2}: {2}' -f $s, $loops.Count, (($loops | ForEach-Object { $_.ToString('HH:mm') }) -join ' '))
      Write-Host ('    {0} fixed {1}: {2}' -f $s, $fixed.Count, (($fixed | Sort-Object) -join ', '))
    }
  }
  Write-Host ''
  Write-Host ('{0} rows + EF5X-CATCHUP = {1} tasks. -List registered nothing.' -f @($sched.Tasks).Count, (@($sched.Tasks).Count + 1))
  exit 0
}
$tl = New-ScheduledTaskTrigger -AtLogOn -User $user
$tl.Delay = 'PT5M'
$actionC = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $argC -WorkingDirectory $repo
Register-ScheduledTask -TaskPath $folder -TaskName 'EF5X-CATCHUP' -Action $actionC -Trigger $tl -Principal $principal `
  -Settings (New-Settings 200) -Description 'AUTO-START KIT: after logon, one loop per session whose slot was due in the last 60 min (in sequence)' -Force | Out-Null
Write-Host ('registered {0}EF5X-CATCHUP' -f $folder); $done++

# idempotent clean-up: an \EF5X\ task that is no longer in schedule.psd1 is removed
$keep = @($sched.Tasks | ForEach-Object { $_.Name }) + @('EF5X-CATCHUP')
foreach ($t in @(Get-ScheduledTask -TaskPath $folder -ErrorAction SilentlyContinue)) {
  if ($keep -notcontains $t.TaskName) {
    Unregister-ScheduledTask -TaskPath $t.TaskPath -TaskName $t.TaskName -Confirm:$false
    Write-Host ('removed {0}{1} (not in schedule.psd1)' -f $folder, $t.TaskName)
  }
}
Write-Host ('{0} tasks registered in {1}. Check: scripts\status-tasks.cmd   Stop: scripts\remove-tasks.cmd' -f $done, $folder)
