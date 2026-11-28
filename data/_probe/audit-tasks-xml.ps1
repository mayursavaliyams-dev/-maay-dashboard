$ErrorActionPreference='SilentlyContinue'
$names=@('Antigravity-Bot-Auto-Start','AntigravityBot-Server','AntigravityBot-Tunnel','Codex-StockPaper-Backfill-1m','Expiry5x-AutoStart')
$paths=@('\Expiry-Friday-5x','\EF5X')
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
foreach($n in $names){
  $t=Get-ScheduledTask -TaskName $n
  if($t){ Set-Content -Path (Join-Path $out ($n+'.xml')) -Value ($t.XML) -Encoding ASCII }
}
foreach($p in $paths){
  $ts=Get-ScheduledTask -TaskPath $p
  foreach($t in $ts){
    $safe=$t.TaskName -replace '[\\/:*?"<>|]','_'
    Set-Content -Path (Join-Path $out ('TASK_'+$safe+'.xml')) -Value ($t.XML) -Encoding ASCII
  }
}
Write-Output "WROTE XML FILES"
Get-ChildItem $out -Filter *.xml | Select-Object Name,Length
