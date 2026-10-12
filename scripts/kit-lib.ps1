<#
  kit-lib.ps1 - AUTO-START KIT shared helpers (docs/246-AUTO-START-KIT.md). Dot-sourced by
  setup-tasks.ps1, run-session.ps1, status-tasks.ps1 and catchup.ps1 so that the planned run times
  are computed ONE way from scripts\schedule.psd1. Pure functions, no side effects. ASCII only.
#>

function Set-KitConsoleUtf8 {
  # Gujarati in logs/console: without this Windows PowerShell 5.1 prints it as mojibake
  try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
  try { $global:OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
}

function Import-KitSchedule([string]$scriptsDir) {
  return Import-PowerShellDataFile -LiteralPath (Join-Path $scriptsDir 'schedule.psd1')
}

function Test-KitDay($days, [datetime]$day) {
  if ($days -is [string] -and $days -ieq 'Daily') { return $true }
  return (@($days) -contains $day.DayOfWeek.ToString())
}

# one spec per trigger: At, EveryHours, ForHours (0 = no repetition)
function Get-KitTriggerSpecs($row) {
  $times = $(if ($row.Times) { @($row.Times) } else { @($row.At) })
  $every = $(if ($row.EveryHours) { [int]$row.EveryHours } else { 1 })
  $for = $(if ($row.RepeatHours) { [int]$row.RepeatHours } else { 0 })
  foreach ($t in $times) { [pscustomobject]@{ At = [string]$t; EveryHours = $every; ForHours = $for } }
}

# every planned start of one row in [from, to), sorted
function Get-KitRuns($row, [datetime]$from, [datetime]$to) {
  $out = New-Object System.Collections.ArrayList
  $d = $from.Date.AddDays(-1)   # a repetition that started yesterday may run past midnight
  while ($d -lt $to) {
    if (Test-KitDay $row.Days $d) {
      foreach ($s in @(Get-KitTriggerSpecs $row)) {
        $hm = $s.At.Split(':')
        $t0 = $d.AddHours([int]$hm[0]).AddMinutes([int]$hm[1])
        $n = $(if ($s.ForHours -gt 0) { [int][Math]::Floor($s.ForHours / $s.EveryHours) } else { 0 })
        for ($k = 0; $k -le $n; $k++) {
          $t = $t0.AddHours($k * $s.EveryHours)
          if ($t -ge $from -and $t -lt $to) { [void]$out.Add($t) }
        }
      }
    }
    $d = $d.AddDays(1)
  }
  return @($out | Sort-Object)
}

# first planned start strictly after $at (within 8 days), or $null
function Get-KitNextRun($row, [datetime]$at) {
  $r = @(Get-KitRuns $row $at.AddSeconds(1) $at.AddDays(8))
  if ($r.Count) { return $r[0] } else { return $null }
}

# the schedule row of one run: by task name, else by session+prompt whose Days include $day
function Find-KitRow($sched, [string]$task, [string]$session, [string]$promptLeaf, [datetime]$day) {
  if ($task) {
    $r = @($sched.Tasks | Where-Object { $_.Name -ieq $task })
    if ($r.Count) { return $r[0] }
  }
  $c = @($sched.Tasks | Where-Object { $_.Session -eq $session -and $_.Prompt -ieq $promptLeaf })
  $d = @($c | Where-Object { Test-KitDay $_.Days $day })
  if ($d.Count) { return $d[0] }
  if ($c.Count) { return $c[0] }
  return $null
}

function Get-KitNode {
  $gc = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if ($gc) { return $gc.Source }
  return 'C:\Program Files\nodejs\node.exe'
}

# run scripts\kit-usage.js <args>; returns the parsed JSON object or $null (never throws)
function Invoke-KitUsage([string]$scriptsDir, [string[]]$argList) {
  $ErrorActionPreference = 'Continue'   # PS 5.1 + 'Stop' would turn any node stderr line into a throw
  try {
    $node = Get-KitNode
    $js = Join-Path $scriptsDir 'kit-usage.js'
    $out = & $node $js @argList 2>$null
    if ($LASTEXITCODE -ne 0 -and -not $out) { return $null }
    $txt = (@($out) -join "`n").Trim()
    if (-not $txt) { return $null }
    return ($txt | ConvertFrom-Json)
  } catch { return $null }
}
