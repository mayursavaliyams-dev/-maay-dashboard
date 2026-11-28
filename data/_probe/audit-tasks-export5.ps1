$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$wmi=Get-WmiObject -Namespace "root\Microsoft\Wmi" -Class __ScheduledTask | Where-Object { ($_.TaskPath + $_.Name) -match 'Expiry-Friday-5x|EF5X|Antigravity|StockPaper' }
foreach($t in $wmi){
  $full=$t.TaskPath + $t.Name
  $safe=$full -replace '[\\/:*?"<>|]','_'
  $f=Join-Path $out ('WMI_'+$safe+'.xml')
  Set-Content -Path $f -Value $t.XML -Encoding ASCII
  Write-Output ("WMI " + $full + " state=" + $t.State)
}
Write-Output "COUNT=" + ($wmi | Measure-Object).Count
