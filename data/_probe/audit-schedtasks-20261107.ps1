$ErrorActionPreference = "Continue"
$wanted = @("Antigravity-Bot-Auto-Start","AntigravityBot-Server","AntigravityBot-Tunnel","Codex-StockPaper-Backfill-1m","EVENTS-EOD","EVENTS-PREOPEN","opening-drive-forward","OUTLOOK-EARLY","OUTLOOK-EVENING","OUTLOOK-MEASURE","OUTLOOK-MORNING","RESULTS-WATCH","results-watch-enable","watchdog","Expiry5x-AutoStart")
$all = Get-ScheduledTask | Where-Object { ($wanted -contains $_.TaskName) -or ($_.TaskPath -like "*Expiry*") -or ($_.TaskPath -like "*Antigravity*") } | Sort-Object { $_.TaskPath + $_.TaskName }
foreach ($t in $all) {
  $path = $t.TaskPath
  $name = $t.TaskName
  Write-Output "=== TASK: $path$name ==="
  try {
    $info = Get-ScheduledTaskInfo -TaskName $name -TaskPath $path
    Write-Output ("State: " + $t.State + " | LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  } catch {
    Write-Output ("State: " + $t.State + " | INFO_ERROR: " + $_.Exception.Message)
  }
  foreach ($a in $t.Actions) {
    Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkingDir: " + $a.WorkingDirectory)
  }
  foreach ($tr in $t.Triggers) {
    $line = "Trigger: type=" + $tr.TriggerType + " start=" + $tr.StartBoundary
    if ($tr.DaysOfWeek) { $line += " days=" + ([string]::Join(",", $tr.DaysOfWeek)) }
    if ($tr.WeeklyDay) { $line += " weeklyDay=" + $tr.WeeklyDay }
    if ($tr.RepetitionInterval) { $line += " repeat=" + $tr.RepetitionInterval }
    if ($tr.RepetitionDuration) { $line += " repDur=" + $tr.RepetitionDuration }
    if ($tr.EndBoundary) { $line += " end=" + $tr.EndBoundary }
    Write-Output $line
  }
  Write-Output ""
}
Write-Output "=== TASKS WHOSE ACTIONS MENTION Expiry-Friday-5x / launcher / antigravity ==="
Get-ScheduledTask | ForEach-Object {
  $s = ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join " ; "
  if ($s -match "Expiry-Friday-5x|launcher|Antigravity|antigravity|StockPaper|stock-paper") {
    Write-Output ("$($_.TaskPath)$($_.TaskName) => $s")
  }
}
