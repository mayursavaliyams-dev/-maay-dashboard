# Bot watchdog - run by Windows Task Scheduler every minute, 24x7 (task Antigravity-Bot-Watchdog).
#
# Owner decision 2026-11-23 23:19 IST: "watchdog (restart if /api/health fails 2x in 60 s)".
# Replaces the 2026-09-29 version (5-minute checks, an unanswering server was only logged).
#
# WHAT IT DOES (one run = at most ~60 s)
#   1. Owner stop flag (data\bot-stopped-by-owner.flag written TODAY) -> do nothing.
#   2. GET /api/health. 200 -> done.
#   3. Not 200 -> wait 30 s, ask again. 200 -> logged as a single miss, done.
#   4. Two misses inside 60 s:
#        - no server.js process         -> start-bot.ps1 -Reason "watchdog: ..."
#        - server.js running, no answer -> stop ONLY that server.js pid, then start-bot.ps1
#          (owner decision 23-11; helpers are left alone - the launcher skips running ones)
#   5. Never more than one restart per 10 minutes (no restart loop while a slow boot warms up).
#
# Every decision -> data\logs\watchdog.log. Every restart carries its reason into the launcher
# banner, which boot-reasons.js copies into data\logs\boot-reasons.jsonl (field launcherBanner.reason).
# No broker, no orders, no tokens. ASCII ONLY (Windows PowerShell reads a .ps1 without a BOM as ANSI).

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$LogDir = Join-Path $Root 'data\logs'
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }
$Log = Join-Path $LogDir 'watchdog.log'
$State = Join-Path $Root 'data\watchdog-state.json'
$Flag = Join-Path $Root 'data\bot-stopped-by-owner.flag'
function Say([string] $m) { Add-Content -Path $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) }
function Ask() {
    try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 20; return ($r.StatusCode -eq 200) }
    catch { return $false }
}

if (Test-Path $Flag) {
    if ((Get-Item $Flag).LastWriteTime.Date -eq (Get-Date).Date) { exit 0 }   # owner stop: silent, it runs every minute
}

if (Ask) { exit 0 }
Start-Sleep -Seconds 30
if (Ask) { Say '/api/health missed once, answered 30 s later - no action'; exit 0 }

# two misses inside 60 s
$last = 0
try { $last = [double]((Get-Content $State -Raw | ConvertFrom-Json).lastRestartEpoch) } catch { $last = 0 }
$nowEpoch = [double][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
if ($nowEpoch - $last -lt 600) { Say ('/api/health failed twice in 60 s but a restart was made ' + [int]($nowEpoch - $last) + ' s ago - waiting (max 1 restart / 10 min)'); exit 0 }

$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
           Where-Object { $_.CommandLine -and ($_.CommandLine -match 'node(\.exe)?"?\s+server\.js(\s|$)') })
if ($procs.Count -gt 0) {
    $ids = ($procs | ForEach-Object { $_.ProcessId }) -join ', '
    $reason = "watchdog: /api/health failed 2x in 60 s, server.js pid $ids not answering - stopped and restarted"
    Say $reason
    foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { Say ('could not stop pid ' + $p.ProcessId + ': ' + $_.Exception.Message) } }
    Start-Sleep -Seconds 5
} else {
    $reason = 'watchdog: /api/health failed 2x in 60 s and no server.js process - started'
    Say $reason
}
('{"lastRestartEpoch":' + $nowEpoch + '}') | Set-Content -Path $State
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'start-bot.ps1') -Reason $reason | Out-Null
exit 0
