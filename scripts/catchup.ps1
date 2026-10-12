<#
  catchup.ps1 - AUTO-START KIT: after logon, catch up ONCE, in SEQUENCE (no burst).
  For S1, S2, S3: run one loop only if that session had a planned LOOP slot (schedule.psd1) in the
  last CatchupLookbackMin minutes and runs.jsonl has no start of that session since that slot.
  So on a market day S1 catches up only 08:03-16:03, S2 only near its 2-hourly slots, S3 only near
  02:48 / 22:48 (weekend: its 4 slots). run-session.ps1 still applies the usage limit and the locks.
  ASCII only.
#>
[CmdletBinding()]
param([switch]$WhatIfCommand, [int]$WhatIfSleepSec = 0, [string]$Now = '')
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'kit-lib.ps1')
Set-KitConsoleUtf8
$repo = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'run-session.ps1'
$sched = Import-KitSchedule $PSScriptRoot
$extra = @{}
if ($WhatIfCommand) { $extra['WhatIfCommand'] = $true; $extra['WhatIfSleepSec'] = $WhatIfSleepSec }
$at = $(if ($Now) { [datetime]::ParseExact($Now, 'yyyy-MM-dd HH:mm', [System.Globalization.CultureInfo]::InvariantCulture) } else { Get-Date })
if ($Now) { $extra['Now'] = $Now }
$lookback = [double]$sched.CatchupLookbackMin

# starts already logged (real runs only)
$starts = @()
$rj = Join-Path $repo 'logs\sessions\runs.jsonl'
if (-not $Now -and (Test-Path -LiteralPath $rj)) {
  foreach ($line in Get-Content -LiteralPath $rj -Encoding UTF8) {
    if (-not $line.Trim()) { continue }
    try { $r = $line | ConvertFrom-Json } catch { continue }
    if ($r.whatIf -or $r.sim -or -not $r.start) { continue }
    $starts += [pscustomobject]@{ Session = $r.session; Start = [datetime]$r.start }
  }
}

foreach ($s in 'S1', 'S2', 'S3') {
  $best = $null
  foreach ($row in @($sched.Tasks | Where-Object { $_.Session -eq $s -and $_.Kind -eq 'Loop' })) {
    foreach ($t in @(Get-KitRuns $row $at.AddMinutes(-$lookback) $at.AddSeconds(1))) {
      if ($null -eq $best -or $t -gt $best.Time) { $best = @{ Time = $t; Row = $row } }
    }
  }
  if (-not $best) { Write-Host ('catchup: {0} skipped (no loop slot in the last {1} min)' -f $s, $lookback); continue }
  $ran = @($starts | Where-Object { $_.Session -eq $s -and $_.Start -ge $best.Time })
  if ($ran.Count) { Write-Host ('catchup: {0} skipped (already ran since the {1} slot)' -f $s, $best.Time.ToString('HH:mm')); continue }
  Write-Host ('catchup: {0} {1} (slot {2} missed)' -f $s, $best.Row.Name, $best.Time.ToString('HH:mm'))
  & $runner -Session $s -Prompt $best.Row.Prompt -Task $best.Row.Name @extra
}
exit 0
