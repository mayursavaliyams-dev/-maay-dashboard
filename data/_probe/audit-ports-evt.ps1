$ErrorActionPreference = 'SilentlyContinue'
Write-Output '==== LISTENING PORTS 3000 / 3100 ===='
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 3000,3100 } | ForEach-Object {
  $proc = Get-Process -Id $_.OwningProcess
  $cmd = (Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) -ErrorAction SilentlyContinue).CommandLine
  Write-Output ('port ' + $_.LocalPort + ' pid ' + $_.OwningProcess + ' ' + $proc.ProcessName + ' | ' + $cmd)
}
Write-Output ''
Write-Output '==== ALL node.exe PROCESSES (pid, start, cmdline) ===='
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  $st = (Get-Process -Id $_.ProcessId).StartLocalTime
  Write-Output ('pid ' + $_.ProcessId + ' start ' + $st + ' | ' + $_.CommandLine)
}
Write-Output ''
Write-Output '==== EVENT LOG: Task Scheduler (Microsoft-Windows-TaskScheduler/Operational) - Expiry/Antigravity/Codex last 48h ===='
$ev = Get-WinEvent -LogName 'Microsoft-Windows-TaskScheduler/Operational' -MaxEvents 400 -ErrorAction SilentlyContinue
$ev | Where-Object { $_.Message -match 'Expiry-Friday-5x|Antigravity|Codex-StockPaper' } | Select-Object -First 40 | ForEach-Object {
  Write-Output ($_.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $_.Id + '  ' + ($_.Message -split "`n")[0..2] -join ' ')
}
Write-Output ''
Write-Output '==== SYSTEM boot time ===='
Get-CimInstance Win32_OperatingSystem | ForEach-Object {
  Write-Output ('LastBoot: ' + [Management.ManagementDateTimeConverter]::ToDateTime($_.LastBootUpTime))
}
