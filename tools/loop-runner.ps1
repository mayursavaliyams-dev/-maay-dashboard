<#
  tools/loop-runner.ps1 - NON-STOP runner for ONE session (Claude chat spec 24-11 10:45). DISABLED BY DEFAULT.
  One runner per session; S1, S2 and S3 run in parallel, each in its own process:

    run (scripts/run-session.ps1 <S> <S>-LOOP.md, EF5X_RUNNER=1) -> 60 s gap -> next run
    reply ends "RUNNER: NO TODO"            -> 10 min idle
    usage / rate limit (runs.jsonl)          -> sleep until resetAt (else 30 min)
    market guard skip (S1 on trading days)   -> sleep until 15:40 IST
    lock busy (a scheduled loop is running)  -> 2 min
  Market guard (in run-session.ps1, runner mode only): NSE trading day 09:00-15:40 -> S1 blocked, S3 backtest only,
  S2 only in the worktree ..\Expiry-Friday-5x.worktrees\s2-market on branch s2-market (no merge, no restart).
  Queue never empty: the injected RUNNER MODE note sends the session to vendor/oneside-kit/MASTER-PROMPT.md.

  Refuses to start (exit 3) unless:  locks\loop-runner.enabled exists (owner switch)  AND  the workspace
  C:/Expiry-Friday-5x is trusted (~/.claude.json)  AND  no live runner of this session holds locks\runner-<S>.lock.
  Stops after the current run when locks\STOP-<S> (or locks\STOP-ALL) exists or the switch is gone.
  Never deletes files (old locks are renamed), never restarts the bot, never pushes.

    tools\loop-runner.ps1 -Session S1|S2|S3 [-GapSec 60] [-MaxRuns 0] [-DryRun]
    tools\loop-runner.ps1 -Watch      # watchdog: start every enabled session whose runner is dead (task every 10 min)
#>
param([ValidateSet('S1', 'S2', 'S3')][string]$Session = '', [int]$GapSec = 60, [int]$MaxRuns = 0, [switch]$DryRun, [switch]$Watch)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Locks = Join-Path $Root 'locks'
$LogDir = Join-Path $Root 'logs\sessions'
New-Item -ItemType Directory -Force $Locks, $LogDir | Out-Null
$Enabled = Join-Path $Locks 'loop-runner.enabled'
$RunsFile = Join-Path $LogDir 'runs.jsonl'
$Tag = $(if ($Watch) { 'WATCH' } else { $Session })
$Log = Join-Path $LogDir ("loop-runner-{0}.log" -f $Tag)
function Write-RunnerLog([string]$m) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') [$Tag] $m"; Add-Content -Path $Log -Value $l -Encoding utf8; Write-Output $l }

function Test-WorkspaceTrusted {
  $cfg = Join-Path $env:USERPROFILE '.claude.json'
  if (-not (Test-Path $cfg)) { return $false }
  try { $j = Get-Content $cfg -Raw -Encoding utf8 | ConvertFrom-Json } catch { return $false }
  if (-not $j.projects) { return $false }
  foreach ($p in $j.projects.PSObject.Properties) {
    $k = ($p.Name -replace '\\', '/').TrimEnd('/').ToLower()
    if ($k -eq 'c:/expiry-friday-5x' -and $p.Value.hasTrustDialogAccepted -eq $true) { return $true }
  }
  return $false
}
function Get-RunnerPid([string]$s) {
  $f = Join-Path $Locks ("runner-{0}.lock" -f $s)
  if (-not (Test-Path $f)) { return $null }
  $m = [regex]::Match((Get-Content $f -Raw), 'pid=(\d+)')
  if (-not $m.Success) { return $null }
  $id = [int]$m.Groups[1].Value
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
  if ($p -and $p.CommandLine -match 'loop-runner\.ps1' -and $p.CommandLine -match "-Session\s+$s") { return $id }
  return $null
}
function Test-Stop([string]$s) { (-not (Test-Path $Enabled)) -or (Test-Path (Join-Path $Locks "STOP-$s")) -or (Test-Path (Join-Path $Locks 'STOP-ALL')) }

if (-not (Test-Path $Enabled)) { Write-RunnerLog 'REFUSED: disabled (locks\loop-runner.enabled missing). The 30-min scheduled loops stay as they are.'; exit 3 }
if (-not (Test-WorkspaceTrusted)) { Write-RunnerLog 'REFUSED: workspace C:\Expiry-Friday-5x not trusted yet (open claude.exe there once and accept the trust dialog).'; exit 3 }

