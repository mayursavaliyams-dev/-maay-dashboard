# tools\daily-ai-research-install.ps1 - registers the daily AI research runner as a
# Windows scheduled task: weekdays 16:15 IST (after the 15:40 derivatives end, inside
# the market-closed window - 0 Dhan calls, broker lane free). Owner order 2026-11-03.
#
# Safety model (matches tools/results-watch-install.ps1's discipline):
#   - the task runs tools\daily-ai-research.bat, which invokes the Node runner;
#   - the runner itself is fail-closed: holiday -> skip, bot down -> log line,
#     invalid key -> "KEY_INVALID, nothing billed", no retry loop, exits 0;
#   - MultipleInstances IgnoreNew: an already-running run is never duplicated;
#   - 20-minute execution limit (the agent call itself is capped at 90 s + 5 s socket);
#   - paper/research only: NO order code, NO broker write, no restart of the bot.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File tools\daily-ai-research-install.ps1
#   powershell -ExecutionPolicy Bypass -File tools\daily-ai-research-install.ps1 -Uninstall
#   ... -Time '16:15'   # owner may move the hour; keep it >= 15:50 IST (restart-safety
#                      # window: session open 09:15 - post-trade end 15:40)
param([switch]$Uninstall, [string]$Time = '16:15')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Bat = Join-Path $Root 'tools\daily-ai-research.bat'
$Task = 'Expiry-Friday-5x DAILY-AI-RESEARCH'

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $Task -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "removed scheduled task '$Task' (the runner files stay)"
    exit 0
}

if (-not (Test-Path $Bat)) { throw "missing $Bat" }
# The runner skips holidays itself, but the trigger stays weekdays-only - a Saturday
# run would be wasted and is not what was ordered.
$weekday = Get-Date -Format 'yyyy-MM-dd'
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At ([datetime]::ParseExact("$weekday $Time", 'yyyy-MM-dd HH:mm', $null))
$action = New-ScheduledTaskAction -Execute $Bat -WorkingDirectory $Root
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
Register-ScheduledTask -TaskName $Task -Description "Daily post-close Claude research recap via the running bot's /api/ai-agent (read-only, paper). Fail-closed: holiday/bot-down/bad-key each log one line and exit 0. Owner order 2026-11-03." -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "registered '$Task' - weekdays $Time IST. Test now: schtasks /Run /TN `"$Task`""
