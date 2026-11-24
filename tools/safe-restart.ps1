# safe-restart.ps1 - guarded bot restart (ORDER-20261125-0010 P1). ASCII only.
# Usage: safe-restart.ps1 -Reason "<text>" -Commit <sha> [-DryRun] [-Emergency] [-FromFlag]
# Guards run in order; each refusal writes a reason and exits 2. -DryRun changes nothing.
# Test hooks (env): SR_NOW=yyyy-MM-ddTHH:mm (IST wall clock), SR_HEALTH=ok|fail, SR_DIRTY=<a;b> (none = clean),
#                   SR_STATE=<path to restart-state json>, SR_HOLIDAYS=<path to holidays json>
param([string] $Reason = '', [string] $Commit = '', [switch] $DryRun, [switch] $Emergency, [switch] $FromFlag)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$StatePath = if ($env:SR_STATE) { $env:SR_STATE } else { Join-Path $Root 'data\restart-state.json' }
$HolPath = if ($env:SR_HOLIDAYS) { $env:SR_HOLIDAYS } else { Join-Path $Root 'config\market-holidays.json' }
$Outbox = Join-Path $Root 'reports\claude-chat\outbox'
$Hist = Join-Path $Root 'logs\restart-history.jsonl'
$rows = New-Object System.Collections.ArrayList
function Row($n, $res, $why) { [void]$rows.Add([pscustomobject]@{ Guard = $n; Result = $res; Why = $why }) }
function Finish($code, $msg) {
    $tag = if ($DryRun) { 'DRY-RUN ' } else { '' }
    Write-Output ("SAFE-RESTART " + $tag + "DECISION: " + $msg)
    $rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Output
    exit $code
}
function Refuse($n, $why) { Row $n 'REFUSE' $why; Finish 2 ("REFUSE " + $why) }

if ($FromFlag) {
    try {
        $f = Get-Content (Join-Path $Root 'locks\RESTART-REQUEST.json') -Raw | ConvertFrom-Json
        if (-not $Reason) { $Reason = [string]$f.reason }
        if (-not $Commit) { $Commit = [string]$f.commit }
    } catch {}
}
if (-not $Reason) { Refuse '1 input' 'no -Reason' }
Row '1 input' 'ok' ("reason='" + $Reason + "' commit='" + $Commit + "' emergency=" + [bool]$Emergency)

