$ErrorActionPreference='Stop'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all=Get-ScheduledTask
$sel=$all | Where-Object { $_.TaskPath -like '*Expiry*' -or $_.TaskPath -like '*EF5X*' -or $_.TaskName -match '^Antigravity' -or $_.TaskName -match 'Codex-StockPaper' -or $_.TaskName -eq 'Expiry5x-AutoStart' }
foreach($t in $sel){
  $cim=Get-CimInstance Win32_ScheduledTask -Filter ("Name='$($t.TaskPath)$($t.TaskName)'")
  $xml=$cim.GetXmlTask()
  $safe=($t.TaskPath + $t.TaskName) -replace '[\\/:*?"<>|]','_'
  $f=Join-Path $out ('CIM_'+$safe+'.xml')
  Set-Content -Path $f -Value $xml -Encoding ASCII
  $i=Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath
  Write-Output ("CIM " + $t.TaskPath + $t.TaskName + " lastRun=" + $i.LastRunTime + " lastResult=" + $i.LastTaskResult + " state=" + $t.State)
}
