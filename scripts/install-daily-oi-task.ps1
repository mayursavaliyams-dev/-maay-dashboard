# Installs the daily OI archive scheduled task (research-only, 16:10 IST).
# Runs tools/daily-oi-archive.js --all; writes only under data/daily-oi-archive/.
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Ps1 = Join-Path $Root 'scripts\run-daily-oi-archive.ps1'
if (-not (Test-Path -LiteralPath $Ps1)) { throw "launcher missing: $Ps1" }
$Exe = 'powershell.exe'
$Arg = "-NoProfile -ExecutionPolicy Bypass -File `"$Ps1`""
$Task = 'Claude-Daily-OI-Archive'
if ($DryRun) {
    [pscustomobject]@{ mode = 'DRY_RUN'; root = $Root; task = $Task; executable = $Exe; arguments = $Arg; script = $Ps1 } | ConvertTo-Json -Compress
    exit 0
}
$Action = New-ScheduledTaskAction -Execute $Exe -Argument $Arg
$Trigger = New-ScheduledTaskTrigger -Daily -At '16:10PM'
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
if (Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $Task -Confirm:$false
}
Register-ScheduledTask -TaskName $Task -Action $Action -Trigger $Trigger -Settings $Settings -Description 'Research-only daily OI digest; writes data/daily-oi-archive/ only' | Out-Null
Get-ScheduledTask -TaskName $Task | Select-Object TaskName,State,@{n='NextRun';e={( (Get-ScheduledTask -TaskName $Task).NextRunTime ).ToString() }} | Format-List
Write-Host "Installed $Task (daily 16:10). Verify: schtasks /query /tn $Task"
