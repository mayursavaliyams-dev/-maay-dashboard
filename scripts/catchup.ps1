<#
  catchup.ps1 - AUTO-START KIT: after logon, one S1, S2, S3 loop in SEQUENCE (no burst).
  S3 only inside its window (16:00-08:00) or on Sat/Sun. Locks in run-session.ps1 prevent doubles
  with the hourly tasks. ASCII only.
#>
[CmdletBinding()]
param([switch]$WhatIfCommand, [int]$WhatIfSleepSec = 0)
$ErrorActionPreference = 'Continue'
$runner = Join-Path $PSScriptRoot 'run-session.ps1'
$extra = @{}
if ($WhatIfCommand) { $extra['WhatIfCommand'] = $true; $extra['WhatIfSleepSec'] = $WhatIfSleepSec }

& $runner -Session S1 -Prompt 'S1-LOOP.md' @extra
& $runner -Session S2 -Prompt 'S2-LOOP.md' @extra
$now = Get-Date
$weekend = ($now.DayOfWeek -eq 'Saturday' -or $now.DayOfWeek -eq 'Sunday')
if ($weekend -or $now.Hour -ge 16 -or $now.Hour -lt 8) {
  & $runner -Session S3 -Prompt 'S3-LOOP.md' @extra
} else {
  Write-Host 'catchup: S3 skipped (outside 16:00-08:00 on a weekday)'
}
exit 0
