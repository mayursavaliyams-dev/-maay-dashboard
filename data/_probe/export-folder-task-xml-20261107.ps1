$ErrorActionPreference = "Continue"
$names = @("EVENTS-EOD","EVENTS-PREOPEN","opening-drive-forward","OUTLOOK-EARLY","OUTLOOK-EVENING","OUTLOOK-MEASURE","OUTLOOK-MORNING","RESULTS-WATCH","results-watch-enable","watchdog")
foreach ($tn in $names) {
  $out = "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\taskxml_folder_" + $tn + ".xml"
  try {
    $x = Export-ScheduledTask -TaskPath "\Expiry-Friday-5x\" -TaskName $tn
    Set-Content -Path $out -Value $x -Encoding UTF8
    Write-Output ("OK  " + $tn)
  } catch {
    Write-Output ("FAIL " + $tn + " : " + $_.Exception.Message)
  }
}
