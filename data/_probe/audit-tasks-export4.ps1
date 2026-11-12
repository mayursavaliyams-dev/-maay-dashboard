$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$wmi=Get-CimInstance Win32_ScheduledTask | Where-Object { $_.Name -match 'Expiry-Friday-5x|EF5X|Antigravity|StockPaper' }
foreach($t in $wmi){
  $xml=$t.GetXmlTask()
  $safe=$t.Name -replace '[\\/:*?"<>|]','_'
  $f=Join-Path $out ('CIMXML_'+$safe+'.xml')
  Set-Content -Path $f -Value $xml -Encoding ASCII
  Write-Output ("CIMXML " + $t.Name + " state=" + $t.State + " enabled=" + $t.Enabled)
}
