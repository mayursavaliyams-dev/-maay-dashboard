$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
# 1. distinct task paths + byte dump
$all=Get-ScheduledTask
$paths=@{}
foreach($t in $all){
  $key=$t.TaskPath
  $paths[$key] = $t
}
foreach($k in $paths.Keys){
  $hex=[System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($k))
  Write-Output ('PATH-DUMP [' + $k + '] bytes=' + $hex + ' count=' + @($all | Where-Object {$_.TaskPath -eq $k}).Count)
}
Write-Output '--- now CIM filter on TaskPath ---'
$ci=Get-CimInstance -Namespace 'root/Microsoft/Windows/ScheduledTasks' -ClassName 'MSFT_ScheduledTask' -Filter "TaskPath LIKE '%Expiry%'"
foreach($c in $ci){
  $hex=[System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($c.TaskName))
  Write-Output ('CIM-TASKNAME-HEX ' + $hex)
}
Write-Output 'END'
