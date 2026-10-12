<#
  run-session.ps1 - AUTO-START KIT runner (docs/246-AUTO-START-KIT.md)
  Usage:  run-session.cmd <S1|S2|S3> <promptfile> [timeoutMin=45] [-WhatIfCommand] [-WhatIfSleepSec N]

  One unattended `claude -p` run for one session:
    lock (locks\<Sx>.lock, skip if < 60 min old, move to locks\stale\ if older)
    -> usage-limit throttle for S2/S3 (even hours only while logs\sessions\usage-limited.flag < 24 h old)
    -> claude -p ... --permission-mode dontAsk [--disallowedTools "Bash(git push:*)"] --output-format text
       stdout+stderr -> logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log
    -> process-tree kill after <timeoutMin>
    -> one JSON line in logs\sessions\runs.jsonl
    -> own lock removed.
  -WhatIfCommand replaces claude with `cmd /c echo DRYRUN` (plus an optional sleep) for static testing.
  Never prints environment variables or secrets. ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('S1', 'S2', 'S3')][string]$Session,
  [Parameter(Mandatory = $true, Position = 1)][string]$Prompt,
  [Parameter(Position = 2)][double]$TimeoutMin = 45,
  [switch]$WhatIfCommand,
  [int]$WhatIfSleepSec = 0,
  [string]$WhatIfOutput = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo

$logDir   = Join-Path $repo 'logs\sessions'
$lockDir  = Join-Path $repo 'locks'
$staleDir = Join-Path $lockDir 'stale'
foreach ($d in @($logDir, $lockDir, $staleDir)) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }

$utf8 = New-Object System.Text.UTF8Encoding($false)   # no BOM: runs.jsonl must stay JSON-per-line clean
$schedLog = Join-Path $logDir 'run-session.log'
function Write-SchedLog([string]$msg) {
  $line = '{0} | {1} | {2} | {3}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Session, $Prompt, $msg
  [System.IO.File]::AppendAllText($schedLog, $line + "`r`n", $utf8)
  Write-Host $line
}

# ---- resolve the prompt file (accepts "S1-LOOP.md" or "prompts/S1-LOOP.md") ----
$promptRel = $Prompt -replace '\\', '/'
if (-not (Test-Path -LiteralPath (Join-Path $repo $promptRel))) {
  $alt = 'prompts/' + (Split-Path -Leaf $promptRel)
  if (Test-Path -LiteralPath (Join-Path $repo $alt)) { $promptRel = $alt }
  else { Write-SchedLog "ERROR prompt file not found"; exit 2 }
}
$promptLeaf = Split-Path -Leaf $promptRel
$isPushGate = ($promptLeaf -ieq 'S1-PUSHGATE-2100.md')

# ---- usage-limit throttle: S2/S3 only on even hours while the flag is < 24 h old ----
$flag = Join-Path $logDir 'usage-limited.flag'
if (($Session -eq 'S2' -or $Session -eq 'S3') -and (Test-Path -LiteralPath $flag)) {
  $flagAgeH = ((Get-Date) - (Get-Item -LiteralPath $flag).LastWriteTime).TotalHours
  if ($flagAgeH -lt 24 -and ((Get-Date).Hour % 2) -ne 0) {
    Write-SchedLog ('skip: throttled to every 2 h - usage limit (flag {0:N1} h old)' -f $flagAgeH)
    exit 0
  }
}

