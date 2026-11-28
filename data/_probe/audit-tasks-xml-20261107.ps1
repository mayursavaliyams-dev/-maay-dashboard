$ErrorActionPreference = "Continue"
$names = @(
  "\Antigravity-Bot-Auto-Start",
  "\AntigravityBot-Server",
  "\AntigravityBot-Tunnel",
  "\Codex-StockPaper-Backfill-1m",
  "\Expiry-Friday-5x\EVENTS-EOD",
  "\Expiry-Friday-5x\EVENTS-PREOPEN",
  "\Expiry-Friday-5x\opening-drive-forward",
  "\Expiry-Friday-5x\OUTLOOK-EARLY",
  "\Expiry-Friday-5x\OUTLOOK-EVENING",
  "\Expiry-Friday-5x\OUTLOOK-MEASURE",
  "\Expiry-Friday-5x\OUTLOOK-MORNING",
  "\Expiry-Friday-5x\RESULTS-WATCH",
  "\Expiry-Friday-5x\results-watch-enable",
  "\Expiry-Friday-5x\watchdog"
)
foreach ($full in $names) {
  $idx = $full.LastIndexOf("\")
  $tp = $full.Substring(0, $idx)
  $tn = $full.Substring($idx + 1)
  Write-Output "===== $full ====="
  try {
    $t = Get-ScheduledTask -TaskName $tn -TaskPath $tp
    Write-Output ("State: " + $t.State + " | Enabled: " + $t.Enabled)
    $info = Get-ScheduledTaskInfo -TaskName $tn -TaskPath $tp
    Write-Output ("LastRun: " + $info.LastRunTime + " | LastResult: " + $info.LastTaskResult + " | NextRun: " + $info.NextRunTime)
  } catch { Write-Output ("ERR: " + $_.Exception.Message) }
  try {
    $t = Get-ScheduledTask -TaskName $tn -TaskPath $tp
    foreach ($a in $t.Actions) { Write-Output ("Action: " + $a.Execute + " " + $a.Arguments + " | WorkDir: " + $a.WorkingDirectory) }
    foreach ($tr in $t.Triggers) {
      $xml = [xml]($tr | ConvertTo-Xml)
      $raw = $xml.TrimStart()
      Write-Output ("TriggerRaw: " + $raw)
    }
  } catch { Write-Output ("TRIGERR: " + $_.Exception.Message) }
  Write-Output ""
}
Write-Output "===== raw XML: Expiry-Friday-5x watchdog (full) ====="
try {
  $x = Export-ScheduledTask -TaskPath "\Expiry-Friday-5x" -TaskName "watchdog"
  Write-Output $x
} catch { Write-Output ("ERR: " + $_.Exception.Message) }
