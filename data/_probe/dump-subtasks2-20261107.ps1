$ErrorActionPreference = "Continue"
# Enumerate all tasks whose folder is Expiry-Friday-5x (no trailing-backslash path trick)
$all = Get-ScheduledTask | Where-Object { $_.TaskPath -eq "\Expiry-Friday-5x" }
foreach ($t in $all) {
  $name = $t.TaskName
  Write-Output ("===== \Expiry-Friday-5x \" + $name + " =====")
  Write-Output ("State: " + $t.State + " | Enabled: " + $t.Enabled)
  try {
    $info = Get-ScheduledTaskInfo -TaskName $name -TaskPath "\Expiry-Friday-5x"
    Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  } catch { Write-Output ("INFO_ERR: " + $_.Exception.Message) }
  foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkDir: " + $a.WorkingDirectory) }
  foreach ($tr in $t.Triggers) {
    $xml = [xml]([System.Runtime.Serialization.XmlSerializer]::new(@([System.Xml.XmlElement])).SerializeToString($tr, New-Object System.Xml.XmlElement) -ne "" ? "" : "")
  } catch {}
  # Simpler: serialize the trigger object graph
  $ts = $t.Triggers
  for ($i = 0; $i -lt $ts.Count; $i++) {
    $tr = $ts[$i]
    $line = "Trigger[" + $i + "]: type=" + $tr.TriggerType
    if ($tr.StartBoundary) { $line += " start=" + $tr.StartBoundary }
    if ($tr.EndBoundary) { $line += " end=" + $tr.EndBoundary }
    if ($tr.DaysOfWeek) { $line += " days=" + ([string]::Join(" ", [string[]]$tr.DaysOfWeek)) }
    if ($tr.WeeklyDay) { $line += " weekly=" + [string]$tr.WeeklyDay }
    if ($tr.RepetitionInterval) { $line += " repInt=" + $tr.RepetitionInterval }
    if ($tr.RepetitionDuration) { $line += " repDur=" + $tr.RepetitionDuration }
    if ($tr.Enabled) { $line += " trigEnabled=" + $tr.Enabled }
    if ($tr.Delay) { $line += " delay=" + $tr.Delay }
    Write-Output $line
  }
  Write-Output ""
}

Write-Output "===== \Expiry5x-AutoStart (root) ====="
$at = Get-ScheduledTask -TaskName "Expiry5x-AutoStart"
Write-Output ("State: " + $at.State + " | Enabled: " + $at.Enabled)
$ai = Get-ScheduledTaskInfo -TaskName "Expiry5x-AutoStart"
Write-Output ("LastRun: " + $ai.LastRunTime + " | LastResult: " + $ai.LastTaskResult + " | NextRun: " + $ai.NextRunTime)
foreach ($a in $at.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments) }
$ts = $at.Triggers
for ($i = 0; $i -lt $ts.Count; $i++) {
  $tr = $ts[$i]
  $line = "Trigger[" + $i + "]: type=" + $tr.TriggerType
  if ($tr.StartBoundary) { $line += " start=" + $tr.StartBoundary }
  if ($tr.Delay) { $line += " delay=" + $tr.Delay }
  if ($tr.Enabled) { $line += " trigEnabled=" + $tr.Enabled }
  Write-Output $line
}
