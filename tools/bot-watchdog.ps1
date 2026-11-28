# Bot watchdog - run by Windows Task Scheduler every 5 minutes, 24x7.
#
# Owner, 2026-09-29: the PC stays on 24x7; if the bot stops (power cut, Windows update,
# crash) it must come back by itself.
#
# WHAT IT DOES
#   1. If the owner stopped the bot today with STOP.bat (data\bot-stopped-by-owner.flag
#      written today) it does nothing. The flag only counts on the day it was written,
#      so the next day the watchdog works again. START.bat removes the flag.
#   2. If the server answers /api/ops/health, all is well (miss count reset).
#   3. If it does not answer, nothing holds port 3000 and no server.js process runs, on TWO checks in a row (5 minutes apart - never in the middle
#      of a normal restart, which takes about 10 seconds), it runs start-bot.bat, the
#      same guarded launcher the logon and 08:50 tasks use (it starts only what is
#      missing, so it can never start a second server).
#   A server process that is running but not answering is only LOGGED, never killed:
#   killing a busy server is a decision for the owner.
#
# Decisions go to data\logs\watchdog.log. No broker, no orders, no tokens.
# ASCII ONLY (Windows PowerShell reads a .ps1 without a BOM as ANSI).

$ErrorActionPreference = 'Continue'
$Root = 'C:\Users\Admin\Downloads\Expiry-Friday-5x'
Set-Location $Root
$LogDir = Join-Path $Root 'data\logs'
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }
$Log = Join-Path $LogDir 'watchdog.log'
$State = Join-Path $Root 'data\watchdog-state.json'
$Flag = Join-Path $Root 'data\bot-stopped-by-owner.flag'
function Say([string] $m) { Add-Content -Path $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) }

if (Test-Path $Flag) {
    if ((Get-Item $Flag).LastWriteTime.Date -eq (Get-Date).Date) { Say 'paused: owner stopped the bot today (STOP.bat)'; exit 0 }
}

$misses = 0
try { $misses = [int]((Get-Content $State -Raw | ConvertFrom-Json).misses) } catch { $misses = 0 }

# 1. does the server answer? (works whoever started it - user, logon task or the 08:50
#    SYSTEM task, whose command line a normal user cannot read)
$ok = $false
try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/ops/health' -UseBasicParsing -TimeoutSec 20; $ok = ($r.StatusCode -eq 200) } catch { $ok = $false }
if ($ok) { '{"misses":0}' | Set-Content -Path $State; exit 0 }

# 2. not answering: is something still holding port 3000, or a server.js process there?
$listening = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
           Where-Object { $_.CommandLine -and ($_.CommandLine -match 'node(\.exe)?"?\s+server\.js(\s|$)') })
if ($listening.Count -gt 0 -or $procs.Count -gt 0) {
    Say ('server is running (port 3000 listening: ' + ($listening.Count -gt 0) + ', server.js pids: ' + (($procs | ForEach-Object { $_.ProcessId }) -join ', ') + ') but /api/ops/health did not answer - left alone')
    '{"misses":0}' | Set-Content -Path $State
    exit 0
}

$misses++
if ($misses -lt 2) {
    Say ('no server.js process (check ' + $misses + ' of 2) - will start it on the next check if still missing')
    ('{"misses":' + $misses + '}') | Set-Content -Path $State
    exit 0
}

Say 'no server.js process on 2 checks in a row - running start-bot.bat'
'{"misses":0}' | Set-Content -Path $State
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('"' + (Join-Path $Root 'start-bot.bat') + '"') -WorkingDirectory $Root -WindowStyle Minimized | Out-Null
exit 0
