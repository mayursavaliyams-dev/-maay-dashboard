<#
  status-tasks.ps1 - AUTO-START KIT: per-task scheduler state + next run (registered vs planned in
  schedule.psd1), last run + result, run counts (today / last 7 days), runs/day per session and the
  usage-limited count (scripts\kit-usage.js stats - the same numbers the 17:00 report uses), usage-limit
  state, locks, newest REAL log per session. Read-only. ASCII only.
  -RunsDir <dir> reads runs.jsonl from another folder (e.g. logs\sessions\sim-2026-10-13 for a test).
  -IncludeDryRun counts whatIf rows and shows dry-run logs too (excluded by default).
#>
[CmdletBinding()]
param([string]$RunsDir = '', [switch]$IncludeDryRun)
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'kit-lib.ps1')
Set-KitConsoleUtf8
$repo   = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $repo 'logs\sessions'
if ($RunsDir) { if ([System.IO.Path]::IsPathRooted($RunsDir)) { $logDir = $RunsDir } else { $logDir = Join-Path $repo $RunsDir } }
$sched  = Import-KitSchedule $PSScriptRoot

# ---- runs.jsonl ----
$all = @()
$rj = Join-Path $logDir 'runs.jsonl'
if (Test-Path -LiteralPath $rj) {
  foreach ($line in Get-Content -LiteralPath $rj -Encoding UTF8) {
    if (-not $line.Trim()) { continue }
    try { $all += ($line | ConvertFrom-Json) } catch { }
  }
}
$dry = @($all | Where-Object { $_.whatIf }).Count
if (-not $IncludeDryRun) { $all = @($all | Where-Object { -not $_.whatIf }) }
function Get-Stamp($r) { if ($r.start) { "$($r.start)" } elseif ($r.queued) { "$($r.queued)" } else { "$($r.end)" } }
function Get-Why($r) { if ($r.skippedReason) { "$($r.skippedReason)" } else { "$($r.skipReason)" } }
$refNow = Get-Date
if ($RunsDir -and $all.Count) { $refNow = [datetime]((@($all | ForEach-Object { Get-Stamp $_ }) | Sort-Object | Select-Object -Last 1)) }
$today = $refNow.ToString('yyyy-MM-dd')
$weekStart = $refNow.Date.AddDays(-6).ToString('yyyy-MM-dd')

