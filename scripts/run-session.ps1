<#
  run-session.ps1 - AUTO-START KIT runner (docs/246-AUTO-START-KIT.md)
  Usage:  run-session.cmd <S1|S2|S3> <promptfile> [timeoutMin=45]
            [-WhatIfCommand] [-WhatIfSleepSec N] [-WhatIfOutput text]
            [-Now "yyyy-MM-dd HH:mm"] [-WaitScale 0.01] [-LogTag name]

  One unattended `claude -p` run for one session. Times come from scripts\schedule.psd1
  (the same table setup-tasks.ps1 registers from).
    FIXED job (Kind=Fixed in schedule.psd1, e.g. S1-TOKEN-0815-CHECK): PRIORITY.
      Lock locks\<Sx>.lock held -> wait (poll 20 s) up to 20 min; still held -> RUN ANYWAY with
      locks\<Sx>-fixed.lock. Never skipped, not throttled.
    LOOP (anything else): skip if locks\<Sx>.lock or locks\<Sx>-fixed.lock is held (< 60 min old;
      older -> moved to locks\stale\). If a same-session fixed job is due within 45 min, the hard
      stop is (due - 2 min): the prompt tells the agent, and the process tree is killed then.
    -> usage-limit throttle for S2/S3 loops (even hours only while usage-limited.flag < 24 h old)
    -> claude -p ... --permission-mode dontAsk [--disallowedTools "Bash(git push:*)"] --output-format text
       stdout+stderr -> logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log
    -> one JSON line in logs\sessions\runs.jsonl (also for skipped runs)
    -> own lock removed.
  Test switches (never needed in production):
    -WhatIfCommand  replaces claude with `cmd /c echo DRYRUN` (plus an optional real-seconds sleep).
    -Now            simulated start clock for priority/cap computation and log times. With -Now, logs,
                    runs.jsonl and locks go to logs\sessions\<LogTag or sim-<today>>\ (real locks untouched).
    -WaitScale      real seconds per simulated second for every wait/cap/lock age (0.01: 20 min = 12 s).
  Never prints environment variables or secrets. ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('S1', 'S2', 'S3')][string]$Session,
  [Parameter(Mandatory = $true, Position = 1)][string]$Prompt,
  [Parameter(Position = 2)][double]$TimeoutMin = 0,
  [switch]$WhatIfCommand,
  [int]$WhatIfSleepSec = 0,
  [string]$WhatIfOutput = '',
  [string]$Now = '',
  [double]$WaitScale = 1,
  [string]$LogTag = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo
if ($WaitScale -le 0) { $WaitScale = 1 }

# ---- schedule table (shared with setup-tasks.ps1) ----
$sched = Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'schedule.psd1')
if ($TimeoutMin -le 0) { $TimeoutMin = [double]$sched.DefaultTimeoutMin }

# ---- clock: real, or simulated (-Now) with -WaitScale ----
$t0Real = Get-Date
$isSim = [bool]$Now
if ($isSim) { $t0Sim = [datetime]::ParseExact($Now, 'yyyy-MM-dd HH:mm', [System.Globalization.CultureInfo]::InvariantCulture) } else { $t0Sim = $t0Real }
function Get-SimNow { return $t0Sim.AddSeconds(((Get-Date) - $t0Real).TotalSeconds / $WaitScale) }
function Get-SimAgeMin([string]$path) { return ((Get-Date) - (Get-Item -LiteralPath $path).LastWriteTime).TotalMinutes / $WaitScale }

$logDir = Join-Path $repo 'logs\sessions'
$lockDir = Join-Path $repo 'locks'
if ($isSim) {
  if (-not $LogTag) { $LogTag = 'sim-' + $t0Real.ToString('yyyy-MM-dd') }
  $logDir = Join-Path $logDir $LogTag
  $lockDir = Join-Path $logDir 'locks'
}
$staleDir = Join-Path $lockDir 'stale'
foreach ($d in @($logDir, $lockDir, $staleDir)) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }

