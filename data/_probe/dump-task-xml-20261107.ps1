$ErrorActionPreference = "Continue"
$pairs = @(
  @("\", "Antigravity-Bot-Auto-Start"),
  @("\", "AntigravityBot-Server"),
  @("\", "AntigravityBot-Tunnel"),
  @("\", "Codex-StockPaper-Backfill-1m"),
  @("\Expiry-Friday-5x", "EVENTS-EOD"),
  @("\Expiry-Friday-5x", "EVENTS-PREOPEN"),
  @("\Expiry-Friday-5x", "opening-drive-forward"),
  @("\Expiry-Friday-5x", "OUTLOOK-EARLY"),
  @("\Expiry-Friday-5x", "OUTLOOK-EVENING"),
  @("\Expiry-Friday-5x", "OUTLOOK-MEASURE"),
  @("\Expiry-Friday-5x", "OUTLOOK-MORNING"),
  @("\Expiry-Friday-5x", "RESULTS-WATCH"),
  @("\Expiry-Friday-5x", "results-watch-enable"),
  @("\Expiry-Friday-5x", "watchdog")
)
foreach ($p in $pairs) {
  $tp = $p[0]; $tn = $p[1]
  $slug = ($tp + $tn) -replace "\\\\", "-" -replace "\\", ""
  $out = "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\taskxml_" + $slug + ".xml"
  try {
    $x = Export-ScheduledTask -TaskPath $tp -TaskName $tn
    Set-Content -Path $out -Value $x -Encoding UTF8
    Write-Output ("OK  " + $tn + " -> " + $out)
  } catch {
    Write-Output ("FAIL " + $tn + " : " + $_.Exception.Message)
  }
}
# also run-level last-run data via schtasks CSV export to a file (read-only)
schtasks /Query /FO CSV /V > "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\schtasks-full-v.csv" 2>&1
Write-Output "CSV export done -> schtasks-full-v.csv"
