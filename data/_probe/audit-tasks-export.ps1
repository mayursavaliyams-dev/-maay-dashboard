$ErrorActionPreference='Stop'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all=Get-ScheduledTask
$sel=$all | Where-Object { $_.TaskPath -match 'Expiry|EF5X' -or $_.TaskName -match 'Antigravity|Codex|StockPaper|Backfill|AutoStart' }
foreach($t in $sel){
  $full=$t.TaskPath + $t.TaskName
  $safe=$full -replace '[\\/:*?"<>|]','_'
  $f=Join-Path $out ('EXPORT_'+$safe+'.xml')
  Export-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -FilePath $f -Force
  $i=Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath
  Write-Output ("EXPORTED: " + $full + " | lastRun=" + $i.LastRunTime + " lastResult=" + $i.LastTaskResult)
}
# raw task path strings for exactness
Get-ScheduledTask | Where-Object { $_.TaskPath -like '*Expiry*' -or $_.TaskPath -like '*EF5X*' } | ForEach-Object { Write-Output ("TASKPATH-RAW [" + $_.TaskPath + $(_.TaskName -join '') + "] state=" + $_.State) }