function Get-Counts($rows) {
  $runs = @($rows | Where-Object { -not $_.skipped -and $_.mode -ne 'local' })
  $waited = @($rows | Where-Object { [int]$_.waitedSec -gt 0 })
  $waitSum = 0; foreach ($w in $waited) { $waitSum += [int]$w.waitedSec }
  return ('runs {0,3}  local {1}  skip(lock) {2,2}  skip(limit) {3,2}  waited {4,2} ({5,5} s)  capped {6,2}  timeout {7,2}  ran-anyway {8,2}' -f `
    $runs.Count, @($rows | Where-Object { $_.mode -eq 'local' }).Count,
    @($rows | Where-Object { $_.skipped -and (Get-Why $_) -eq 'lock' }).Count,
    @($rows | Where-Object { $_.skipped -and (Get-Why $_) -eq 'usage-limit' }).Count, $waited.Count, $waitSum,
    @($rows | Where-Object { $_.capped }).Count, @($rows | Where-Object { $_.timedOut }).Count, @($rows | Where-Object { $_.ranAnyway }).Count)
}
function Get-LastRun($rows) {
  $r = @($rows | Where-Object { -not $_.skipped } | Sort-Object { Get-Stamp $_ } | Select-Object -Last 1)
  if ($r.Count -eq 0) { return 'last run: none in runs.jsonl' }
  $r = $r[0]
  $cap = $(if ($r.capped) { ' capped for {0} at {1}' -f $r.cappedFor, $r.deadline } else { '' })
  $w = $(if ([int]$r.waitedSec -gt 0) { ' waited {0} s' -f $r.waitedSec } else { '' })
  $ra = $(if ($r.ranAnyway) { ' RAN-ANYWAY' } else { '' })
  $ul = $(if ($r.usageLimited) { ' USAGE-LIMITED' } else { '' })
  $md = $(if ($r.mode -and $r.mode -ne 'claude') { ' mode=' + $r.mode } else { '' })
  return ('last run: {0} exitCode={1} timedOut={2}{3}{4}{5}{6}{7}' -f (Get-Stamp $r), $r.exitCode, [bool]$r.timedOut, $cap, $w, $ra, $ul, $md)
}

Write-Host ('== Tasks (\EF5X\) - counts from {0} (reference day {1}) ==' -f $rj, $today)
Write-Host '   "next" = Task Scheduler (current registration); "planned" = schedule.psd1. DRIFT = re-run scripts\setup-tasks.cmd'
$tsInfo = @{}
foreach ($t in @(Get-ScheduledTask -TaskPath '\EF5X\' -ErrorAction SilentlyContinue)) {
  $tsInfo[$t.TaskName] = @{ Task = $t; Info = (Get-ScheduledTaskInfo -TaskPath $t.TaskPath -TaskName $t.TaskName) }
}
if ($tsInfo.Count -eq 0) { Write-Host '  no task registered in \EF5X\ (run scripts\setup-tasks.cmd)' }
$names = @($sched.Tasks | ForEach-Object { $_.Name }) + @('EF5X-CATCHUP')
$drift = 0
$now = Get-Date
foreach ($n in $names) {
  $row = @($sched.Tasks | Where-Object { $_.Name -eq $n })
  $ts = $tsInfo[$n]
  $planned = '-'
  if ($row.Count) { $pn = Get-KitNextRun $row[0] $now; if ($pn) { $planned = $pn.ToString('yyyy-MM-dd HH:mm') } }
  if ($ts) {
    $i = $ts.Info
    $last = $(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('yyyy-MM-dd HH:mm') } else { 'never' })
    $next = $(if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm') } else { '-' })
    $flag = ''
    if ($row.Count -and $next -ne $planned) { $flag = '  DRIFT'; $drift++ }
    Write-Host ('{0,-22} {1,-8} last {2}  result 0x{3:X}  next {4}  planned {5}{6}' -f $n, $ts.Task.State, $last, $i.LastTaskResult, $next, $planned, $flag)
  } else {
    Write-Host ('{0,-22} NOT REGISTERED  planned {1}' -f $n, $planned)
    if ($row.Count) { $drift++ }
  }
  if ($row.Count -eq 0) { continue }   # CATCHUP: its runs are logged under the loop rows
  $mine = @($all | Where-Object { $_.session -eq $row[0].Session -and ( ($_.task -and $_.task -eq $n) -or (-not $_.task -and $_.prompt -ieq $row[0].Prompt) ) })
  Write-Host ('  {0}' -f (Get-LastRun $mine))
  Write-Host ('  today : {0}' -f (Get-Counts @($mine | Where-Object { (Get-Stamp $_).StartsWith($today) })))
  Write-Host ('  7 days: {0}' -f (Get-Counts @($mine | Where-Object { (Get-Stamp $_).Substring(0, 10) -ge $weekStart })))
}
foreach ($k in $tsInfo.Keys) { if ($names -notcontains $k) { Write-Host ('{0,-22} registered but NOT in schedule.psd1 (setup-tasks.cmd removes it)' -f $k); $drift++ } }
if ($drift) { Write-Host ('  {0} task(s) differ from schedule.psd1 -> the owner re-runs scripts\setup-tasks.cmd once' -f $drift) }
else { Write-Host '  registration matches schedule.psd1' }
if (-not $IncludeDryRun -and $dry) { Write-Host ('  ({0} dry-run rows excluded; -IncludeDryRun to count them)' -f $dry) }

Write-Host ''
Write-Host '== Runs per session + usage limit (kit-usage.js stats; same numbers as the 17:00 report) =='
$statArgs = @('stats', '--dir', $logDir, '--day', $today, '--text')
try {
  $node = Get-KitNode
  & $node (Join-Path $PSScriptRoot 'kit-usage.js') @statArgs 2>$null | ForEach-Object { Write-Host $_ }
} catch { Write-Host '  kit-usage.js stats unavailable' }

Write-Host ''
Write-Host '== Locks =='
$lockDir = $(if ($RunsDir) { Join-Path $logDir 'locks' } else { Join-Path $repo 'locks' })
foreach ($s in 'S1', 'S2', 'S3') {
  $held = @(Get-ChildItem -LiteralPath $lockDir -Filter ($s + '*.lock') -File -ErrorAction SilentlyContinue)
  if ($held.Count -eq 0) { Write-Host ('  {0}: idle' -f $s) }
  foreach ($l in $held) { Write-Host ('  {0}: RUNNING ({1}) - {2}' -f $s, $l.Name, ((Get-Content -LiteralPath $l.FullName -Raw) -replace '\s+', ' ')) }
}

Write-Host ''
Write-Host ('== Newest {0}log per session (last 3 lines) ==' -f $(if ($IncludeDryRun) { '' } else { 'real (non-dry-run) ' }))
foreach ($s in 'S1', 'S2', 'S3') {
  $files = @(Get-ChildItem -LiteralPath $logDir -Filter ($s + '-*.log') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  $f = $null; $isDry = $false
  foreach ($c in $files) {
    $head = (Get-Content -LiteralPath $c.FullName -TotalCount 1 -Encoding UTF8)
    $isDry = ("$head" -match 'whatIf=True')
    if ($IncludeDryRun -or -not $isDry) { $f = $c; break }
  }
  if (-not $f) { Write-Host ('  {0}: no real run log yet' -f $s); continue }
  Write-Host ('  {0}: {1}{2}' -f $s, $f.Name, $(if ($isDry) { '  [DRY-RUN TEST - not a real run]' } else { '' }))
  Get-Content -LiteralPath $f.FullName -Tail 3 -Encoding UTF8 | ForEach-Object { Write-Host ('      ' + $_) }
}
