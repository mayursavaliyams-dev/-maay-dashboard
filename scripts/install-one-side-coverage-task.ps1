param([switch]$Install)
# Default prints the plan only. -Install registers the task. An existing task of this name is never overwritten.
# Remove later (owner only):  Unregister-ScheduledTask -TaskName 'Claude-One-Side-Coverage'
$ErrorActionPreference = 'Stop'
$OsTask = 'Claude-One-Side-Coverage'
$OsDesc = 'One-side tracking scoreboard v1: weekdays 09:14 IST, one process, one snapshot after every closed 3-minute candle until 15:33; asks the local bot only; no Dhan, no orders, no bot restart.'
$OsRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$OsLauncher = Join-Path $OsRoot 'scripts\run-one-side-coverage.ps1'
$OsWorker = Join-Path $OsRoot 'tools\one-side-coverage.js'
foreach ($OsNeed in @($OsLauncher, $OsWorker)) { if (-not (Test-Path -LiteralPath $OsNeed -PathType Leaf)) { throw ('Missing: ' + $OsNeed) } }
if ((Get-TimeZone).Id -ne 'India Standard Time') { throw 'Task needs Windows India Standard Time; the computer timezone was not changed' }
$OsUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$OsPs = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$OsArgs = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $OsLauncher + '"'
$OsHave = @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object { $_.TaskName -eq $OsTask })
if ($OsHave.Count -ge 1) {
    [pscustomobject]@{ ok = $true; task = $OsTask; status = 'ALREADY_EXISTS'; changed = $false; state = [string]$OsHave[0].State } | ConvertTo-Json -Compress
    exit 0
}
if (-not $Install) {
    [pscustomobject]@{ ok = $true; task = $OsTask; status = 'PLAN_ONLY'; changed = $false; schedule = 'Mon-Fri 09:14 IST, loops every 3 min to 15:33'; user = $OsUser; root = $OsRoot; installFlag = '-Install' } | ConvertTo-Json -Compress
    exit 0
}
$OsAction = New-ScheduledTaskAction -Execute $OsPs -Argument $OsArgs -WorkingDirectory $OsRoot
$OsTrigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At ([DateTime]::Today.AddHours(9).AddMinutes(14))
# StartWhenAvailable: a start missed at 09:14 (PC off / logged out) runs when possible; the loop then joins at the next candle.
$OsSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 7)
$OsPrincipal = New-ScheduledTaskPrincipal -UserId $OsUser -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $OsTask -Description $OsDesc -Action $OsAction -Trigger $OsTrigger -Settings $OsSettings -Principal $OsPrincipal | Out-Null
$OsNow = Get-ScheduledTask -TaskName $OsTask
[pscustomobject]@{ ok = $true; task = $OsTask; status = 'INSTALLED'; changed = $true; schedule = 'Mon-Fri 09:14 IST, loops every 3 min to 15:33'; state = [string]$OsNow.State; nextRun = [string](Get-ScheduledTaskInfo -TaskName $OsTask).NextRunTime } | ConvertTo-Json -Compress
