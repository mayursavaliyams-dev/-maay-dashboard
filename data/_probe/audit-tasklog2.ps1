$ErrorActionPreference='Continue'
# Task Scheduler Operational log, today's entries touching bot tasks (no filter id - grab all)
$from = (Get-Date).Date
Write-Output "=== TaskScheduler/Operational events today (bot-related) ==="
try {
  $ev = Get-WinEvent -LogName 'Microsoft-Windows-TaskScheduler/Operational' -ErrorAction SilentlyContinue |
    Where-Object { $_.TimeCreated -ge $from -and $_.Message -match 'Antigravity|Expiry-Friday-5x|EF5X|Codex-StockPaper|StockPaper' } |
    Sort-Object TimeCreated
  if (-not $ev) { Write-Output "(no matches / log unavailable)" }
  foreach($e in $ev){
    $first = ($e.Message -split "\r?\n")[0]
    Write-Output ("[" + $e.TimeCreated + "] ev=" + $e.Id + " " + $first)
  }
} catch { Write-Output ("event log error: " + $_.Exception.Message) }
Write-Output ""
Write-Output "=== System/Application log check around 19:30-19:40 today ==="
try {
  $ev2 = Get-WinEvent -FilterHashtable @{ LogName='System'; StartTime=(Get-Date).Date.AddHours(19).AddMinutes(25) } -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -match 'Antigravity|watchdog|server\.js' } | Select-Object -First 20
  foreach($e in $ev2){ Write-Output ("[SYS " + $e.TimeCreated + "] " + ($e.Message -split "\n")[0]) }
  if (-not $ev2) { Write-Output "(no System events)" }
} catch { Write-Output ("system log error: " + $_.Exception.Message) }
Write-Output "DONE"
