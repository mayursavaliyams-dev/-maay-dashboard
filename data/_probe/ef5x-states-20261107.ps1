$ErrorActionPreference = "Continue"
$all = Get-ScheduledTask | Where-Object { $_.TaskName -like "EF5X*" -or $_.TaskName -match "Expiry-Friday-5x|Antigravity|StockPaper|Expiry5x" }
foreach ($t in $all) {
  $tp = $t.TaskPath
  $tn = $t.TaskName
  $st = $t.State
  $en = $t.Enabled
  $info = $null
  try { $info = Get-ScheduledTaskInfo -TaskName $tn -TaskPath $tp } catch {}
  $lr = ""; $lrres = ""; $nr = ""
  if ($info) { $lr = $info.LastRunTime; $lrres = $info.LastTaskResult; $nr = $info.NextRunTime }
  Write-Output ("$tp$tn | state=" + $st + " enabled=" + $en + " | lastRun=" + $lr + " lastResult=" + $lrres + " nextRun=" + $nr)
}
