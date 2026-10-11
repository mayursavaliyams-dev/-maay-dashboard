# tools\outlook-install.ps1 - registers the Next Session Outlook jobs (docs/227) ENABLED (owner, 2026-10-11:
# "schedule incl. Sunday 20:00 and Monday 06:30/08:45").
#   OUTLOOK-EVENING  Sun-Fri 20:00  outlook for the next session (Sunday = the measured 'evening' edition;
#                                   weekday 20:00 = 'preview' while the US session trades, UNMEASURED)
#   OUTLOOK-EARLY    Mon-Fri 06:30  US closes + Nikkei/KOSPI opens
#   OUTLOOK-MORNING  Mon-Fri 08:45  US closes + all three Asian opens
#   OUTLOOK-MEASURE  Sat 10:00      re-run the walk-forward measurement on the refreshed history
# outlook.js skips the 06:30 / 08:45 runs on NSE holidays (config/market-holidays.json) and fills the actual gap of
# earlier outlooks on every run. INFO ONLY: it reads public market data (Yahoo chart API); no order code, no broker.
# Re-run safe (-Force replaces). Remove everything:  pwsh -File tools\outlook-install.ps1 -Uninstall
param([switch]$Uninstall, [switch]$Disabled)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Bat = Join-Path $Root 'tools\outlook.bat'
$P = 'Expiry-Friday-5x '
$weekdays = @('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday')
$evenings = @('Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday')
$Jobs = @(
  @{ Name = 'OUTLOOK-EVENING'; Arg = 'evening'; Days = $evenings;   At = '20:00'; Desc = 'Next Session Outlook, evening edition for the next NIFTY session (docs/227). INFO ONLY.' },
  @{ Name = 'OUTLOOK-EARLY';   Arg = 'early';   Days = $weekdays;   At = '06:30'; Desc = 'Next Session Outlook, 06:30 edition: US closes + Nikkei/KOSPI opens (docs/227). INFO ONLY.' },
  @{ Name = 'OUTLOOK-MORNING'; Arg = 'morning'; Days = $weekdays;   At = '08:45'; Desc = 'Next Session Outlook, 08:45 edition: US closes + all Asian opens (docs/227). INFO ONLY.' },
  @{ Name = 'OUTLOOK-MEASURE'; Arg = 'measure'; Days = @('Saturday'); At = '10:00'; Desc = 'Next Session Outlook: weekly walk-forward re-measurement on refreshed history (docs/227).' }
)

if ($Uninstall) {
  foreach ($j in $Jobs) { Unregister-ScheduledTask -TaskName ($P + $j.Name) -Confirm:$false -ErrorAction SilentlyContinue }
  Write-Host 'outlook tasks removed'
  exit 0
}
if (-not (Test-Path $Bat)) { throw "missing $Bat" }

$start = (Get-Date).Date
foreach ($j in $Jobs) {
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $j.Days -At ([datetime]::ParseExact(($start.ToString('yyyy-MM-dd') + ' ' + $j.At), 'yyyy-MM-dd HH:mm', $null))
  $action = New-ScheduledTaskAction -Execute $Bat -Argument $j.Arg -WorkingDirectory $Root
  if ($Disabled) {
    $settings = New-ScheduledTaskSettingsSet -Disable -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
  } else {
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
  }
  Register-ScheduledTask -TaskName ($P + $j.Name) -Description $j.Desc -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
}

Get-ScheduledTask | Where-Object { $_.TaskName -like ($P + 'OUTLOOK-*') } | ForEach-Object {
  $i = Get-ScheduledTaskInfo -TaskName $_.TaskName
  [pscustomobject]@{
    Task    = $_.TaskName
    State   = $_.State
    Enabled = $_.Settings.Enabled
    Days    = ($_.Triggers | ForEach-Object { ($_.DaysOfWeek) }) -join ','
    At      = ($_.Triggers | ForEach-Object { ([datetime]$_.StartBoundary).ToString('HH:mm') }) -join ', '
    NextRun = if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm') } else { '(none)' }
    Action  = ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join '; '
  }
} | Format-Table -AutoSize | Out-String -Width 220