# ---- lock ----
$lock = Join-Path $lockDir ($Session + '.lock')
if (Test-Path -LiteralPath $lock) {
  $ageMin = ((Get-Date) - (Get-Item -LiteralPath $lock).LastWriteTime).TotalMinutes
  if ($ageMin -lt 60) {
    Write-SchedLog ('skip (already running) - lock {0:N0} min old' -f $ageMin)
    exit 0
  }
  $dest = Join-Path $staleDir ('{0}-{1}.lock' -f $Session, (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Move-Item -LiteralPath $lock -Destination $dest
  Write-SchedLog ('stale lock ({0:N0} min old) moved to {1}' -f $ageMin, $dest)
}
$start = Get-Date
try {
  # CreateNew = atomic: if two starters race, only one gets the lock
  $fs = [System.IO.File]::Open($lock, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
  $bytes = $utf8.GetBytes(('pid={0} start={1} prompt={2}' -f $PID, $start.ToString('s'), $promptRel))
  $fs.Write($bytes, 0, $bytes.Length); $fs.Close()
} catch {
  Write-SchedLog 'skip (already running) - lost the lock race'
  exit 0
}

$exitCode = $null; $timedOut = $false; $usageLimited = $false
$runLog = $null
try {
  $stamp = $start.ToString('yyyyMMdd-HHmm')
  $runLog = Join-Path $logDir ('{0}-{1}.log' -f $Session, $stamp)
  $n = 2
  while (Test-Path -LiteralPath $runLog) { $runLog = Join-Path $logDir ('{0}-{1}-{2}.log' -f $Session, $stamp, $n); $n++ }

  # ---- the command ----
  if ($WhatIfCommand) {
    $text = 'DRYRUN'
    if ($WhatIfOutput) { $text = 'DRYRUN ' + ($WhatIfOutput -replace '[&|<>^"%]', '') }
    $inner = 'cmd /c "echo {0}' -f $text
    if ($WhatIfSleepSec -gt 0) { $inner += (' & ping -n {0} 127.0.0.1 >NUL' -f ($WhatIfSleepSec + 1)) }
    if ($WhatIfOutput -match 'EXIT1') { $inner += ' & exit /b 1' }
    $inner += '"'
    $shown = $inner
  } else {
    $claude = $null
    $gc = Get-Command 'claude.cmd' -ErrorAction SilentlyContinue
    if ($gc) { $claude = $gc.Source } else { $claude = 'C:\Program Files\nodejs\claude.cmd' }
    $args2 = @('-p', ('"Read {0} and follow it exactly."' -f $promptRel), '--permission-mode', 'dontAsk')
    if (-not $isPushGate) { $args2 += @('--disallowedTools', '"Bash(git push:*)"') }
    $args2 += @('--output-format', 'text')
    $inner = '"{0}" {1}' -f $claude, ($args2 -join ' ')
    $shown = 'claude ' + ($args2 -join ' ')
  }

  $header = @(
    ('# session={0} prompt={1} start={2} timeoutMin={3} pushAllowed={4} whatIf={5}' -f $Session, $promptRel, $start.ToString('s'), $TimeoutMin, $isPushGate, [bool]$WhatIfCommand),
    ('# command: {0}' -f $shown),
    ''
  ) -join "`r`n"
  [System.IO.File]::WriteAllText($runLog, $header, $utf8)
  Write-SchedLog ('start -> {0}' -f (Split-Path -Leaf $runLog))

  # /s /c "..." strips only the outer quotes; stdin from NUL so -p never waits for input
  $cmdArgs = '/d /s /c " {0} < NUL >> "{1}" 2>&1 "' -f $inner, $runLog
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdArgs -WorkingDirectory $repo -NoNewWindow -PassThru
  $null = $p.Handle   # cache the handle so ExitCode is readable after exit
  $ms = [int][Math]::Ceiling($TimeoutMin * 60 * 1000)
  if (-not $p.WaitForExit($ms)) {
    $timedOut = $true
    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
    $p.WaitForExit(15000) | Out-Null
    $exitCode = 124
    Write-SchedLog ('timeout after {0} min - process tree killed' -f $TimeoutMin)
  } else {
    $p.WaitForExit()
    $exitCode = $p.ExitCode
  }

  # ---- usage / rate-limit detection (Claude CLI message), only on a failed or very short run ----
  $lines = @(Get-Content -LiteralPath $runLog -ErrorAction SilentlyContinue)
  $tail = ($lines | Select-Object -Last 30) -join "`n"
  $pattern = '(?i)(usage limit|limit reached|hit your .{0,40}limit|rate_limit_error|limit will reset|resets at \d)'
  if ($tail -match $pattern -and ($exitCode -ne 0 -or $lines.Count -lt 40)) {
    $usageLimited = $true
    [System.IO.File]::WriteAllText($flag, ('usage-limited at {0} by {1} ({2})' -f (Get-Date).ToString('s'), $Session, (Split-Path -Leaf $runLog)), $utf8)
    Write-SchedLog 'usage limit detected - wrote usage-limited.flag; S2/S3 throttled to every 2 h for 24 h'
  }
} catch {
  Write-SchedLog ('ERROR ' + $_.Exception.Message)
  if ($null -eq $exitCode) { $exitCode = 1 }
} finally {
  $end = Get-Date
  if ($runLog -and (Test-Path -LiteralPath $runLog)) {
    [System.IO.File]::AppendAllText($runLog, ("`r`n# end={0} exitCode={1} timedOut={2} usageLimited={3}`r`n" -f $end.ToString('s'), $exitCode, $timedOut, $usageLimited), $utf8)
  }
  $rec = [ordered]@{
    session  = $Session
    prompt   = $promptLeaf
    start    = $start.ToString('yyyy-MM-ddTHH:mm:ss')
    end      = $end.ToString('yyyy-MM-ddTHH:mm:ss')
    exitCode = $exitCode
    timedOut = $timedOut
    usageLimited = $usageLimited
    whatIf   = [bool]$WhatIfCommand
    log      = $(if ($runLog) { Split-Path -Leaf $runLog } else { $null })
  }
  [System.IO.File]::AppendAllText((Join-Path $logDir 'runs.jsonl'), (($rec | ConvertTo-Json -Compress) + "`n"), $utf8)
  # remove only OUR lock (the script's own temp file)
  try {
    if ((Test-Path -LiteralPath $lock) -and ((Get-Content -LiteralPath $lock -Raw) -match ('pid={0} ' -f $PID))) { Remove-Item -LiteralPath $lock -Force }
  } catch { }
  Write-SchedLog ('end exitCode={0} timedOut={1}' -f $exitCode, $timedOut)
}
if ($null -eq $exitCode) { $exitCode = 1 }
exit $exitCode
