# tools\big-move-research-install.ps1 - registers the owner's big-move research job
# (2026-11-11: "key free che, extreme use"). Weekdays 16:30 IST, after the 15:40
# derivatives end, inside the market-closed window - 0 Dhan calls; the agent's
# evidence comes from the bot's own GET-only routes. Owner order 2026-11-11.
#
# Safety model (matches tools/daily-ai-research-install.ps1):
#   - the task runs tools\big-move-research.bat -> the Node runner;
#   - the runner skips weekends + exchange holidays itself (0 calls), is fail-closed
#     on bot-down / 404 / invalid key (one log line, Rs0, no retry, exits 0);
#   - MultipleInstances IgnoreNew + 20-minute limit (each arm is capped at 180s,
#     two arms sequential ~6 minutes worst case);
#   - paper/research only: NO order code, NO broker write, no bot restart.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File tools\big-move-research-install.ps1
#   powershell -ExecutionPolicy Bypass -File tools\big-move-research-install.ps1 -Uninstall
#   ... -Times '09:30,10:00,10:30,11:00,11:30,12:00,12:30,13:00,13:30,14:00,14:30,15:00,15:30,16:30'
#
# NON-STOP MODE (owner order 2026-11-11: "NON STOP SCANNER CHALU RAKH"):
#   every 30 minutes from 09:30 through 15:30 IST while the market is open,
#   plus the 16:30 post-close wrap-up. One weekly trigger per time. The runner
#   still skips weekends + exchange holidays (0 calls), IgnoreNew prevents a
#   slow run from stacking a duplicate, and the 20-minute limit bounds each run.
param([switch]$Uninstall, [string]$Times = '09:30,10:00,10:30,11:00,11:30,12:00,12:30,13:00,13:30,14:00,14:30,15:00,15:30,16:30')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Bat = Join-Path $Root 'tools\big-move-research.bat'
$Task = 'Expiry-Friday-5x BIG-MOVE-RESEARCH'

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $Task -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "removed scheduled task '$Task' (the runner files stay)"
    exit 0
}

if (-not (Test-Path $Bat)) { throw "missing $Bat" }
$weekday = Get-Date -Format 'yyyy-MM-dd'
$triggers = @()
foreach ($t in $Times.Split(',')) {
    $t = $t.Trim()
    if ($t -ne '') { $triggers += New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At ([datetime]::ParseExact("$weekday $t", 'yyyy-MM-dd HH:mm', $null)) }
}
if ($triggers.Count -eq 0) { throw "no valid times supplied" }
$action = New-ScheduledTaskAction -Execute $Bat -WorkingDirectory $Root
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
Register-ScheduledTask -TaskName $Task -Description "NON-STOP big-move F&O research: every 30 min 09:30-15:30 IST + 16:30 post-close, both arms, via the bot's read-only /api/ai-agent. Fail-closed: holiday/bot-down/bad-key each log one line and exit 0. Paper-only. Owner order 2026-11-11." -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
Write-Host "registered '$Task' - $($triggers.Count) triggers: " + ($Times.Split(',').Where({$_ -ne ''})) + " IST"
