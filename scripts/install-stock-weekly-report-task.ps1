param([switch]$Install)
# Default is a read-only plan. Root installs only after reviewing the worker/tests.
# No existing task is overwritten; other bot tasks and processes are untouched.
$ErrorActionPreference = 'Stop'
$WeeklyTaskName = 'Codex-Stock-Weekly-Backtest'
$WeeklyTaskDescription = 'Codex stock weekly report v1; offline latest five completed regular NSE sessions; 18:30 IST; no orders or bot restart.'
$WeeklyRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$WeeklyLauncher = Join-Path $WeeklyRoot 'scripts\run-stock-weekly-report.ps1'
$WeeklyWorker = Join-Path $WeeklyRoot 'tools\stock-weekly-report.js'
foreach ($WeeklyRequired in @($WeeklyLauncher, $WeeklyWorker)) {
    if (-not (Test-Path -LiteralPath $WeeklyRequired -PathType Leaf)) { throw ('Required report artifact is missing: ' + $WeeklyRequired) }
}
$WeeklyZone = Get-TimeZone
if ($WeeklyZone.Id -ne 'India Standard Time') { throw 'Task requires Windows India Standard Time; no computer timezone was changed' }
$WeeklyIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$WeeklyUser = $WeeklyIdentity.Name
$WeeklySid = $WeeklyIdentity.User.Value
$WeeklyPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$WeeklyArguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $WeeklyLauncher + '"'
$WeeklyExisting = @(Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object { $_.TaskName -eq $WeeklyTaskName })
if ($WeeklyExisting.Count -gt 1) { throw 'Task inventory is ambiguous; no task was changed' }
if ($WeeklyExisting.Count -eq 1) { $WeeklyExisting = $WeeklyExisting[0] } else { $WeeklyExisting = $null }
if ($WeeklyExisting) {
    $WeeklyActions = @($WeeklyExisting.Actions)
    $WeeklyTriggers = @($WeeklyExisting.Triggers)
    $WeeklyMatches = $WeeklyExisting.Description -eq $WeeklyTaskDescription -and
        $WeeklyActions.Count -eq 1 -and $WeeklyTriggers.Count -eq 1
    if ($WeeklyMatches) {
        try {
            # Windows can serialize the 18:30 local trigger as 13:00Z. Compare
            # the actual India wall clock, not the serialized offset/time text.
            $WeeklyBoundaryIst = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTimeOffset]::Parse($WeeklyTriggers[0].StartBoundary), 'India Standard Time')
            # Scheduler may normalize DOMAIN\user to a bare local username.
            # Resolve the account to a SID; never equate names by suffix alone.
            if ([string]$WeeklyExisting.Principal.UserId -match '^S-1-') {
                $WeeklyPrincipalSid = [Security.Principal.SecurityIdentifier]::new([string]$WeeklyExisting.Principal.UserId).Value
            } else {
                $WeeklyPrincipalSid = [Security.Principal.NTAccount]::new([string]$WeeklyExisting.Principal.UserId).Translate([Security.Principal.SecurityIdentifier]).Value
            }
            $WeeklyMatches = $WeeklyActions[0].Execute -ieq $WeeklyPowerShell -and
                $WeeklyActions[0].Arguments -ceq $WeeklyArguments -and
                $WeeklyActions[0].WorkingDirectory -ieq $WeeklyRoot -and
                $WeeklyTriggers[0].CimClass.CimClassName -eq 'MSFT_TaskDailyTrigger' -and
                $WeeklyTriggers[0].DaysInterval -eq 1 -and
                ($WeeklyBoundaryIst.TimeOfDay -eq [TimeSpan]::FromMinutes(1110)) -and
                [string]::IsNullOrEmpty($WeeklyTriggers[0].EndBoundary) -and
                [string]::IsNullOrEmpty($WeeklyTriggers[0].Repetition.Interval) -and
                @('', 'PT0S') -contains [string]$WeeklyTriggers[0].RandomDelay -and
                $WeeklyTriggers[0].Enabled -eq $true -and
                $WeeklyPrincipalSid -eq $WeeklySid -and
                @('Interactive', '3') -contains [string]$WeeklyExisting.Principal.LogonType -and
                @('Limited', '0') -contains [string]$WeeklyExisting.Principal.RunLevel -and
                @('IgnoreNew', '2') -contains [string]$WeeklyExisting.Settings.MultipleInstances -and
                [Xml.XmlConvert]::ToTimeSpan($WeeklyExisting.Settings.ExecutionTimeLimit) -eq [TimeSpan]::FromMinutes(45) -and
                $WeeklyExisting.Settings.StartWhenAvailable -eq $true -and
                $WeeklyExisting.Settings.Enabled -eq $true
        } catch { $WeeklyMatches = $false }
    }
    if (-not $WeeklyMatches) { throw 'A conflicting task already exists; it was not changed' }
    [pscustomobject]@{ ok = $true; task = $WeeklyTaskName; status = 'ALREADY_CONFIGURED'; changed = $false; schedule = '18:30 IST daily'; root = $WeeklyRoot } | ConvertTo-Json -Compress
    exit 0
}
if (-not $Install) {
    [pscustomobject]@{ ok = $true; task = $WeeklyTaskName; status = 'PLAN_ONLY'; changed = $false; schedule = '18:30 IST daily'; root = $WeeklyRoot; logon = 'Interactive current user'; missedRun = 'StartWhenAvailable'; installFlag = '-Install' } | ConvertTo-Json -Compress
    exit 0
}
$WeeklyAction = New-ScheduledTaskAction -Execute $WeeklyPowerShell -Argument $WeeklyArguments -WorkingDirectory $WeeklyRoot
$WeeklyTrigger = New-ScheduledTaskTrigger -Daily -At ([DateTime]::Today.AddHours(18).AddMinutes(30))
$WeeklySettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
$WeeklyPrincipal = New-ScheduledTaskPrincipal -UserId $WeeklyUser -LogonType Interactive -RunLevel Limited
# No -Force: an installation race must fail rather than overwrite another task.
Register-ScheduledTask -TaskPath '\' -TaskName $WeeklyTaskName -Description $WeeklyTaskDescription -Action $WeeklyAction -Trigger $WeeklyTrigger -Settings $WeeklySettings -Principal $WeeklyPrincipal -ErrorAction Stop | Out-Null
[pscustomobject]@{ ok = $true; task = $WeeklyTaskName; status = 'REGISTERED'; changed = $true; schedule = '18:30 IST daily'; root = $WeeklyRoot; logon = 'Interactive current user'; missedRun = 'StartWhenAvailable'; timeLimitMinutes = 45 } | ConvertTo-Json -Compress
