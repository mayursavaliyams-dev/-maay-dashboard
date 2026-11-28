$ErrorActionPreference='Stop'
$names=@('Antigravity-Bot-Auto-Start','AntigravityBot-Server','AntigravityBot-Tunnel','Codex-StockPaper-Backfill-1m','Expiry5x-AutoStart')
$found=0
foreach($n in $names){
  $t=Get-ScheduledTask -TaskName $n
  $found++
  Write-Output "=====$n====="
  Write-Output ("PATH=" + $t.TaskPath + " STATE=" + $t.State)
  foreach($tr in $t.Triggers){
    $dso=[string]($tr.DaysOfWeek)
    Write-Output ("TRIG type=" + $tr.TriggerType + " start=" + $tr.StartBoundary + " end=" + $tr.EndBoundary + " days=" + $dso + " repInt=" + $tr.RepetitionInterval + " repDur=" + $tr.RepetitionDuration + " enabled=" + $tr.Enabled)
  }
  foreach($a in $t.Actions){
    Write-Output ("ACT exec=" + $a.Execute + " args=[" + $a.Arguments + "] workdir=" + $a.WorkingDirectory)
  }
  $i=Get-ScheduledTaskInfo -TaskName $n
  Write-Output ("INFO lastRun=" + $i.LastRunTime + " lastResult=" + $i.LastTaskResult + " nextRun=" + $i.NextRunTime + " runsCount=" + $i.NumberOfRecurringRuns)
}
$paths=@('\Expiry-Friday-5x','\EF5X')
foreach($p in $paths){
  $ts=Get-ScheduledTask -TaskPath $p
  foreach($t in $ts){
    Write-Output ("===== " + $t.TaskPath + $t.TaskName + " =====")
    Write-Output ("PATH=" + $t.TaskPath + " STATE=" + $t.State)
    foreach($tr in $t.Triggers){
      $dso=[string]($tr.DaysOfWeek)
      Write-Output ("TRIG type=" + $tr.TriggerType + " start=" + $tr.StartBoundary + " end=" + $tr.EndBoundary + " days=" + $dso + " repInt=" + $tr.RepetitionInterval + " repDur=" + $tr.RepetitionDuration + " enabled=" + $tr.Enabled)
    }
    foreach($a in $t.Actions){
      Write-Output ("ACT exec=" + $a.Execute + " args=[" + $a.Arguments + "] workdir=" + $a.WorkingDirectory)
    }
    try {
      $i=Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath
      Write-Output ("INFO lastRun=" + $i.LastRunTime + " lastResult=" + $i.LastTaskResult + " nextRun=" + $i.NextRunTime + " runsCount=" + $i.NumberOfRecurringRuns)
    } catch { Write-Output "INFO unavailable (one-shot/unknown state)" }
  }
}
