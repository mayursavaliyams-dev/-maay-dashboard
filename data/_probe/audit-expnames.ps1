$ErrorActionPreference='Continue'
$names=@('Expiry-Friday-5x EVENTS-EOD','Expiry-Friday-5x EVENTS-PREOPEN','Expiry-Friday-5x opening-drive-forward','Expiry-Friday-5x OUTLOOK-EARLY','Expiry-Friday-5x OUTLOOK-EVENING','Expiry-Friday-5x OUTLOOK-MEASURE','Expiry-Friday-5x OUTLOOK-MORNING','Expiry-Friday-5x RESULTS-WATCH','Expiry-Friday-5x results-watch-enable','Expiry-Friday-5x watchdog')
foreach($n in $names){
  $t=Get-ScheduledTask -TaskName $n
  Write-Output "=====$n====="
  Write-Output ('  TaskPathHex=' + ([System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($t.TaskPath))))
  Write-Output ('  NameHex=' + ([System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($t.Name))))
  Write-Output ('  STATE=' + $t.State)
  foreach($tr in $t.Triggers){
    $dso=[string]($tr.DaysOfWeek)
    Write-Output ('TRIG type=' + $tr.TriggerType + ' start=' + $tr.StartBoundary + ' end=' + $tr.EndBoundary + ' days=' + $dso + ' repInt=' + $tr.RepetitionInterval + ' repDur=' + $tr.RepetitionDuration + ' enabled=' + $tr.Enabled)
  }
  foreach($a in $t.Actions){
    Write-Output ('ACT exec=' + $a.Execute + ' args=[' + $a.Arguments + '] workdir=' + $a.WorkingDirectory)
  }
  try {
    $i=Get-ScheduledTaskInfo -TaskName $n
    Write-Output ('INFO lastRun=' + $i.LastRunTime + ' lastResult=' + $i.LastTaskResult + ' nextRun=' + $i.NextRunTime)
  } catch { Write-Output 'INFO err: ' + $_.Exception.Message }
  $out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
  $safe=$n -replace '[\\/:*?"<>|]','_'
  Set-Content -Path (Join-Path $out ('EXP_'+$safe+'.xml')) -Value $t.XML -Encoding ASCII
}
# also confirm counts at root
$root=Get-ScheduledTask -TaskPath '\'
Write-Output ('ROOT TASK COUNT=' + $root.Count)
