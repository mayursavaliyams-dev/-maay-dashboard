$ErrorActionPreference = "Continue"
$paths = @("\Expiry-Friday-5x", "\EF5X")
foreach ($p in $paths) {
  $tasks = Get-ScheduledTask -TaskPath $p
  foreach ($t in $tasks) {
    $full = $t.TaskPath + $t.TaskName
    Write-Output "=== TASK: $full ==="
    try {
      $info = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath
      Write-Output ("State: " + $t.State + " | LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult)
    } catch { Write-Output ("State: " + $t.State + " | INFO_ERROR: " + $_.Exception.Message) }
    foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkDir: " + $a.WorkingDirectory) }
    foreach ($tr in $t.Triggers) {
      $line = "Trigger: type=" + $tr.TriggerType + " start=" + $tr.StartBoundary
      if ($tr.DaysOfWeek) { $line += " days=" + ([string]::Join(",", $tr.DaysOfWeek)) }
      if ($tr.WeeklyDay) { $line += " weeklyDay=" + $tr.WeeklyDay }
      if ($tr.RepetitionInterval) { $line += " repeat=" + $tr.RepetitionInterval }
      if ($tr.EndBoundary) { $line += " end=" + $tr.EndBoundary }
      Write-Output $line
    }
    Write-Output ""
  }
}
Write-Output "=== AntigravityWatchdog (if exists) ==="
Get-ScheduledTask | Where-Object { $_.TaskName -like "*Watchdog*" -or $_.TaskName -like "*watchdog*" } | ForEach-Object {
  Write-Output ("NAME: " + $_.TaskPath + $_.TaskName + " STATE: " + $_.State)
  Get-ScheduledTaskInfo -TaskName $_.TaskName -TaskPath $_.TaskPath | ForEach-Object {
    Write-Output ("LastRun: " + $_.LastRunTime + " LastResult: " + $_.LastTaskResult)
  }
  $_.Actions | ForEach-Object { Write-Output ("Action: " + $_.Execute + " " + $_.Arguments) }
  $_.Triggers | ForEach-Object { Write-Output ("Trigger: " + $_.TriggerType + " start=" + $_.StartBoundary) }
}
Write-Output ""
Write-Output "=== Codex-StockPaper-Backfill-1m triggers full ==="
$t = Get-ScheduledTask -TaskName "Codex-StockPaper-Backfill-1m"
foreach ($tr in $t.Triggers) { Write-Output ("type=" + $tr.TriggerType + " start=" + $tr.StartBoundary + " end=" + $tr.EndBoundary + " days=" + ([string]::Join(",",$tr.DaysOfWeek))) }
