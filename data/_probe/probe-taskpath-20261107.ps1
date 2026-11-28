$ErrorActionPreference = "Continue"
$all = Get-ScheduledTask | Where-Object { $_.TaskName -like "*Expiry*" -or $_.TaskName -like "*EVENTS*" -or $_.TaskName -like "*OUTLOOK*" -or $_.TaskName -like "*RESULTS*" -or $_.TaskName -like "*watchdog*" -or $_.TaskName -like "*opening-drive*" }
foreach ($t in $all) {
  $tp = $t.TaskPath
  $chars = -join (($tp.ToCharArray() | ForEach-Object { '[' + [int]$_ + ']' }) -join '')
  Write-Output ("NAME=[" + $t.TaskName + "] TaskPath=[" + $tp + "] len=" + $tp.Length + " codes=" + $chars)
}
Write-Output "---- and root-level by name ----"
foreach ($n in @("Antigravity-Bot-Auto-Start","AntigravityBot-Server","Codex-StockPaper-Backfill-1m","Expiry5x-AutoStart")) {
  try {
    $t = Get-ScheduledTask -TaskName $n
    Write-Output ("OK root-level: " + $t.TaskName + " path=[" + $t.TaskPath + "]")
  } catch {
    Write-Output ("root-level fail for " + $n + " : " + $_.Exception.Message.Substring(0, [Math]::Min(120, $_.Exception.Message.Length)))
  }
}
