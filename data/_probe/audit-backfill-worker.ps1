$p = Get-Process -Id 21728 -ErrorAction SilentlyContinue
if ($p) { "PID 21728 ALIVE: $($p.ProcessName) start=$($p.StartTime) mem=$([math]::Round($p.WorkingSet64/1MB))MB" } else { "PID 21728 NOT running" }
$task = schtasks /Query /TN "Codex-StockPaper-Backfill-1m" /FO LIST /V 2>$null | Out-String
if ($task) { $task } else { "schtasks: task not found (or query failed)" }
# any node process that looks like the backfill
Get-Process node -ErrorAction SilentlyContinue | ForEach-Object {
  $cp = (Get-CimInstance Win32_Process -Filter ("ProcessId=" + $_.Id)).CommandLine
  if ($cp -match "stock-paper-backfill|backfill") { "node pid=$($_.Id): $cp" }
}
