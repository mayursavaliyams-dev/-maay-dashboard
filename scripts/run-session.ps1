<#
  run-session.ps1 - AUTO-START KIT runner (docs/246-AUTO-START-KIT.md)
  Usage:  run-session.cmd <S1|S2|S3> <promptfile> [timeoutMin] [-Task EF5X-...]
            [-WhatIfCommand] [-WhatIfSleepSec N] [-WhatIfOutput text]
            [-Now "yyyy-MM-dd HH:mm"] [-WaitScale 0.01] [-LogTag name|absolute-dir]

  One unattended `claude -p` run for one session. Times come from scripts\schedule.psd1
  (the same table setup-tasks.ps1 registers from); planned-run math is in scripts\kit-lib.ps1.
    0. USAGE LIMIT (scripts\kit-usage.js decide, state logs\sessions\usage-limit.json), policy =
       schedule.psd1 UsageLimitPolicy. 'retry' (DEFAULT since 2026-10-13, owner: unlimited usage):
       NOTHING is skipped - every scheduled slot tries Claude again; a run that hits the limit is
       recorded (usageLimited) and a NeverSkip row also writes its local summary.
       'skip' (old plan, switch only): limit active -> LOOP and ordinary fixed jobs are skipped (skippedReason usage-limit) until the
       reset time; NeverSkip rows (TOKEN 08:15, REPORT 17:00, PLAN 22:30) write a LOCAL summary
       instead (no Claude call, marked "usage-limited: local summary"). Limit hit < 24 h ago but
       already reset -> NeverSkip rows run Claude with a short cap (ShortRunMin).
    FIXED job (Kind=Fixed): PRIORITY. Lock locks\<Sx>.lock held -> wait (poll 20 s) up to 20 min;
      still held -> RUN ANYWAY with locks\<Sx>-fixed.lock.
    LOOP: skip if locks\<Sx>.lock or locks\<Sx>-fixed.lock is held (< StaleLockMin; older -> moved to
      locks\stale\). If a same-session fixed job is due within 45 min, the hard stop is (due - 2 min).
    -> claude -p "<prompt + unattended rules + hard stop>" --permission-mode dontAsk
         [--disallowedTools "Bash(git push:*)"] --output-format text  < NUL
       stdout+stderr -> logs\sessions\<Sx>-<yyyyMMdd-HHmm>.log
    -> usage-limit detection on the log (kit-usage.js detect; reset time parsed, else next day 00:05)
    -> one JSON line in logs\sessions\runs.jsonl (also for skipped and local runs)
    -> own lock removed.
  Test switches (never needed in production):
    -WhatIfCommand  replaces claude with `cmd /c echo DRYRUN` (plus an optional real-seconds sleep).
    -Now            simulated start clock. With -Now, logs, runs.jsonl, usage state and locks go to
                    logs\sessions\<LogTag or sim-<today>>\ (or LogTag itself if it is an absolute path);
                    real locks and team files are never touched.
    -WaitScale      real seconds per simulated second for every wait/cap/lock age (0.01: 20 min = 12 s).
  Never prints environment variables or secrets. ASCII only (Windows PowerShell 5.1 reads .ps1 as ANSI).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('S1', 'S2', 'S3')][string]$Session,
  [Parameter(Mandatory = $true, Position = 1)][string]$Prompt,
  [Parameter(Position = 2)][double]$TimeoutMin = 0,
  [string]$Task = '',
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
. (Join-Path $PSScriptRoot 'kit-lib.ps1')
Set-KitConsoleUtf8
if ($WaitScale -le 0) { $WaitScale = 1 }

# ---- schedule table (shared with setup-tasks.ps1) ----
$sched = Import-KitSchedule $PSScriptRoot

# ---- clock: real, or simulated (-Now) with -WaitScale ----
$t0Real = Get-Date
$isSim = [bool]$Now
if ($isSim) { $t0Sim = [datetime]::ParseExact($Now, 'yyyy-MM-dd HH:mm', [System.Globalization.CultureInfo]::InvariantCulture) } else { $t0Sim = $t0Real }
function Get-SimNow { return $t0Sim.AddSeconds(((Get-Date) - $t0Real).TotalSeconds / $WaitScale) }
function Get-SimAgeMin([string]$path) { return ((Get-Date) - (Get-Item -LiteralPath $path).LastWriteTime).TotalMinutes / $WaitScale }
function Get-Iso([datetime]$d) { return $d.ToString('yyyy-MM-ddTHH:mm:ss') }

