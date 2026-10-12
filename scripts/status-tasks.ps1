<#
  status-tasks.ps1 - AUTO-START KIT: per-task last run + result, run counts (today / last 7 days),
  locks, usage flag, newest log per session. Read-only. ASCII only.
  -RunsDir <dir> reads runs.jsonl from another folder (e.g. logs\sessions\sim-2026-10-13 for a test).
  -IncludeDryRun counts whatIf rows too (they are excluded by default).
#>
[CmdletBinding()]
param([string]$RunsDir = '', [switch]$IncludeDryRun)
$ErrorActionPreference = 'Continue'
$repo   = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $repo 'logs\sessions'
if ($RunsDir) { if ([System.IO.Path]::IsPathRooted($RunsDir)) { $logDir = $RunsDir } else { $logDir = Join-Path $repo $RunsDir } }
$sched  = Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'schedule.psd1')

# ---- runs.jsonl ----
$all = @()
$rj = Join-Path $logDir 'runs.jsonl'
if (Test-Path -LiteralPath $rj) {
  foreach ($line in Get-Content -LiteralPath $rj) {
    if (-not $line.Trim()) { continue }
    try { $all += ($line | ConvertFrom-Json) } catch { }
  }
}
$dry = @($all | Where-Object { $_.whatIf }).Count
if (-not $IncludeDryRun) { $all = @($all | Where-Object { -not $_.whatIf }) }
function Get-Stamp($r) { if ($r.start) { "$($r.start)" } elseif ($r.queued) { "$($r.queued)" } else { "$($r.end)" } }
$refNow = Get-Date
if ($RunsDir -and $all.Count) { $refNow = [datetime]((@($all | ForEach-Object { Get-Stamp $_ }) | Sort-Object | Select-Object -Last 1)) }
$today = $refNow.ToString('yyyy-MM-dd')
$weekStart = $refNow.Date.AddDays(-6).ToString('yyyy-MM-dd')

function Get-Counts($rows) {
  $runs = @($rows | Where-Object { -not $_.skipped })
  $waited = @($rows | Where-Object { [int]$_.waitedSec -gt 0 })
  $waitSum = 0; foreach ($w in $waited) { $waitSum += [int]$w.waitedSec }
  return ('runs {0,3}  skip(lock) {1,2}  waited {2,2} ({3,5} s)  capped {4,2}  timeout {5,2}  ran-anyway {6,2}' -f `
    $runs.Count, @($rows | Where-Object { $_.skipped -and $_.skipReason -eq 'lock' }).Count, $waited.Count, $waitSum,
    @($rows | Where-Object { $_.capped }).Count, @($rows | Where-Object { $_.timedOut }).Count, @($rows | Where-Object { $_.ranAnyway }).Count)
}
function Get-LastRun($rows) {
  $r = @($rows | Where-Object { -not $_.skipped } | Sort-Object { Get-Stamp $_ } | Select-Object -Last 1)
  if ($r.Count -eq 0) { return 'last run: none in runs.jsonl' }
  $r = $r[0]
  $cap = $(if ($r.capped) { ' capped for {0} at {1}' -f $r.cappedFor, $r.deadline } else { '' })
  $w = $(if ([int]$r.waitedSec -gt 0) { ' waited {0} s' -f $r.waitedSec } else { '' })
  $ra = $(if ($r.ranAnyway) { ' RAN-ANYWAY' } else { '' })
  return ('last run: {0} exitCode={1} timedOut={2}{3}{4}{5}' -f (Get-Stamp $r), $r.exitCode, [bool]$r.timedOut, $cap, $w, $ra)
}

Write-Host ('== Tasks (\EF5X\) - counts from {0} (reference day {1}) ==' -f $rj, $today)
$tsInfo = @{}
foreach ($t in @(Get-ScheduledTask -TaskPath '\EF5X\' -ErrorAction SilentlyContinue)) {
  $tsInfo[$t.TaskName] = @{ Task = $t; Info = (Get-ScheduledTaskInfo -TaskPath $t.TaskPath -TaskName $t.TaskName) }
}
if ($tsInfo.Count -eq 0) { Write-Host '  no task registered in \EF5X\ (run scripts\setup-tasks.cmd)' }
$names = @($sched.Tasks | ForEach-Object { $_.Name }) + @('EF5X-CATCHUP')
foreach ($n in $names) {
  $row = @($sched.Tasks | Where-Object { $_.Name -eq $n })
  $ts = $tsInfo[$n]
  if ($ts) {
    $i = $ts.Info
    $last = $(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('yyyy-MM-dd HH:mm') } else { 'never' })
    $next = $(if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm') } else { '-' })
    Write-Host ('{0,-22} {1,-8} scheduler: last {2}  LastTaskResult 0x{3:X}  next {4}' -f $n, $ts.Task.State, $last, $i.LastTaskResult, $next)
  } else {
    Write-Host ('{0,-22} NOT REGISTERED' -f $n)
  }
  if ($row.Count -eq 0) { continue }   # CATCHUP: its runs are logged under the loop prompts
  $p = $row[0].Prompt
  $mine = @($all | Where-Object { $_.prompt -ieq $p -and $_.session -eq $row[0].Session })
  $shared = $(if (@($sched.Tasks | Where-Object { $_.Prompt -ieq $p }).Count -gt 1) { ' (prompt shared with another task)' } else { '' })
  Write-Host ('  {0}{1}' -f (Get-LastRun $mine), $shared)
  Write-Host ('  today : {0}' -f (Get-Counts @($mine | Where-Object { (Get-Stamp $_).StartsWith($today) })))
  Write-Host ('  7 days: {0}' -f (Get-Counts @($mine | Where-Object { (Get-Stamp $_).Substring(0, 10) -ge $weekStart })))
}
if (-not $IncludeDryRun -and $dry) { Write-Host ('  ({0} dry-run rows excluded; -IncludeDryRun to count them)' -f $dry) }

Write-Host ''
Write-Host '== Locks =='
$lockDir = $(if ($RunsDir) { Join-Path $logDir 'locks' } else { Join-Path $repo 'locks' })
foreach ($s in 'S1', 'S2', 'S3') {
  $held = @(Get-ChildItem -LiteralPath $lockDir -Filter ($s + '*.lock') -File -ErrorAction SilentlyContinue)
  if ($held.Count -eq 0) { Write-Host ('  {0}: idle' -f $s) }
  foreach ($l in $held) { Write-Host ('  {0}: RUNNING ({1}) - {2}' -f $s, $l.Name, ((Get-Content -LiteralPath $l.FullName -Raw) -replace '\s+', ' ')) }
}
$flag = Join-Path $logDir 'usage-limited.flag'
if (Test-Path -LiteralPath $flag) {
  $age = ((Get-Date) - (Get-Item -LiteralPath $flag).LastWriteTime).TotalHours
  if ($age -lt 24) { Write-Host ('  USAGE LIMIT: S2/S3 loops throttled to every 2 h ({0:N1} h ago) - {1}' -f $age, (Get-Content -LiteralPath $flag -Raw)) }
}

Write-Host ''
Write-Host '== Newest log per session (last 3 lines) =='
foreach ($s in 'S1', 'S2', 'S3') {
  $f = Get-ChildItem -LiteralPath $logDir -Filter ($s + '-*.log') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $f) { Write-Host ('  {0}: no log yet' -f $s); continue }
  Write-Host ('  {0}: {1}' -f $s, $f.Name)
  Get-Content -LiteralPath $f.FullName -Tail 3 | ForEach-Object { Write-Host ('      ' + $_) }
}
