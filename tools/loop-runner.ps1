<#
  tools/loop-runner.ps1 - NON-STOP session runner (Claude chat order 24-11). DISABLED BY DEFAULT.

  What it does when enabled: runs S1 -> S2 -> S3 loop prompts back to back through scripts/run-session.ps1
  (same market guard 09:00-15:40, per-session lock, usage-limit stop, HARD DENY list and runs.jsonl log),
  with a short gap between runs, instead of waiting for the 30-min Task Scheduler slots.

  It refuses to start (exit 3) unless ALL of these hold:
    1. locks\loop-runner.enabled exists                 (owner switch; create it to enable, rename it to disable)
    2. the workspace C:/Expiry-Friday-5x is trusted     (~/.claude.json hasTrustDialogAccepted = true)
    3. no other loop-runner is running                  (locks\loop-runner.lock, stale after 3 h)
  It stops at the end of the current run when locks\loop-runner.enabled disappears or locks\loop-runner.stop exists.
  It never deletes files (old locks are renamed), never restarts the bot, never pushes.

    powershell -NoProfile -ExecutionPolicy Bypass -File tools\loop-runner.ps1 [-GapSec 60] [-MaxRuns 0] [-DryRun]
#>
param([int]$GapSec = 60, [int]$MaxRuns = 0, [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Locks = Join-Path $Root 'locks'
$LogDir = Join-Path $Root 'logs\sessions'
New-Item -ItemType Directory -Force $Locks, $LogDir | Out-Null
$Log = Join-Path $LogDir 'loop-runner.log'
function Write-RunnerLog([string]$m) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m"; Add-Content -Path $Log -Value $l -Encoding utf8; Write-Output $l }

$Enabled = Join-Path $Locks 'loop-runner.enabled'
$StopF = Join-Path $Locks 'loop-runner.stop'
$LockF = Join-Path $Locks 'loop-runner.lock'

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

if (-not (Test-Path $Enabled)) { Write-RunnerLog 'REFUSED: disabled (locks\loop-runner.enabled missing). The 30-min scheduled loops stay as they are.'; exit 3 }
if (-not (Test-WorkspaceTrusted)) { Write-RunnerLog 'REFUSED: workspace C:\Expiry-Friday-5x not trusted yet (open claude.exe there once and accept the trust dialog).'; exit 3 }
if (Test-Path $LockF) {
  $age = (Get-Date) - (Get-Item $LockF).LastWriteTime
  if ($age.TotalHours -lt 3) { Write-RunnerLog "REFUSED: another runner holds the lock ($([int]$age.TotalMinutes) min old)."; exit 3 }
  Rename-Item $LockF ("loop-runner.lock.stale-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
Set-Content -Path $LockF -Value "pid=$PID started=$(Get-Date -Format s)" -Encoding utf8

$RunSession = Join-Path $Root 'scripts\run-session.ps1'
$Order = @(@{ S = 'S1'; P = 'S1-LOOP.md' }, @{ S = 'S2'; P = 'S2-LOOP.md' }, @{ S = 'S3'; P = 'S3-LOOP.md' })
$runs = 0
try {
  Write-RunnerLog "START pid=$PID gap=${GapSec}s maxRuns=$MaxRuns dryRun=$DryRun"
  while ($true) {
    foreach ($o in $Order) {
      if (-not (Test-Path $Enabled) -or (Test-Path $StopF)) { Write-RunnerLog 'STOP: switch off / stop file present.'; return }
      Set-Content -Path $LockF -Value "pid=$PID beat=$(Get-Date -Format s) next=$($o.S)" -Encoding utf8
      if ($DryRun) { Write-RunnerLog "DRYRUN would run $($o.S) $($o.P)"; $rc = 0 }
      else {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $RunSession $o.S $o.P -Task "EF5X-RUNNER-$($o.S)"
        $rc = $LASTEXITCODE
      }
      Write-RunnerLog "$($o.S) exit=$rc"
      $runs++
      if ($MaxRuns -gt 0 -and $runs -ge $MaxRuns) { Write-RunnerLog "STOP: MaxRuns $MaxRuns reached."; return }
      Start-Sleep -Seconds ([Math]::Max(5, $GapSec))
    }
  }
} finally {
  if (Test-Path $LockF) { Rename-Item $LockF ("loop-runner.lock.done-" + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
  Write-RunnerLog "END runs=$runs"
}
