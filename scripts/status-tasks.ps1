<#
  status-tasks.ps1 - AUTO-START KIT: task state, newest log per session, runs today. Read-only. ASCII only.
#>
$ErrorActionPreference = 'Continue'
$repo   = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $repo 'logs\sessions'

Write-Host '== Scheduled tasks (\EF5X\) =='
$tasks = @(Get-ScheduledTask -TaskPath '\EF5X\' -ErrorAction SilentlyContinue)
if ($tasks.Count -eq 0) { Write-Host '  none registered (run scripts\setup-tasks.cmd)' }
foreach ($t in ($tasks | Sort-Object TaskName)) {
  $i = Get-ScheduledTaskInfo -TaskPath $t.TaskPath -TaskName $t.TaskName
  $last = if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('yyyy-MM-dd HH:mm') } else { 'never' }
  $next = if ($i.NextRunTime) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm') } else { '-' }
  Write-Host ('  {0,-22} {1,-9} last {2}  result 0x{3:X}  next {4}' -f $t.TaskName, $t.State, $last, $i.LastTaskResult, $next)
}

Write-Host ''
Write-Host '== Locks =='
foreach ($s in 'S1', 'S2', 'S3') {
  $l = Join-Path $repo ('locks\{0}.lock' -f $s)
  if (Test-Path -LiteralPath $l) { Write-Host ('  {0}: RUNNING - {1}' -f $s, (Get-Content -LiteralPath $l -Raw)) } else { Write-Host ('  {0}: idle' -f $s) }
}
$flag = Join-Path $logDir 'usage-limited.flag'
if (Test-Path -LiteralPath $flag) {
  $age = ((Get-Date) - (Get-Item -LiteralPath $flag).LastWriteTime).TotalHours
  if ($age -lt 24) { Write-Host ('  USAGE LIMIT: S2/S3 throttled to every 2 h ({0:N1} h ago) - {1}' -f $age, (Get-Content -LiteralPath $flag -Raw)) }
}

Write-Host ''
Write-Host '== Newest log per session (last 3 lines) =='
foreach ($s in 'S1', 'S2', 'S3') {
  $f = Get-ChildItem -LiteralPath $logDir -Filter ($s + '-*.log') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $f) { Write-Host ('  {0}: no log yet' -f $s); continue }
  Write-Host ('  {0}: {1}' -f $s, $f.Name)
  Get-Content -LiteralPath $f.FullName -Tail 3 | ForEach-Object { Write-Host ('      ' + $_) }
}

Write-Host ''
Write-Host '== Runs today (logs\sessions\runs.jsonl) =='
$today = (Get-Date).ToString('yyyy-MM-dd')
$runs = @()
$rj = Join-Path $logDir 'runs.jsonl'
if (Test-Path -LiteralPath $rj) {
  foreach ($line in Get-Content -LiteralPath $rj) {
    if (-not $line.Trim()) { continue }
    try { $r = $line | ConvertFrom-Json; if ("$($r.start)".StartsWith($today)) { $runs += $r } } catch { }
  }
}
foreach ($s in 'S1', 'S2', 'S3') {
  $mine = @($runs | Where-Object { $_.session -eq $s })
  $to = @($mine | Where-Object { $_.timedOut }).Count
  $bad = @($mine | Where-Object { $_.exitCode -ne 0 -and -not $_.timedOut }).Count
  $dry = @($mine | Where-Object { $_.whatIf }).Count
  Write-Host ('  {0}: {1} runs (timeouts {2}, non-zero exit {3}, dry-run {4})' -f $s, $mine.Count, $to, $bad, $dry)
}