# clock (IST wall clock)
if ($env:SR_NOW) { $now = [datetime]::ParseExact($env:SR_NOW, 'yyyy-MM-ddTHH:mm', $null) }
else { $now = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([datetime]::UtcNow, 'India Standard Time') }
$day = $now.ToString('yyyy-MM-dd')
function HealthOk {
    if ($env:SR_HEALTH) { return ($env:SR_HEALTH -eq 'ok') }
    try { return ((Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200) } catch { return $false }
}

# 2 trading-day window 09:00-15:40
$hol = @()
try { $hol = @((Get-Content $HolPath -Raw | ConvertFrom-Json).holidays | ForEach-Object { $_.date }) } catch {}
$isHol = $hol -contains $day
$trading = (($now.DayOfWeek -ne 'Saturday') -and ($now.DayOfWeek -ne 'Sunday') -and (-not $isHol))
$mins = $now.Hour * 60 + $now.Minute
if ($trading -and $mins -ge 540 -and $mins -le 940) {
    if ($Emergency) {
        $fails = 0
        for ($i = 0; $i -lt 3; $i++) {
            if (-not (HealthOk)) { $fails++ }
            if ((-not $env:SR_HEALTH) -and $i -lt 2) { Start-Sleep -Seconds 20 }
        }
        if ($fails -lt 3) { Refuse '2 market window' 'trading day 09:00-15:40 and /api/health did not fail 3x in 60 s' }
        Row '2 market window' 'ok' 'emergency: health failed 3x'
    } else { Refuse '2 market window' 'trading day 09:00-15:40 IST (no -Emergency)' }
} else { Row '2 market window' 'ok' ("outside 09:00-15:40 trading day (holiday=" + $isHol + ")") }

# 3 rate limit: 1 planned restart / 60 min
$last = $null
try { $last = [datetime]((Get-Content $StatePath -Raw | ConvertFrom-Json).lastPlannedRestartIST) } catch {}
if ($last -and (($now - $last).TotalMinutes -lt 60)) { Refuse '3 rate limit' ("last planned restart " + $last + " (<60 min ago)") }
Row '3 rate limit' 'ok' 'no planned restart in the last 60 min'

# 4 runtime files must equal HEAD
if ($null -ne $env:SR_DIRTY) { $dirty = @($env:SR_DIRTY -split ';' | Where-Object { $_ -and $_ -ne 'none' }) }
else {
    $paths = @('server.js', 'oneside', 'dhan-auth.js', 'subscription-manager.js', 'rss-feeds', 'config')
    $lines = @(git status --porcelain -- $paths 2>$null)
    $skip = 'config/(ema-cross-watchlist|config-overrides|alerts-inbox)'
    $dirty = @($lines | ForEach-Object { ($_ -replace '^...', '').Trim() } | Where-Object { $_ -and ($_ -notmatch $skip) })
}
if ($dirty.Count -gt 0) { Refuse '4 runtime == HEAD' ('UNCOMMITTED: ' + ($dirty -join ', ')) }
Row '4 runtime == HEAD' 'ok' 'clean'

if ($DryRun) { Row '5-8 stop/start/verify/log' 'skipped' 'dry-run: nothing changed'; Finish 0 'ALLOW (dry-run, nothing changed)' }

# 5 pre-health, graceful stop. Windows: node gets no SIGTERM from plain taskkill (WM_CLOSE is ignored by a console-less
#   node), so the 20 s wait usually ends in FORCED - recorded honestly in the history row. server.js has SIGTERM/SIGINT
#   handlers (_gracefulShutdown) but there is NO shutdown HTTP endpoint.
$healthBefore = HealthOk
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'node(\.exe)?"?\s+server\.js(\s|$)' })
$oldPid = ($procs | ForEach-Object { $_.ProcessId }) -join ','
$forced = $false
foreach ($p in $procs) { & taskkill.exe /PID $p.ProcessId 2>$null | Out-Null }
$t0 = Get-Date
while ((((Get-Date) - $t0).TotalSeconds -lt 20) -and (@($procs | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }).Count -gt 0)) { Start-Sleep -Seconds 1 }
foreach ($p in $procs) { if (Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue) { $forced = $true; & taskkill.exe /F /PID $p.ProcessId | Out-Null } }

# 6 start + verify (<=90 s: OK + paper + token valid; only the valid flag is read, never the token value)
function Boot {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'start-bot.ps1') -Reason ("safe-restart: " + $Reason) | Out-Null
    $t = Get-Date
    while (((Get-Date) - $t).TotalSeconds -lt 90) {
        try {
            $h = (Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json
            if ($h.status -eq 'OK' -and $h.tradeMode -eq 'paper' -and $h.token.valid) { return $true }
        } catch {}
        Start-Sleep -Seconds 3
    }
    return $false
}
function ServerPids { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'node(\.exe)?"?\s+server\.js(\s|$)' } | ForEach-Object { $_.ProcessId }) }
$ok = Boot
if (-not $ok) {
    foreach ($id in (ServerPids)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
    $ok = Boot
}
$newPid = (ServerPids) -join ','
$result = 'OK'
if (-not $ok) {
    # 7 two failures: STOPPED + phone alert. The last-good-boot tag is only reported; nothing is checked out here.
    $result = 'STOPPED'
    try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3000/api/alerts-inbox' -ContentType 'application/json' -Body (@{ text = ("safe-restart FAILED twice: " + $Reason) } | ConvertTo-Json) -TimeoutSec 5 | Out-Null } catch {}
} else { try { & git tag -f last-good-boot HEAD 2>$null | Out-Null } catch {} }
# 8 logs
New-Item -ItemType Directory -Force -Path (Split-Path $Hist), $Outbox | Out-Null
(@{ time = $now.ToString('s'); reason = $Reason; commit = $Commit; oldPid = $oldPid; newPid = $newPid; result = $result; forced = $forced; healthBefore = $healthBefore } | ConvertTo-Json -Compress) | Add-Content $Hist
@{ lastPlannedRestartIST = $now.ToString('s') } | ConvertTo-Json | Set-Content $StatePath
("RESTART " + $now.ToString('s') + " result=" + $result + " forced=" + $forced + " old=" + $oldPid + " new=" + $newPid + " reason=" + $Reason + " commit=" + $Commit) | Set-Content (Join-Path $Outbox ("RESTART-" + $now.ToString('yyyyMMdd-HHmm') + '.md'))
if ($result -eq 'OK') { Finish 0 $result } else { Finish 3 $result }
