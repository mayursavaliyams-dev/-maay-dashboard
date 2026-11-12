$ErrorActionPreference = 'SilentlyContinue'
$procs = Get-Process -ErrorAction SilentlyContinue
$hits = @()
foreach ($pid in 21728, 21340) {
  $p = $procs | Where-Object { $_.Id -eq $pid }
  if ($p) { $hits += "PID $pid ALIVE: $($p.ProcessName) started $($p.StartTime)" }
  else { $hits += "PID $pid NOT RUNNING" }
}
$hits | Out-File -Encoding utf8 'C:/Users/Admin/Downloads/Expiry-Friday-5x/data/_probe/pid-check.txt'
# Windows scheduled task last result
$taskName = 'Codex-StockPaper-Backfill-1m'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  $info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
  $lines = @("TASK $taskName : state=$($task.State)")
  if ($info) { $lines += "LastRunTime=$($info.LastRunTime) LastResult=$($info.LastTaskResult) NextRunTime=$($info.NextRunTime)" }
  $lines | Out-File -Append -Encoding utf8 'C:/Users/Admin/Downloads/Expiry-Friday-5x/data/_probe/pid-check.txt'
} else {
  "TASK $taskName NOT FOUND" | Out-File -Append -Encoding utf8 'C:/Users/Admin/Downloads/Expiry-Friday-5x/data/_probe/pid-check.txt'
}
