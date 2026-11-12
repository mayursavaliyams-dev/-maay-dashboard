$ErrorActionPreference='Continue'
$out = 'C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all = Get-ScheduledTask
foreach($t in $all){
  $j = $t.TaskPath + $t.Name
  if($j -like '*EVENTS*' -or $j -like '*OUTLOOK*' -or $j -like '*opening-drive*' -or $j -like '*results-watch*' -or ($j -like '*watchdog*' -and $j -notlike '*OneDrive*')){
    $hex = [System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($t.TaskPath))
    Write-Output ('TASKPATH-HEX ' + $t.TaskPath + ' = ' + $hex)
    $ci = Get-CimInstance -Namespace 'root/Microsoft/Windows/ScheduledTasks' -ClassName 'MSFT_ScheduledTask' -Filter ('TaskName=' + ('''' + $j.Replace("'", "''") + ''''))
    if($ci){
      $safe = $j -replace '[\\/:*?"<>|]','_'
      Set-Content -Path (Join-Path $out ('CI_'+$safe+'.xml')) -Value $ci.TaskContent -Encoding ASCII
      Write-Output ('WROTE CI for ' + $j)
    } else {
      Write-Output ('CIM MISS for ' + $j)
    }
  }
}
Write-Output 'DONE'
