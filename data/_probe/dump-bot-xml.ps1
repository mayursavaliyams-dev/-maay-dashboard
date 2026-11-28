$ErrorActionPreference = "Continue"
$wanted = @(
  "Antigravity-Bot-Auto-Start",
  "AntigravityBot-Server",
  "AntigravityBot-Tunnel",
  "Codex-StockPaper-Backfill-1m",
  "Expiry-Friday-5x EVENTS-EOD",
  "Expiry-Friday-5x EVENTS-PREOPEN",
  "Expiry-Friday-5x opening-drive-forward",
  "Expiry-Friday-5x OUTLOOK-EARLY",
  "Expiry-Friday-5x OUTLOOK-EVENING",
  "Expiry-Friday-5x OUTLOOK-MEASURE",
  "Expiry-Friday-5x OUTLOOK-MORNING",
  "Expiry-Friday-5x RESULTS-WATCH",
  "Expiry-Friday-5x results-watch-enable",
  "Expiry-Friday-5x watchdog",
  "Expiry5x-AutoStart"
)
foreach ($name in $wanted) {
  $safe = $name -replace "[^A-Za-z0-9_-]", "_"
  $out = "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\taskxml2_$safe.xml"
  try {
    $x = Export-ScheduledTask -TaskName $name
    Set-Content -Path $out -Value $x -Encoding UTF8
    Write-Output ("OK   " + $name)
  } catch {
    Write-Output ("FAIL " + $name + " :: " + $_.Exception.Message)
  }
}
# Per-task info (last run / next run / last result)
Write-Output "================= SCHEDULE INFO ================="
foreach ($name in $wanted) {
  $safe = $name -replace "[^A-Za-z0-9_-]", "_"
  $out = "C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\info_$safe.txt"
  $lines = @()
  try {
    $t = Get-ScheduledTask -TaskName $name
    $i = Get-ScheduledTaskInfo -TaskName $name
    $lines += ("TaskName   : " + $t.TaskName)
    $lines += ("TaskPath   : " + $t.TaskPath)
    $lines += ("State      : " + $t.State + "  (Ready=enabled-and-armed, Disabled=off)")
    $lines += ("LastRun    : " + $i.LastRunTime)
    $lines += ("LastResult : " + $i.LastTaskResult)
    $lines += ("NextRun    : " + $i.NextRunTime)
  } catch {
    $lines += ("ERR: " + $_.Exception.Message)
  }
  Set-Content -Path $out -Value ($lines -join [System.Environment]::NewLine) -Encoding UTF8
  Write-Output ("Wrote " + $safe + ".txt")
}