if ($Watch) {
  foreach ($s in 'S1', 'S2', 'S3') {
    if (Test-Stop $s) { continue }
    if (Get-RunnerPid $s) { continue }
    Write-RunnerLog "runner $s not alive -> starting"
    if (-not $DryRun) {
      Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-Session', $s, '-GapSec', $GapSec)
    }
  }
  exit 0
}
if (-not $Session) { Write-RunnerLog 'REFUSED: -Session S1|S2|S3 or -Watch required'; exit 2 }

$LockF = Join-Path $Locks ("runner-{0}.lock" -f $Session)
$other = Get-RunnerPid $Session
if ($other -and $other -ne $PID) { Write-RunnerLog "REFUSED: runner $Session already alive (pid $other)."; exit 3 }
if (Test-Path $LockF) { Rename-Item $LockF ("runner-{0}.lock.stale-{1}" -f $Session, (Get-Date -Format 'yyyyMMdd-HHmmss')) }
Set-Content -Path $LockF -Value "pid=$PID started=$(Get-Date -Format s)" -Encoding utf8

function Get-LastRun([datetime]$since) {
  if (-not (Test-Path $RunsFile)) { return $null }
  $lines = @(Get-Content $RunsFile -Tail 50); [array]::Reverse($lines)
  foreach ($l in $lines) {
    try { $r = $l | ConvertFrom-Json } catch { continue }
    $q = $null; try { $q = [datetime]::Parse([string]$(if ($r.queued) { $r.queued } else { $r.start })) } catch { $q = $null }
    if ($r.session -eq $Session -and $q -and $q -ge $since.AddSeconds(-5)) { return $r }
  }
  return $null
}
function Get-WaitSec($r) {
  if (-not $r) { return $GapSec }
  if ($r.usageLimited -or $r.skippedReason -eq 'usage-limit') {
    $until = $null; try { if ($r.resetAt) { $until = [datetime]::Parse($r.resetAt) } } catch { $until = $null }
    if ($until -and $until -gt (Get-Date)) { return [int][Math]::Min(6 * 3600, ($until - (Get-Date)).TotalSeconds + 60) }
    return 1800
  }
  if ($r.skippedReason -eq 'market-guard') {
    $t = (Get-Date).Date.AddHours(15).AddMinutes(40)
    if ($t -gt (Get-Date)) { return [int]($t - (Get-Date)).TotalSeconds + 30 }
    return $GapSec
  }
  if ($r.skippedReason -eq 'lock') { return 120 }
  if ($r.log) {
    $lf = Join-Path $LogDir $r.log
    if ((Test-Path $lf) -and (Select-String -Path $lf -Pattern '^\s*RUNNER: NO TODO\s*$' -Quiet)) { return 600 }   # whole line only: the prompt echo in the log also holds the phrase
  }
  return $GapSec
}

$RunSession = Join-Path $Root 'scripts\run-session.ps1'
$runs = 0
try {
  Write-RunnerLog "START pid=$PID gap=${GapSec}s maxRuns=$MaxRuns dryRun=$DryRun"
  while ($true) {
    if (Test-Stop $Session) { Write-RunnerLog 'STOP: switch off or STOP flag present.'; break }
    Set-Content -Path $LockF -Value "pid=$PID beat=$(Get-Date -Format s) run=$($runs + 1)" -Encoding utf8
    if ($DryRun) { Write-RunnerLog "DRYRUN would run $Session $Session-LOOP.md"; $rc = 0; $wait = $GapSec }
    else {
      $env:EF5X_RUNNER = '1'
      $t0 = Get-Date
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $RunSession $Session "$Session-LOOP.md" -Task "EF5X-RUNNER-$Session"
      $rc = $LASTEXITCODE
      $last = Get-LastRun $t0
      $wait = Get-WaitSec $last
      $why = $(if ($last) { "skipped=$($last.skippedReason) usageLimited=$($last.usageLimited)" } else { 'no run record' })
      Write-RunnerLog "$Session exit=$rc $why -> wait ${wait}s"
    }
    $runs++
    if ($MaxRuns -gt 0 -and $runs -ge $MaxRuns) { Write-RunnerLog "STOP: MaxRuns $MaxRuns reached."; break }
    $end = (Get-Date).AddSeconds([Math]::Max(5, $wait))
    while ((Get-Date) -lt $end) { if (Test-Stop $Session) { break }; Start-Sleep -Seconds 15 }
  }
} finally {
  if (Test-Path $LockF) { Rename-Item $LockF ("runner-{0}.lock.done-{1}" -f $Session, (Get-Date -Format 'yyyyMMdd-HHmmss')) }
  Write-RunnerLog "END runs=$runs"
}
