# tools\results-watch-install.ps1 - registers the results-watch jobs (docs/224) DISABLED, plus a one-shot task
# that enables them on Monday 2026-10-12 at 07:55 IST. Nothing can run before Monday 08:00, three ways:
#   1. the three job tasks are registered with Enabled = false;
#   2. every job trigger has its StartBoundary on Monday (08:40 at the earliest), so even an early manual
#      enable fires nothing before then;
#   3. the enable task runs once, at 07:55 on Monday (StartWhenAvailable: if the PC is off at 07:55 it
#      enables them as soon as the PC is on).
# Paper/research only: the jobs read the exchange calendar and filings; they place no order.
# Re-run safe (-Force replaces). Remove everything:  pwsh -File tools\results-watch-install.ps1 -Uninstall
param([switch]$Uninstall, [string]$Monday = '2026-10-12')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Bat = Join-Path $Root 'tools\results-watch.bat'
$EnableBat = Join-Path $Root 'tools\results-watch-enable.bat'
$P = 'Expiry-Friday-5x '
$Jobs = @(
  @{ Name = 'RESULTS-WATCH';  Arg = 'watch';   Times = @('08:40');                  Desc = 'F&O results board meetings in the next 5 sessions + docs/193 lifts (context, not a signal). docs/224.' },
  @{ Name = 'EVENTS-PREOPEN'; Arg = 'preopen'; Times = @('08:45');                  Desc = 'Pre-open digest: results/board meetings/ex-dates/ban list/expiry -> data/results-watch/<day>-preopen.json + Gujarati text. docs/224.' },
  @{ Name = 'EVENTS-EOD';     Arg = 'eod';     Times = @('15:50', '18:30', '21:30'); Desc = 'Verify each results meeting against NSE/BSE filings (filed/postponed/not yet/missing) + next-session reaction set-up. docs/224.' }
)
$EnableName = $P + 'results-watch-enable'

if ($Uninstall) {
  foreach ($j in $Jobs) { Unregister-ScheduledTask -TaskName ($P + $j.Name) -Confirm:$false -ErrorAction SilentlyContinue }
  Unregister-ScheduledTask -TaskName $EnableName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'results-watch tasks removed'
  exit 0
}

foreach ($f in @($Bat, $EnableBat)) { if (-not (Test-Path $f)) { throw "missing $f" } }
$weekdays = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday')

foreach ($j in $Jobs) {
  $triggers = @()
  foreach ($t in $j.Times) { $triggers += New-ScheduledTaskTrigger -Weekly -DaysOfWeek $weekdays -At ([datetime]::ParseExact("$Monday $t", 'yyyy-MM-dd HH:mm', $null)) }
  $action = New-ScheduledTaskAction -Execute $Bat -Argument $j.Arg -WorkingDirectory $Root
  $settings = New-ScheduledTaskSettingsSet -Disable -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
  Register-ScheduledTask -TaskName ($P + $j.Name) -Description $j.Desc -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
}

$et = New-ScheduledTaskTrigger -Once -At ([datetime]::ParseExact("$Monday 07:55", 'yyyy-MM-dd HH:mm', $null))
$ea = New-ScheduledTaskAction -Execute $EnableBat -WorkingDirectory $Root
$es = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $EnableName -Description "One-shot: enables the three results-watch tasks on $Monday 07:55 IST (docs/224)." `
  -Action $ea -Trigger $et -Settings $es -Force | Out-Null

# what was registered
Get-ScheduledTask | Where-Object { $_.TaskName -like "$P*" -and ($_.TaskName -match 'RESULTS-WATCH|EVENTS-|results-watch-enable') } | ForEach-Object {
  $i = Get-ScheduledTaskInfo -TaskName $_.TaskName
  [pscustomobject]@{
    Task     = $_.TaskName
    State    = $_.State
    Enabled  = $_.Settings.Enabled
    Triggers = ($_.Triggers | ForEach-Object { ([datetime]$_.StartBoundary).ToString('yyyy-MM-dd HH:mm') }) -join ', '
    NextRun  = if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm') } else { '(none while disabled)' }
    Action   = ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join '; '
  }
} | Format-Table -AutoSize | Out-String -Width 220
