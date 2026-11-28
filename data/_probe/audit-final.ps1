$ErrorActionPreference='Continue'
Write-Output "=== AntigravityWatchdog / Antigravity tasks ==="
$names=@('AntigravityWatchdog','Expiry-Friday-5x watchdog','Expiry-Friday-5x EVENTS-EOD','Expiry-Friday-5x EVENTS-PREOPEN','Expiry-Friday-5x opening-drive-forward','Expiry-Friday-5x OUTLOOK-EARLY','Expiry-Friday-5x OUTLOOK-EVENING','Expiry-Friday-5x OUTLOOK-MEASURE','Expiry-Friday-5x OUTLOOK-MORNING','Expiry-Friday-5x RESULTS-WATCH','Expiry-Friday-5x results-watch-enable','Expiry5x-AutoStart')
foreach($n in $names){
  $i = & schtasks.exe /Query /TN $n 2>&1 | Out-String
  if($i -match 'ERROR'){ Write-Output ("NOTFOUND-or-err " + $n) } else {
    $lines = $i.Trim() -split "\r?\n"
    $l = $lines[2]
    Write-Output ($n + " => " + $l)
  }
}
Write-Output ""
Write-Output "=== .env key NAMES only (no values) ==="
$envFile = "C:\Users\Admin\Downloads\Expiry-Friday-5x\.env"
if(Test-Path $envFile){
  $lines = Get-Content $envFile
  foreach($l in $lines){
    if($l -match '^\s*([A-Z0-9_]+)\s*='){
      $k=$Matches[1]
      $val = $l.Substring($l.IndexOf('=')+1).Trim()
      $nonEmpty = $val.Length -gt 0
      Write-Output ($k + " : " + $(if($nonEmpty){"SET(non-empty)"} else {"EMPTY"}))
    } elseif($l -match '^\s*#'){ } else { Write-Output ("LINE(unparsed): " + ($l.Substring(0,[Math]::Min(20,$l.Length)))) }
  }
} else { Write-Output ".env not found" }
Write-Output ""
Write-Output "=== is stock/ bot (3100) running? warehouse-api on 3100 ==="
$conns = Get-NetTCPConnection -LocalPort 3100 -State Listen -ErrorAction SilentlyContinue
if($conns){ foreach($c in $conns){ $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; Write-Output ("port 3100 -> pid " + $c.OwningProcess + " " + $p.ProcessName) } } else { Write-Output "nothing on 3100" }
$conns2 = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
if($conns2){ foreach($c in $conns2){ $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; Write-Output ("port 3000 -> pid " + $c.OwningProcess + " " + $p.ProcessName) } }
Write-Output "DONE"
