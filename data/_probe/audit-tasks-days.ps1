$ErrorActionPreference = 'SilentlyContinue'
$names = @('Antigravity-Bot-Auto-Start','AntigravityBot-Server','AntigravityBot-Tunnel','Codex-StockPaper-Backfill-1m','Expiry-Friday-5x EVENTS-EOD','Expiry-Friday-5x EVENTS-PREOPEN','Expiry-Friday-5x opening-drive-forward','Expiry-Friday-5x OUTLOOK-EARLY','Expiry-Friday-5x OUTLOOK-EVENING','Expiry-Friday-5x OUTLOOK-MEASURE','Expiry-Friday-5x OUTLOOK-MORNING','Expiry-Friday-5x RESULTS-WATCH','Expiry-Friday-5x results-watch-enable','Expiry-Friday-5x watchdog')
foreach ($n in $names) {
  $st = Get-ScheduledTask -TaskName $n
  if (-not $st) { Write-Output $n + ' : NOT FOUND'; continue }
  $i = Get-ScheduledTaskInfo -TaskName $n
  $days = @()
  foreach ($trig in $st.Triggers) {
    $mask = $trig.DaysOfWeek
    if ($null -eq $mask) { $mask = $trig.WeeklyDays }
    $days += ('trig[' + $trig.CimClass.CimClassName + ' start=' + $trig.StartBoundary + '] daysMask=' + $mask)
  }
  Write-Output ('TASK ' + $n)
  foreach ($d in $days) { Write-Output ('  ' + $d) }
  Write-Output ('  LastRun=' + $i.LastRunTime + ' LastResult=' + $i.LastTaskResult + ' NextRun=' + $i.NextRunTime)
  # creation time via task registration object
  $reg = $st.RegistrationTime
  Write-Output ('  RegistrationTime=' + $reg)
  Write-Output ''
}
