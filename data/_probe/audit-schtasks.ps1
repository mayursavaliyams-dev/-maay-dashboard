$ErrorActionPreference = 'SilentlyContinue'
$names = @('EVENTS-EOD','OUTLOOK-EVENING','OUTLOOK-MEASURE','watchdog','Codex-StockPaper-Backfill-1m','AntigravityBot-Server','Antigravity-Bot-Auto-Start')
foreach ($n in $names) {
  $full = 'Expiry-Friday-5x ' + $n
  if ($n -in 'Codex-StockPaper-Backfill-1m','AntigravityBot-Server','Antigravity-Bot-Auto-Start') { $full = $n }
  $q = schtasks /Query /TN $full /V /FO LIST 2>$null
  if ($q) {
    $q | Select-String 'Task Name|Status|Last Run Time|Last Result|Next Run Time|Task To Run|Start In|Schedule Type|Days |Repetition' | ForEach-Object { $_.Line } | ForEach-Object { Write-Output ('  ' + $_) }
  } else {
    # try with backslash
    $q2 = schtasks /Query /TN $full /FO CSV /V 2>$null
    Write-Output $n + ' : query via LIST failed'
  }
  Write-Output ''
}
