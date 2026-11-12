param([switch]$Install)
# Default prints the plan only. -Install registers the task. An existing task of this name is never overwritten.
# Remove later (owner only):  Unregister-ScheduledTask -TaskName 'Claude-Event-DB-Daily'
$ErrorActionPreference = 'Stop'
$EvTask = 'Claude-Event-DB-Daily'
$EvDesc = 'F&O event database daily refresh v1: NSE public bhavcopy, local import, 3/5-day study, page snapshot, backup; 19:30 IST; no orders, no bot restart.'
$EvRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$EvLauncher = Join-Path $EvRoot 'scripts\run-event-db-daily.ps1'
$EvWorker = Join-Path $EvRoot 'tools\event-db-daily.js'
foreach ($EvNeed in @($EvLauncher, $EvWorker)) { if (-not (Test-Path -LiteralPath $EvNeed -PathType Leaf)) { throw ('Missing: ' + $EvNeed) } }
if ((Get-TimeZone).Id -ne 'India Standard Time') { throw 'Task needs Windows India Standard Time; the computer timezone was not changed' }
$EvUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$EvPs = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$EvArgs = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $EvLauncher + '"'
$EvHave = @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object { $_.TaskName -eq $EvTask })
if ($EvHave.Count -ge 1) {
    [pscustomobject]@{ ok = $true; task = $EvTask; status = 'ALREADY_EXISTS'; changed = $false; state = [string]$EvHave[0].State } | ConvertTo-Json -Compress
    exit 0
}
if (-not $Install) {
    [pscustomobject]@{ ok = $true; task = $EvTask; status = 'PLAN_ONLY'; changed = $false; schedule = '19:30 IST daily'; user = $EvUser; root = $EvRoot; installFlag = '-Install' } | ConvertTo-Json -Compress
    exit 0
}
$EvAction = New-ScheduledTaskAction -Execute $EvPs -Argument $EvArgs -WorkingDirectory $EvRoot
$EvTrigger = New-ScheduledTaskTrigger -Daily -At ([DateTime]::Today.AddHours(19).AddMinutes(30))
$EvSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
$EvPrincipal = New-ScheduledTaskPrincipal -UserId $EvUser -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $EvTask -Description $EvDesc -Action $EvAction -Trigger $EvTrigger -Settings $EvSettings -Principal $EvPrincipal | Out-Null
$EvNow = Get-ScheduledTask -TaskName $EvTask
[pscustomobject]@{ ok = $true; task = $EvTask; status = 'INSTALLED'; changed = $true; schedule = '19:30 IST daily'; state = [string]$EvNow.State; nextRun = [string](Get-ScheduledTaskInfo -TaskName $EvTask).NextRunTime } | ConvertTo-Json -Compress
