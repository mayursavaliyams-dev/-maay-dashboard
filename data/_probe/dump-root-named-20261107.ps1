$ErrorActionPreference = "Continue"
# These jobs are root-level tasks whose TaskName contains a leading "Expiry-Friday-5x " prefix.
$names = @(
  "Expiry-Friday-5x EVENTS-EOD",
  "Expiry-Friday-5x EVENTS-PREOPEN",
  "Expiry-Friday-5x opening-drive-forward",
  "Expiry-Friday-5x OUTLOOK-EARLY",
  "Expiry-Friday-5x OUTLOOK-EVENING",
  "Expiry-Friday-5x OUTLOOK-MEASURE",
  "Expiry-Friday-5x OUTLOOK-MORNING",
  "Expiry-Friday-5x RESULTS-WATCH",
  "Expiry-Friday-5x results-watch-enable",
  "Expiry-Friday-5x watchdog"
)
foreach ($tn in $names) {
  Write-Output ("===== " + $tn + " =====")
  try {
    $t = Get-ScheduledTask -TaskName $tn
    Write-Output ("Enabled: " + $t.Enabled)
    $info = Get-ScheduledTaskInfo -TaskName $tn
    Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  } catch {
    Write-Output ("ERR: " + $_.Exception.Message)
    Write-Output ""
    continue
  }
  foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkDir: " + $a.WorkingDirectory) }
  $ts = $t.Triggers
  for ($i = 0; $i -lt $ts.Count; $i++) {
    $tr = $ts[$i]
    $line = "Trigger[" + $i + "]: type=" + $tr.TriggerType
    if ($tr.StartBoundary) { $line += " start=" + $tr.StartBoundary }
    if ($tr.EndBoundary) { $line += " end=" + $tr.EndBoundary }
    if ($tr.DaysOfWeek) { $line += " days=" + ([string]::Join(",", [string[]]$tr.DaysOfWeek)) }
    if ($tr.WeeklyDay) { $line += " weekly=" + [string]$tr.WeeklyDay }
    if ($tr.RepetitionInterval) { $line += " repInt=" + $tr.RepetitionInterval }
    if ($tr.RepetitionDuration) { $line += " repDur=" + $tr.RepetitionDuration }
    if ($tr.Delay) { $line += " delay=" + $tr.Delay }
    if ($tr.Enabled) { $line += " trigEnabled=" + $tr.Enabled }
    Write-Output $line
  }
  Write-Output ""
}
