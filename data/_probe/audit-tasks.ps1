$ErrorActionPreference = 'SilentlyContinue'
Write-Output "### NOW (IST): " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')
Write-Output ""
$all = Get-ScheduledTask
Write-Output "### TOTAL scheduled tasks: " + $all.Count
$rel = $all | Where-Object {
  ($_.TaskPath + $_.TaskName) -match 'Expiry|Antigravity|Codex|StockPaper|watchdog|Watchdog|OUTLOOK|RESULTS-WATCH|results-watch|opening-drive|EVENTS|AutoStart|auto-start|Tunnel|Backfill|EF5X|antigravity'
}
Write-Output "### RELEVANT TASK COUNT: " + $rel.Count
Write-Output ""
function MapResult([int]$r) {
  switch ($r) {
    0 { 'SUCCESS' }
    1 { 'TASK_IS_RUNNING' }
    4294967295 { 'NOT_RUN / -1 (0xFFFFFFFF)' }
    2147946720 { 'NOT_TRIGGERED_SINCE_LAST (0x80071310?) - "has not yet run / not triggered"' }
    2147942429 { 'TASK_HAS_NOT_RUN' }
    2147946748 { 'TASK_NOT_SCHEDULED / 0x80070514?' }
    267009 { 'TASK_NOT_REGISTERED' }
    267011 { 'TASK_NOT_REGISTERED?' }
    default { "code=$r (0x" + ("{0:X}" -f [uint32]$r) + ")" }
  }
}
foreach ($t in $rel) {
  $full = $t.TaskPath + $t.TaskName
  Write-Output "=== TASK: $full ==="
  Write-Output ("  State: " + $t.State + " | Enabled: " + $t.Enabled + " | Author: " + $t.Author)
  try {
    $i = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath
    Write-Output ("  LastRun: " + $i.LastRunTime + " | LastResult: " + $i.LastTaskResult + " [" + (MapResult $i.LastTaskResult) + "] | NextRun: " + $i.NextRunTime)
  } catch {}
  foreach ($a in $t.Actions) {
    if ($a) {
      Write-Output ("  ACTION execute: " + $a.Execute)
      if ($a.Arguments) { Write-Output ("  ACTION args    : " + $a.Arguments) }
      if ($a.WorkingDirectory) { Write-Output ("  ACTION workdir : " + $a.WorkingDirectory) }
    }
  }
  foreach ($tr in $t.Triggers) {
    if ($tr) {
      $days = [string]$tr.DaysOfWeek
      Write-Output ("  TRIGGER type=" + $tr.TriggerType + " | start=" + $tr.StartBoundary + " | days=" + $days + " | rep=" + $tr.RepetitionInterval + "/" + $tr.RepetitionDuration + " | end=" + $tr.EndBoundary)
    }
  }
  Write-Output ""
}
Write-Output "### DONE"
