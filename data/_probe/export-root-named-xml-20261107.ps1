$ErrorActionPreference = "Continue"
$names = @(
  "Expiry-Friday-5x EVENTS-EOD",
  "Expiry-Friday-5x EVENTS-PREOPEN",
  "Expiry-Friday-5x opening-drive-forward",
  "Expiry-Friday-5x OUTLOOK-EARLY",
  "Expiry-Friday-5x OUTLOOK-EVENING",
  "Expiry-Friday-5x OUTLOOK-MEASURE",
  "Expiry-Friday-5x OUTLOOK-MORNING",
  "Expiry-Friday-5x RESULTS-WATCH",
  "Expiry-Friday-5x results-watch-enable",
  "Expiry-Friday-5x watchdog"
)
foreach ($tn in $names) {
  $slug = ($tn -replace "Expiry-Friday-5x ", "EF5x-")
  $out = "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\taskxml_" + $slug + ".xml"
  try {
    $x = Export-ScheduledTask -TaskName $tn
    Set-Content -Path $out -Value $x -Encoding UTF8
    Write-Output ("OK  " + $tn + " -> " + $slug)
  } catch {
    Write-Output ("FAIL " + $tn + " : " + $_.Exception.Message)
  }
}
