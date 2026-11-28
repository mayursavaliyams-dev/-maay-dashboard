$ErrorActionPreference = "Continue"
# Folder tasks have TaskPath with a trailing backslash
$all = Get-ScheduledTask | Where-Object { $_.TaskPath -eq "\Expiry-Friday-5x\" }
Write-Output ("FOLDER TASK COUNT: " + $all.Count)
foreach ($t in $all) {
  $name = $t.TaskName
  Write-Output ("===== \Expiry-Friday-5x\" + $name + " =====")
  Write-Output ("Enabled: " + $t.Enabled)
  try {
    $info = Get-ScheduledTaskInfo -TaskName $name -TaskPath "\Expiry-Friday-5x\"
    Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  } catch { Write-Output ("INFO_ERR: " + $_.Exception.Message) }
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
    Write-Output $line
  }
  Write-Output ""
}
