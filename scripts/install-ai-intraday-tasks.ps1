# install-ai-intraday-tasks.ps1 - owner 28-11 "all day chalvi joie": the Gemini AI summary runs all day.
#   Claude-AI-Hourly   Mon-Fri 09:20, then every 60 min until 15:20 (7 runs)  -> run-ai-intraday.ps1 -Mode hourly
#   Claude-AI-Close    Mon-Fri 15:45                                           -> -Mode close
#   Claude-AI-Weekend  Sat + Sun 10:00                                         -> -Mode weekend
# The runner itself skips exchange holidays (config\market-holidays.json) and caps Gemini at 150 calls/day.
# Current user, Interactive (runs while the owner is logged in), StartWhenAvailable, IgnoreNew, 15 min limit.
# Re-running replaces only these three tasks (same names). Usage: powershell -File scripts\install-ai-intraday-tasks.ps1
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$Runner = Join-Path $Root 'scripts\run-ai-intraday.ps1'
$PS = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$User = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$Principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
function Action([string]$m) { New-ScheduledTaskAction -Execute $PS -WorkingDirectory $Root -Argument ('-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $Runner + '" -Mode ' + $m) }
$days = 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'
$hourly = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $days -At ([DateTime]::Today.AddHours(9).AddMinutes(20))
$rep = (New-ScheduledTaskTrigger -Once -At ([DateTime]::Today.AddHours(9).AddMinutes(20)) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 6 -Minutes 1)).Repetition
$hourly.Repetition = $rep
$tasks = @(
  @{ n = 'Claude-AI-Hourly';  m = 'hourly';  t = $hourly;  d = 'Gemini AI: last-hour Gujarati summary of ONE-SIDE / EARLY 9:15 / F&O news, Mon-Fri 09:20-15:20 hourly. INFO_ONLY, 0 Dhan, no orders.' },
  @{ n = 'Claude-AI-Close';   m = 'close';   t = (New-ScheduledTaskTrigger -Weekly -DaysOfWeek $days -At ([DateTime]::Today.AddHours(15).AddMinutes(45)));  d = 'Gemini AI: full-day research report, Mon-Fri 15:45. INFO_ONLY.' },
  @{ n = 'Claude-AI-Weekend'; m = 'weekend'; t = (New-ScheduledTaskTrigger -Weekly -DaysOfWeek 'Saturday', 'Sunday' -At ([DateTime]::Today.AddHours(10)));  d = 'Gemini AI: week summary + next week events, Sat/Sun 10:00. INFO_ONLY.' }
)
foreach ($x in $tasks) {
  Register-ScheduledTask -TaskPath '\' -TaskName $x.n -Description $x.d -Action (Action $x.m) -Trigger $x.t -Settings $Settings -Principal $Principal -Force | Out-Null
  $i = Get-ScheduledTask -TaskName $x.n | Get-ScheduledTaskInfo
  '{0,-18} next run {1}' -f $x.n, $i.NextRunTime
}
