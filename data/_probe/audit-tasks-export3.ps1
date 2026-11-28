$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$sel=@(
  '\Expiry-Friday-5x\EVENTS-EOD','\Expiry-Friday-5x\EVENTS-PREOPEN','\Expiry-Friday-5x\opening-drive-forward',
  '\Expiry-Friday-5x\OUTLOOK-EARLY','\Expiry-Friday-5x\OUTLOOK-EVENING','\Expiry-Friday-5x\OUTLOOK-MEASURE',
  '\Expiry-Friday-5x\OUTLOOK-MORNING','\Expiry-Friday-5x\RESULTS-WATCH','\Expiry-Friday-5x\results-watch-enable',
  '\Expiry-Friday-5x\watchdog',
  '\EF5X\EF5X-CATCHUP','\EF5X\EF5X-S1-LOOP','\EF5X\EF5X-S2-LOOP','\EF5X\EF5X-S3-LOOP','\EF5X\EF5X-S3-LOOP-WEEKEND',
  '\Antigravity-Bot-Auto-Start','\AntigravityBot-Server','\AntigravityBot-Tunnel','\Codex-StockPaper-Backfill-1m','\Expiry5x-AutoStart'
)
foreach($full in $sel){
  $parts=$full.TrimStart('\').Split('\',2)
  $tn=$parts[0]
  if($parts.Count -gt 1){ $tn=$parts[0] }
  # folder + name
  $idx=$full.LastIndexOf('\')
  $folder=$full.Substring(1,$idx-1)
  $name=$full.Substring($idx+1)
  $xmlFile=Join-Path $out ('SCHXML_'+($name -replace '[^A-Za-z0-9_-]','')+'.xml')
  & schtasks.exe /Query /TN $full /XML *> $xmlFile
  $first=(Get-Content $xmlFile | Select-Object -First 1)
  if($first -match 'ERROR'){ Write-Output ("FAIL $full : $first") } else { Write-Output ("OK   $full -> " + $xmlFile) }
}