$logDir = Join-Path $repo 'logs\sessions'
$lockDir = Join-Path $repo 'locks'
if ($isSim) {
  if (-not $LogTag) { $LogTag = 'sim-' + $t0Real.ToString('yyyy-MM-dd') }
  if ([System.IO.Path]::IsPathRooted($LogTag)) { $logDir = $LogTag } else { $logDir = Join-Path $logDir $LogTag }
  $lockDir = Join-Path $logDir 'locks'
}
$staleDir = Join-Path $lockDir 'stale'
foreach ($d in @($logDir, $lockDir, $staleDir)) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }

$utf8 = New-Object System.Text.UTF8Encoding($false)   # no BOM: runs.jsonl must stay JSON-per-line clean
$schedLog = Join-Path $logDir 'run-session.log'
# run-session.log and runs.jsonl are SHARED by every session: two runs starting the same second (S2-PART + S3-PART at
# 16:50 on 2026-10-13) collided on the file lock and the exception failed the S2 run before claude started (exit 1).
# A shared append now retries for ~3 s and, if it still cannot write, warns and goes on: logging never fails a run.
function Add-SharedText([string]$path, [string]$text) {
  for ($i = 0; $i -lt 30; $i++) {
    try { [System.IO.File]::AppendAllText($path, $text, $utf8); return $true }
    catch [System.IO.IOException] { Start-Sleep -Milliseconds (50 + (Get-Random -Maximum 100)) }
  }
  Write-Host ('WARN could not append to {0} after 30 tries (file busy) - line kept on the console only' -f $path)
  return $false
}
function Write-SchedLog([string]$msg) {
  $line = '{0} | {1} | {2} | {3}' -f (Get-SimNow).ToString('yyyy-MM-dd HH:mm:ss'), $Session, $Prompt, $msg
  $null = Add-SharedText $schedLog ($line + "`r`n")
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
$row = Find-KitRow $sched $Task $Session $promptLeaf (Get-SimNow)
$isFixed = [bool]($row -and $row.Kind -eq 'Fixed')
$neverSkip = [bool]($row -and $row.NeverSkip)
$localJob = $(if ($row -and $row.LocalJob) { [string]$row.LocalJob } else { '' })
$taskName = $(if ($row) { [string]$row.Name } elseif ($Task) { $Task } else { $null })
if ($TimeoutMin -le 0) { $TimeoutMin = $(if ($row -and $row.TimeoutMin) { [double]$row.TimeoutMin } else { [double]$sched.DefaultTimeoutMin }) }
# a cap below 1 min only kills a run before claude (or a dry-run echo) has even started: the 2026-10-13
# 01:38 S3 "exit 124" was a dry run given 0.1 min (6 s). Floor it at 1 min.
if ($TimeoutMin -lt 1) { Write-SchedLog ('timeoutMin {0} is below 1 min - raised to 1 (a smaller cap only produces a false exit 124)' -f $TimeoutMin); $TimeoutMin = 1 }

# ---- run record (runs.jsonl), written for every outcome incl. skips ----
$queued = Get-SimNow
$rec = [ordered]@{
  session = $Session; task = $taskName; prompt = $promptLeaf; mode = 'claude'; queued = (Get-Iso $queued)
  start = $null; end = $null; exitCode = $null; timedOut = $false; usageLimited = $false; resetAt = $null
  skipped = $false; skippedReason = $null; fixedJob = $isFixed; neverSkip = $neverSkip; waitedSec = 0
  capped = $false; cappedFor = $null; deadline = $null; ranAnyway = $false; lock = $null; localSummary = $null
  whatIf = [bool]$WhatIfCommand; sim = $isSim; log = $null
}
function Write-RunRecord {
  if (-not $rec.end) { $rec.end = Get-Iso (Get-SimNow) }
  $null = Add-SharedText (Join-Path $logDir 'runs.jsonl') (($rec | ConvertTo-Json -Compress) + "`n")
}
function Exit-Skip([string]$reason, [string]$msg) {
  Write-SchedLog $msg
  $rec.skipped = $true; $rec.skippedReason = $reason; $rec.mode = 'skip'; $rec.exitCode = 0
  Write-RunRecord
  exit 0
}
# local summary without Claude (NeverSkip rows while usage-limited); returns $true on success
function Invoke-LocalSummary([string]$why) {
  if (-not $localJob) { return $false }
  $a = @('local', '--dir', $logDir, '--job', $localJob, '--now', (Get-Iso (Get-SimNow)))
  if ($isSim) { $a += @('--sim', '1') }
  $r = Invoke-KitUsage $PSScriptRoot $a
  if ($r -and $r.ok) {
    $rec.localSummary = $r.file
    $teamFiles = $(if (@($r.wrote).Count) { @($r.wrote) -join ', ' } else { 'none' })
    Write-SchedLog ('usage-limited: local summary ({0}) -> {1}; team files: {2}' -f $why, $r.file, $teamFiles)
    return $true
  }
  Write-SchedLog ('ERROR local summary failed ({0})' -f $(if ($r) { $r.error } else { 'kit-usage.js unavailable' }))
  return $false
}

$marketNote = ''; $runDir = $repo
$runnerNote = $(if ($env:EF5X_RUNNER -eq '1') { ' RUNNER MODE (non-stop runner, the queue is never empty): pick in order (1) owner answers / MAILBOX requests to you, (2) your highest-priority open TODO of ANY priority (P1, P2 or P3) whose dependencies are met, (3) the next not-done step for your session (S1 backend, S2 UI, S3 backtest) in vendor/oneside-kit/MASTER-PROMPT.md - record it as a TODO (MAILBOX to S1 if you do not own TASKS.md). Start it and make real progress (small steps, tests, commit). A P2/P3 TODO is NOT a reason to stop. Only when every item is blocked or waiting on the market/owner/another session, put the exact line RUNNER: NO TODO on its own as the last line of your reply.' } else { '' })
# ---- market guard (owner 2026-11-24 "run all night"): no LOOP run 09:00-15:40 IST on an NSE trading day ----
# Fixed jobs are not affected. A weekday NSE holiday (config/market-holidays.json via market-calendar.js) runs all day.
if (-not $isFixed -and -not $isSim) {
  $nowG = Get-SimNow
  $hmG = $nowG.Hour * 100 + $nowG.Minute
  $wdG = [int]$nowG.DayOfWeek
  if ($wdG -ge 1 -and $wdG -le 5 -and $hmG -ge 900 -and $hmG -lt 1540) {
    $holG = $false
    try { & node -e "process.exit(require('./market-calendar').isHoliday(process.argv[1]) ? 0 : 3)" $nowG.ToString('yyyy-MM-dd') | Out-Null; $holG = ($LASTEXITCODE -eq 0) } catch { $holG = $false }
    if (-not $holG) {
      # RUNNER MODE (tools/loop-runner.ps1 sets EF5X_RUNNER=1; Claude chat 24-11 10:45): S1 stays blocked, S3 may run
      # backtest/offline work, S2 may run only inside its own git worktree on branch s2-market (no merge, no restart).
      # The 30-min scheduled loops (no EF5X_RUNNER) keep the full block.
      if ($env:EF5X_RUNNER -eq '1' -and $Session -eq 'S3') {
        $marketNote = ' MARKET OPEN (NSE trading day 09:00-15:40): backtest / offline work only - no server.js or config change, no bot restart, no live Dhan calls outside the S3 budget.'
      } elseif ($env:EF5X_RUNNER -eq '1' -and $Session -eq 'S2') {
        $wt = Join-Path (Split-Path -Parent $repo) 'Expiry-Friday-5x.worktreess2-market'
        if (-not (Test-Path -LiteralPath (Join-Path $wt '.git'))) {
          & git -C $repo show-ref --verify --quiet refs/heads/s2-market
          if ($LASTEXITCODE -eq 0) { & git -C $repo worktree add $wt s2-market | Out-Null } else { & git -C $repo worktree add -b s2-market $wt HEAD | Out-Null }
        }
        if (-not (Test-Path -LiteralPath (Join-Path $wt '.git'))) { Exit-Skip 'market-guard' ('skip: S2 market-hours worktree {0} could not be created' -f $wt) }
        $runDir = $wt
        $marketNote = (' MARKET OPEN (NSE trading day 09:00-15:40): you are in the git worktree {0} on branch s2-market. Edit and commit ONLY there; no merge, no push, no bot restart; do not touch files under {1}. The prompt file is {2}.' -f $wt, $repo, (Join-Path $repo $promptRel))
      } else { Exit-Skip 'market-guard' ('skip: market guard 09:00-15:40 on an NSE trading day ({0})' -f $nowG.ToString('yyyy-MM-dd HH:mm')) }
    }
  }
}

# ---- 0. usage limit ----
$shortNote = ''
$policy = $(if ([string]$sched.UsageLimitPolicy -ieq 'skip') { 'skip' } else { 'retry' })
$dec = Invoke-KitUsage $PSScriptRoot @('decide', '--dir', $logDir, '--now', (Get-Iso (Get-SimNow)), '--never-skip', ([int]$neverSkip).ToString(), '--policy', $policy)
if ($null -eq $dec) {
  Write-SchedLog 'WARN kit-usage.js decide unavailable - running without the usage-limit check'
} elseif ($dec.action -eq 'skip') {
  $rec.resetAt = $dec.until
  Exit-Skip 'usage-limit' ('skip: Claude usage limit active until {0} ({1} run)' -f $dec.until, $(if ($isFixed) { 'fixed' } else { 'loop' }))
} elseif ($dec.action -eq 'local') {
  $rec.mode = 'local'; $rec.usageLimited = $true; $rec.resetAt = $dec.until
  $rec.start = Get-Iso (Get-SimNow)
  $ok = Invoke-LocalSummary ('limit active until {0}' -f $dec.until)
  $rec.exitCode = $(if ($ok) { 0 } else { 1 })
  Write-RunRecord
  Write-SchedLog ('end mode=local exitCode={0}' -f $rec.exitCode)
  exit $rec.exitCode
} elseif ($dec.retry) {
  Write-SchedLog ('retry: Claude usage limit was reported until {0} - trying again now (policy retry; nothing skipped)' -f $dec.until)
} elseif ($dec.shortRun) {
  $TimeoutMin = [Math]::Min($TimeoutMin, [double]$sched.ShortRunMin)
  $shortNote = ' Claude usage was limited earlier today: keep this run short - write only the required output, no extra work.'
  Write-SchedLog ('short run: usage limit hit at {0} (now reset) - cap {1} min' -f $dec.lastLimitAt, $TimeoutMin)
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
function Get-NextFixed([datetime]$at) {
  $best = $null
  foreach ($t in $sched.Tasks) {
    if ($t.Kind -ne 'Fixed' -or $t.Session -ne $Session) { continue }
    $due = Get-KitNextRun $t $at
    if ($due -and ($null -eq $best -or $due -lt $best.Due)) { $best = @{ Due = $due; Job = ($t.Prompt -replace '\.md$', '') } }
  }
  return $best
}
$start = Get-SimNow
$rec.start = Get-Iso $start
$capMin = $TimeoutMin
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
      $rec.capped = $true; $rec.cappedFor = $nf.Job; $rec.deadline = $deadline.ToString('HH:mm')
      Write-SchedLog ('cap: capped for {0} at {1} ({2:N1} min; {0} due {3})' -f $nf.Job, $deadline.ToString('HH:mm'), $capMin, $nf.Due.ToString('HH:mm'))
    }
  }
  if (-not $rec.capped) {
    $nxt = $(if ($nf) { '{0} at {1}, {2:N0} min away' -f $nf.Job, $nf.Due.ToString('ddd HH:mm'), $toMin } else { 'none' })
    Write-SchedLog ('cap: normal {0} min (next {1} fixed job: {2})' -f $TimeoutMin, $Session, $nxt)
  }
}
# every run is told its hard stop (the process tree is killed then) and the unattended rules
$hardStop = $start.AddMinutes($capMin)
$wrap = $hardStop.AddMinutes(-[double]$sched.WrapUpMin)
$wrapTxt = $(if ($wrap -le $start) { 'now' } else { $wrap.ToString('HH:mm') })
$stopNote = (' Hard stop at {0} (the process is killed then). At {1} stop starting new work: finish the current step, run tests, commit own files, update PROGRESS, then end.' -f $hardStop.ToString('HH:mm'), $wrapTxt)
$unattended = ' Unattended run: never ask a question or wait for an answer - nobody will reply; take the safe default or write an APPROVALS row and go on. Never start background jobs, session timers, crons, loops, servers or watchers; run every command in the foreground in pieces that finish before the hard stop.'