$utf8 = New-Object System.Text.UTF8Encoding($false)   # no BOM: runs.jsonl must stay JSON-per-line clean
$schedLog = Join-Path $logDir 'run-session.log'
function Write-SchedLog([string]$msg) {
  $line = '{0} | {1} | {2} | {3}' -f (Get-SimNow).ToString('yyyy-MM-dd HH:mm:ss'), $Session, $Prompt, $msg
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
$isFixed = [bool](@($sched.Tasks | Where-Object { $_.Kind -eq 'Fixed' -and $_.Prompt -ieq $promptLeaf }).Count)

# ---- run record (runs.jsonl), written for every outcome incl. skips ----
$queued = Get-SimNow
$rec = [ordered]@{
  session = $Session; prompt = $promptLeaf; queued = $queued.ToString('yyyy-MM-ddTHH:mm:ss')
  start = $null; end = $null; exitCode = $null; timedOut = $false; usageLimited = $false
  fixedJob = $isFixed; waitedSec = 0; skipped = $false; skipReason = $null
  capped = $false; cappedFor = $null; deadline = $null; ranAnyway = $false; lock = $null
  whatIf = [bool]$WhatIfCommand; sim = $isSim; log = $null
}
function Write-RunRecord {
  if (-not $rec.end) { $rec.end = (Get-SimNow).ToString('yyyy-MM-ddTHH:mm:ss') }
  [System.IO.File]::AppendAllText((Join-Path $logDir 'runs.jsonl'), (($rec | ConvertTo-Json -Compress) + "`n"), $utf8)
}
function Exit-Skip([string]$reason, [string]$msg) {
  Write-SchedLog $msg
  $rec.skipped = $true; $rec.skipReason = $reason; $rec.exitCode = 0
  Write-RunRecord
  exit 0
}

# ---- usage-limit throttle: S2/S3 LOOPS only on even hours while the flag is < 24 h old ----
$flag = Join-Path $logDir 'usage-limited.flag'
if (-not $isFixed -and ($Session -eq 'S2' -or $Session -eq 'S3') -and (Test-Path -LiteralPath $flag)) {
  $flagAgeH = ((Get-Date) - (Get-Item -LiteralPath $flag).LastWriteTime).TotalHours
  if ($flagAgeH -lt 24 -and ((Get-SimNow).Hour % 2) -ne 0) {
    Exit-Skip 'throttle' ('skip: throttled to every 2 h - usage limit (flag {0:N1} h old)' -f $flagAgeH)
  }
}

# ---- locks ----
$lock = Join-Path $lockDir ($Session + '.lock')
$fixedLock = Join-Path $lockDir ($Session + '-fixed.lock')
function Move-IfStale([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  $age = Get-SimAgeMin $path
  if ($age -lt [double]$sched.StaleLockMin) { return }
  $dest = Join-Path $staleDir ('{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), (Split-Path -Leaf $path))
  try { Move-Item -LiteralPath $path -Destination $dest; Write-SchedLog ('stale lock ({0:N0} min old) moved to {1}' -f $age, $dest) } catch { }
}
function Lock-Holder([string]$path) {
  try { return ((Get-Content -LiteralPath $path -Raw) -replace '\s+', ' ').Trim() } catch { return '?' }
}
function Try-Lock([string]$path) {
  try {
    # CreateNew = atomic: if two starters race, only one gets the lock
    $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
    $bytes = $utf8.GetBytes(('pid={0} start={1} prompt={2}' -f $PID, (Get-SimNow).ToString('s'), $promptRel))
    $fs.Write($bytes, 0, $bytes.Length); $fs.Close()
    return $true
  } catch { return $false }
}

$myLock = $null
if (-not $isFixed) {
  Move-IfStale $lock; Move-IfStale $fixedLock
  if (Test-Path -LiteralPath $fixedLock) { Exit-Skip 'lock' ('skip (fixed job running) - {0}' -f (Lock-Holder $fixedLock)) }
  if (Test-Path -LiteralPath $lock) { Exit-Skip 'lock' ('skip (already running) - lock {0:N0} min old' -f (Get-SimAgeMin $lock)) }
  if (Try-Lock $lock) { $myLock = $lock } else { Exit-Skip 'lock' 'skip (already running) - lost the lock race' }
} else {
  $limitReal = [double]$sched.LockWaitMin * 60 * $WaitScale
  $pollMs = [int][Math]::Max(50, [double]$sched.LockPollSec * 1000 * $WaitScale)
  $w0 = Get-Date; $announced = $false
  while ($true) {
    Move-IfStale $lock
    if (-not (Test-Path -LiteralPath $lock) -and (Try-Lock $lock)) { $myLock = $lock; break }
    if (((Get-Date) - $w0).TotalSeconds -ge $limitReal) { break }
    if (-not $announced) {
      Write-SchedLog ('fixed job: lock held ({0}) - waiting up to {1} min, poll {2} s' -f (Lock-Holder $lock), $sched.LockWaitMin, $sched.LockPollSec)
      $announced = $true
    }
    Start-Sleep -Milliseconds $pollMs
  }
  $rec.waitedSec = [int][Math]::Round(((Get-Date) - $w0).TotalSeconds / $WaitScale)
  if ($myLock) {
    if ($announced) { Write-SchedLog ('waited {0} s for lock' -f $rec.waitedSec) }
  } else {
    Write-SchedLog ('lock still held after {0} min - running anyway (waited {1} s; lock {2}-fixed.lock)' -f $sched.LockWaitMin, $rec.waitedSec, $Session)
    $rec.ranAnyway = $true
    Move-IfStale $fixedLock
    if (Try-Lock $fixedLock) { $myLock = $fixedLock }
    else {
      $alt = Join-Path $lockDir ('{0}-fixed-{1}.lock' -f $Session, $PID)
      if (Try-Lock $alt) { $myLock = $alt }
      Write-SchedLog ('{0}-fixed.lock also held - using {1}' -f $Session, (Split-Path -Leaf $alt))
    }
  }
}
$rec.lock = $(if ($myLock) { Split-Path -Leaf $myLock } else { $null })

# ---- loop cap: stop before the next same-session fixed job ----
function Test-Day($days, [datetime]$day) {
  if ($days -is [string] -and $days -ieq 'Daily') { return $true }
  return (@($days) -contains $day.DayOfWeek.ToString())
}
function Get-NextFixed([datetime]$at) {
  $best = $null
  foreach ($t in $sched.Tasks) {
    if ($t.Kind -ne 'Fixed' -or $t.Session -ne $Session) { continue }
    foreach ($dOff in 0, 1) {
      $day = $at.Date.AddDays($dOff)
      if (-not (Test-Day $t.Days $day)) { continue }
      $hm = $t.At.Split(':')
      $due = $day.AddHours([int]$hm[0]).AddMinutes([int]$hm[1])
      if ($due -le $at) { continue }
      if ($null -eq $best -or $due -lt $best.Due) { $best = @{ Due = $due; Job = ($t.Prompt -replace '\.md$', '') } }
    }
  }
  return $best
}
$start = Get-SimNow
$rec.start = $start.ToString('yyyy-MM-ddTHH:mm:ss')
$capMin = $TimeoutMin
$stopNote = ''
if (-not $isFixed) {
  $nf = Get-NextFixed $start
  $toMin = $(if ($nf) { ($nf.Due - $start).TotalMinutes } else { 1e9 })
  if ($nf -and $toMin -le [double]$sched.CapLookaheadMin) {
    $deadline = $nf.Due.AddMinutes(-[double]$sched.CapMarginMin)
    $left = ($deadline - $start).TotalMinutes
    if ($left -lt 1) {
      if ($myLock) { try { Remove-Item -LiteralPath $myLock -Force } catch { } }
      Exit-Skip 'fixed-due' ('skip: {0} due at {1} - no time before its hard stop {2}' -f $nf.Job, $nf.Due.ToString('HH:mm'), $deadline.ToString('HH:mm'))
    }
    if ($left -lt $capMin) {
      $capMin = $left
      $wrap = $deadline.AddMinutes(-[double]$sched.WrapUpMin)
      $wrapTxt = $(if ($wrap -le $start) { 'now' } else { $wrap.ToString('HH:mm') })
      $rec.capped = $true; $rec.cappedFor = $nf.Job; $rec.deadline = $deadline.ToString('HH:mm')
      $stopNote = (' Hard stop at {0}. At {1} stop starting new work: finish the current step, run tests, commit own files, update PROGRESS, then end.' -f $deadline.ToString('HH:mm'), $wrapTxt)
      Write-SchedLog ('cap: capped for {0} at {1} ({2:N1} min; {0} due {3}; wrap-up from {4})' -f $nf.Job, $deadline.ToString('HH:mm'), $capMin, $nf.Due.ToString('HH:mm'), $wrapTxt)
    }
  }
  if (-not $rec.capped) {
    $nxt = $(if ($nf) { '{0} at {1}, {2:N0} min away' -f $nf.Job, $nf.Due.ToString('ddd HH:mm'), $toMin } else { 'none' })
    Write-SchedLog ('cap: normal {0} min (next {1} fixed job: {2})' -f $TimeoutMin, $Session, $nxt)
  }
}

$exitCode = $null; $timedOut = $false; $usageLimited = $false
$runLog = $null
try {
  $stamp = $start.ToString('yyyyMMdd-HHmm')
  $runLog = Join-Path $logDir ('{0}-{1}.log' -f $Session, $stamp)
  $n = 2
  while (Test-Path -LiteralPath $runLog) { $runLog = Join-Path $logDir ('{0}-{1}-{2}.log' -f $Session, $stamp, $n); $n++ }
  $rec.log = Split-Path -Leaf $runLog

  $promptText = ('Read {0} and follow it exactly.{1}' -f $promptRel, $stopNote)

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
    $args2 = @('-p', ('"{0}"' -f $promptText), '--permission-mode', 'dontAsk')
    if (-not $isPushGate) { $args2 += @('--disallowedTools', '"Bash(git push:*)"') }
    $args2 += @('--output-format', 'text')
    $inner = '"{0}" {1}' -f $claude, ($args2 -join ' ')
    $shown = 'claude ' + ($args2 -join ' ')
  }

  $header = @(
    ('# session={0} prompt={1} start={2} timeoutMin={3:N1} capped={4} fixedJob={5} waitedSec={6} ranAnyway={7} pushAllowed={8} whatIf={9} sim={10}' -f $Session, $promptRel, $start.ToString('s'), $capMin, $rec.capped, $isFixed, $rec.waitedSec, $rec.ranAnyway, $isPushGate, [bool]$WhatIfCommand, $isSim),
    ('# prompt-text: {0}' -f $promptText),
    ('# command: {0}' -f $shown),
    ''
  ) -join "`r`n"
  [System.IO.File]::WriteAllText($runLog, $header, $utf8)
  Write-SchedLog ('start -> {0}' -f (Split-Path -Leaf $runLog))

  # /s /c "..." strips only the outer quotes; stdin from NUL so -p never waits for input
  $cmdArgs = '/d /s /c " {0} < NUL >> "{1}" 2>&1 "' -f $inner, $runLog
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdArgs -WorkingDirectory $repo -NoNewWindow -PassThru
  $null = $p.Handle   # cache the handle so ExitCode is readable after exit
  $ms = [int][Math]::Max(1000 * $WaitScale, [Math]::Ceiling($capMin * 60 * 1000 * $WaitScale))
  if (-not $p.WaitForExit($ms)) {
    $timedOut = $true
    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
    $p.WaitForExit(15000) | Out-Null
    $exitCode = 124
    if ($rec.capped) { Write-SchedLog ('hard stop: capped for {0} at {1} - process tree killed' -f $rec.cappedFor, $rec.deadline) }
    else { Write-SchedLog ('timeout after {0} min - process tree killed' -f $TimeoutMin) }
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
    [System.IO.File]::WriteAllText($flag, ('usage-limited at {0} by {1} ({2})' -f (Get-SimNow).ToString('s'), $Session, (Split-Path -Leaf $runLog)), $utf8)
    Write-SchedLog 'usage limit detected - wrote usage-limited.flag; S2/S3 throttled to every 2 h for 24 h'
  }
} catch {
  Write-SchedLog ('ERROR ' + $_.Exception.Message)
  if ($null -eq $exitCode) { $exitCode = 1 }
} finally {
  $end = Get-SimNow
  if ($runLog -and (Test-Path -LiteralPath $runLog)) {
    [System.IO.File]::AppendAllText($runLog, ("`r`n# end={0} exitCode={1} timedOut={2} usageLimited={3}`r`n" -f $end.ToString('s'), $exitCode, $timedOut, $usageLimited), $utf8)
  }
  $rec.end = $end.ToString('yyyy-MM-ddTHH:mm:ss')
  $rec.exitCode = $exitCode; $rec.timedOut = $timedOut; $rec.usageLimited = $usageLimited
  Write-RunRecord
  # remove only OUR lock (the script's own temp file)
  try {
    if ($myLock -and (Test-Path -LiteralPath $myLock) -and ((Get-Content -LiteralPath $myLock -Raw) -match ('pid={0} ' -f $PID))) { Remove-Item -LiteralPath $myLock -Force }
  } catch { }
  Write-SchedLog ('end exitCode={0} timedOut={1} capped={2}' -f $exitCode, $timedOut, $rec.capped)
}
if ($null -eq $exitCode) { $exitCode = 1 }
exit $exitCode
