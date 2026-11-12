$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$names='EVENTS-EOD|EVENTS-PREOPEN|opening-drive-forward|OUTLOOK-EARLY|OUTLOOK-EVENING|OUTLOOK-MEASURE|OUTLOOK-MORNING|RESULTS-WATCH|results-watch-enable|watchdog'
$ci=Get-CimInstance -Namespace 'root/Microsoft/Windows/ScheduledTasks' -ClassName 'MSFT_ScheduledTask'
$match=$ci | Where-Object { $_.TaskName -match $names }
Write-Output ('MATCH COUNT=' + @($match).Count)
foreach($c in $match){
  $safe=$c.TaskName -replace '[^A-Za-z0-9_-]','_'
  $f=Join-Path $out ('CIM2_'+$safe+'.xml')
  Set-Content -Path $f -Value $c.TaskContent -Encoding ASCII
  $info=Get-CimInstance -Namespace 'root/Microsoft/Windows/ScheduledTasks' -ClassName 'MSFT_ScheduledTask' | Where-Object { $_.TaskName -eq $c.TaskName } | Select-Object -First 1
  Write-Output ('WROTE ' + $safe + ' size=' + (Get-Item $f).Length)
}