$exitCode = $null; $timedOut = $false; $usageLimited = $false
$runLog = $null
try {
  $stamp = $start.ToString('yyyyMMdd-HHmm')
  $runLog = Join-Path $logDir ('{0}-{1}.log' -f $Session, $stamp)
  $n = 2
  while (Test-Path -LiteralPath $runLog) { $runLog = Join-Path $logDir ('{0}-{1}-{2}.log' -f $Session, $stamp, $n); $n++ }
  $rec.log = Split-Path -Leaf $runLog

  $promptText = ('Read {0} and follow it exactly.{1}{2}{3}{4}{5}' -f $promptRel, $stopNote, $shortNote, $unattended, $marketNote, $runnerNote)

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
    # claude: EF5X_CLAUDE (full path) -> claude.cmd / claude.exe on PATH -> the newest VS Code extension's own
    # native binary (2026-11-24 new PC: Claude Code is installed + logged in only as the VS Code extension)
    $claude = $null
    if ($env:EF5X_CLAUDE -and (Test-Path -LiteralPath $env:EF5X_CLAUDE)) { $claude = $env:EF5X_CLAUDE }
    if (-not $claude) { $gc = Get-Command 'claude.cmd' -ErrorAction SilentlyContinue; if ($gc) { $claude = $gc.Source } }
    if (-not $claude) { $gc = Get-Command 'claude.exe' -ErrorAction SilentlyContinue; if ($gc) { $claude = $gc.Source } }
    if (-not $claude) {
      $extRoot = Join-Path $env:USERPROFILE '.vscode\extensions'
      $claude = @(Get-ChildItem -LiteralPath $extRoot -Directory -Filter 'anthropic.claude-code-*' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | ForEach-Object { Join-Path $_.FullName 'resources\native-binary\claude.exe' } |
        Where-Object { Test-Path -LiteralPath $_ }) | Select-Object -First 1
    }
    if (-not $claude) { $claude = 'C:\Program Files\nodejs\claude.cmd' }
    # acceptEdits (owner 2026-11-24): file edits are accepted; any other tool must be on the allow list
    # (.claude/settings.json); --permission-prompts none: anything that would still prompt is denied at once
    # (in -p mode nobody can answer). HARD DENY (also in .claude/settings.json): .env, the Dhan token store and
    # token minting, recursive deletes, broker order endpoints, git push (except the 21:00 push gate).
    # AskUserQuestion / CronCreate off: an unattended run can neither wait for an answer nor leave a timer.
    $args2 = @('-p', ('"{0}"' -f $promptText), '--permission-mode', 'acceptEdits', '--permission-prompts', 'none')
    $deny = @('"AskUserQuestion"', '"CronCreate"', '"Read(**/.env)"', '"Read(**/.env.*)"', '"Edit(**/.env)"', '"Edit(**/.env*)"',
      '"Read(**/dhan-token.json)"', '"Edit(**/dhan-token.json)"', '"Bash(*.env*)"', '"PowerShell(*.env*)"', '"Bash(*dhan-token.json*)"', '"PowerShell(*dhan-token.json*)"',
      '"Bash(rm -rf:*)"', '"Bash(rm -r:*)"', '"Bash(rm -fr:*)"', '"Bash(git clean:*)"', '"Bash(git reset --hard:*)"',
      '"PowerShell(Remove-Item:*)"', '"WebFetch(domain:auth.dhan.co)"')
    if (-not $isPushGate) { $deny = @('"Bash(git push:*)"', '"PowerShell(git push:*)"') + $deny }
    $args2 += @('--disallowedTools') + $deny
    $args2 += @('--output-format', 'text')
    $inner = '"{0}" {1}' -f $claude, ($args2 -join ' ')
    $shown = 'claude ' + ($args2 -join ' ')
  }

  $header = @(
    ('# session={0} task={1} prompt={2} start={3} timeoutMin={4:N1} hardStop={5} capped={6} fixedJob={7} neverSkip={8} waitedSec={9} ranAnyway={10} pushAllowed={11} whatIf={12} sim={13}' -f $Session, $taskName, $promptRel, $start.ToString('s'), $capMin, $hardStop.ToString('HH:mm'), $rec.capped, $isFixed, $neverSkip, $rec.waitedSec, $rec.ranAnyway, $isPushGate, [bool]$WhatIfCommand, $isSim),
    ('# prompt-text: {0}' -f $promptText),
    ('# command: {0} < NUL' -f $shown),
    ''
  ) -join "`r`n"
  [System.IO.File]::WriteAllText($runLog, $header, $utf8)
  Write-SchedLog ('start -> {0} (hard stop {1})' -f (Split-Path -Leaf $runLog), $hardStop.ToString('HH:mm'))

  # /s /c "..." strips only the outer quotes; stdin from NUL so -p never waits for input
  $cmdArgs = '/d /s /c " {0} < NUL >> "{1}" 2>&1 "' -f $inner, $runLog
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdArgs -WorkingDirectory $runDir -NoNewWindow -PassThru
  $null = $p.Handle   # cache the handle so ExitCode is readable after exit
  $ms = [int][Math]::Max(1000 * $WaitScale, [Math]::Ceiling($capMin * 60 * 1000 * $WaitScale))
  if (-not $p.WaitForExit($ms)) {
    $timedOut = $true
  # the run's own lock name: scripts/shared-snapshot.js (21:00) counts every OTHER held lock (owner rule 2026-10-15)
  $env:EF5X_OWN_LOCK = $(if ($myLock) { Split-Path -Leaf $myLock } else { '' })
    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
    $p.WaitForExit(15000) | Out-Null
    $exitCode = 124
    if ($rec.capped) { Write-SchedLog ('hard stop: capped for {0} at {1} - process tree killed' -f $rec.cappedFor, $rec.deadline) }
    else { Write-SchedLog ('timeout after {0:N1} min - process tree killed' -f $capMin) }
  } else {
    $p.WaitForExit()
    $exitCode = $p.ExitCode
  }

  # ---- usage-limit detection (kit-usage.js: Claude CLI wording, reset time parsed, else next day 00:05) ----
  $det = Invoke-KitUsage $PSScriptRoot @('detect', '--dir', $logDir, '--log', $runLog, '--exit', [string]$exitCode, '--now', (Get-Iso (Get-SimNow)), '--session', $Session, '--prompt', $promptLeaf, '--task', [string]$taskName)
  if ($null -eq $det) { Write-SchedLog 'WARN kit-usage.js detect unavailable - usage limit not checked' }
  elseif ($det.limited) {
    $usageLimited = $true; $rec.resetAt = $det.resetAt
    Write-SchedLog ('usage limit detected ({0}) - reset {1} ({2}); policy {3}: {4}' -f $det.message, $det.resetAt, $det.resetSource, $policy, $(if ($policy -eq 'skip') { 'LOOP runs skipped until then; TOKEN/REPORT/PLAN write local summaries' } else { 'the next scheduled slot tries again' }))
    if ($neverSkip) { if (Invoke-LocalSummary 'this run hit the limit') { $rec.mode = 'claude+local' } }
  }
} catch {
  Write-SchedLog ('ERROR ' + $_.Exception.Message)
  if ($null -eq $exitCode) { $exitCode = 1 }
} finally {
  $end = Get-SimNow
  if ($runLog -and (Test-Path -LiteralPath $runLog)) {
    [System.IO.File]::AppendAllText($runLog, ("`r`n# end={0} exitCode={1} timedOut={2} usageLimited={3}`r`n" -f $end.ToString('s'), $exitCode, $timedOut, $usageLimited), $utf8)
  }
  $rec.end = Get-Iso $end
  $rec.exitCode = $exitCode; $rec.timedOut = $timedOut; $rec.usageLimited = $usageLimited
  Write-RunRecord
  # remove only OUR lock (the script's own temp file)
  try {
    if ($myLock -and (Test-Path -LiteralPath $myLock) -and ((Get-Content -LiteralPath $myLock -Raw) -match ('pid={0} ' -f $PID))) { Remove-Item -LiteralPath $myLock -Force }
  } catch { }
  Write-SchedLog ('end exitCode={0} timedOut={1} capped={2} usageLimited={3}' -f $exitCode, $timedOut, $rec.capped, $usageLimited)
}
if ($null -eq $exitCode) { $exitCode = 1 }
exit $exitCode
