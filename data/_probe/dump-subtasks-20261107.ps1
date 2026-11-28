$ErrorActionPreference = "Continue"
$sub = @("EVENTS-EOD","EVENTS-PREOPEN","opening-drive-forward","OUTLOOK-EARLY","OUTLOOK-EVENING","OUTLOOK-MEASURE","OUTLOOK-MORNING","RESULTS-WATCH","results-watch-enable","watchdog")
foreach ($tn in $sub) {
  Write-Output "===== \Expiry-Friday-5x \" + $tn + " ====="
  try {
    $t = Get-ScheduledTask -TaskPath "\Expiry-Friday-5x\" -TaskName $tn
    Write-Output ("State: " + $t.State + " | Enabled: " + $t.Enabled)
    $info = Get-ScheduledTaskInfo -TaskPath "\Expiry-Friday-5x\" -TaskName $tn
    Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
    foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkDir: " + $a.WorkingDirectory) }
    foreach ($tr in $t.Triggers) {
      [xml]$x = $tr | ConvertTo-Xml
      $raw = $x.OuterXml
      # strip the wrapping <NewXmlNode> / xml element wrappers added by ConvertTo-Xml
      Write-Output ("Trigger: " + $raw)
    }
  } catch {
    Write-Output ("ERR: " + $_.Exception.Message)
  }
  Write-Output ""
}
# Expiry5x-AutoStart at root
Write-Output "===== \Expiry5x-AutoStart ====="
try {
  $t = Get-ScheduledTask -TaskName "Expiry5x-AutoStart"
  Write-Output ("State: " + $t.State + " | Enabled: " + $t.Enabled)
  $info = Get-ScheduledTaskInfo -TaskName "Expiry5x-AutoStart"
  Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments) }
  foreach ($tr in $t.Triggers) {
    [xml]$x = $tr | ConvertTo-Xml
    Write-Output ("Trigger: " + $x.OuterXml)
  }
} catch { Write-Output ("ERR: " + $_.Exception.Message) }
