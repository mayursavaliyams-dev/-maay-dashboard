$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all=Get-ScheduledTask
$sel=$all | Where-Object {
  ($_.TaskPath -replace '[^A-Za-z0-9]','') -match 'Expiry' -or ($_.TaskPath -replace '[^A-Za-z0-9]','') -match 'EF5X' -or
  $_.TaskName -match '^Antigravity' -or $_.TaskName -match 'Codex-StockPaper' -or $_.TaskName -eq 'Expiry5x-AutoStart'
}
foreach($t in $sel){
  $full=$t.TaskPath + $t.Name
  $safe=$full -replace '[\\/:*?"<>|]','_'
  $f=Join-Path $out ('TFXML_'+$safe+'.xml')
  Set-Content -Path $f -Value $t.XML -Encoding ASCII
  Write-Output ("WROTE " + $full + " len=" + $t.XML.Length)
}
