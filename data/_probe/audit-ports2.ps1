$ErrorActionPreference = 'SilentlyContinue'
Write-Output '==== LISTENING TCP on 3000 / 3100 (netstat) ===='
$ns = netstat -ano | Select-String ':3000|:3100' | Where-Object { $_ -match 'LISTENING' }
$ns | ForEach-Object { Write-Output $_.ToString() }
Write-Output ''
Write-Output '==== TASK SCHEDULER operational events (last 60 matching) ===='
$ev = Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-TaskScheduler/Operational'; StartTime = (Get-Date).AddHours(-48) } -ErrorAction SilentlyContinue
$hits = $ev | Where-Object { $_.Message -match 'Expiry-Friday-5x|Antigravity|Codex-StockPaper' }
Write-Output ('total operational events: ' + @($ev).Count + ' | matching: ' + @($hits).Count)
$hits | Select-Object -Last 45 | ForEach-Object {
  $m = ($_.Message -split "`n" | Select-Object -First 3) -join ' '
  Write-Output ($_.TimeCreated.ToString('MM-dd HH:mm') + '  id=' + $_.Id + '  ' + $m)
}
Write-Output ''
Write-Output '==== system uptime ===='
$os = Get-CimInstance Win32_OperatingSystem
Write-Output ('LastBoot: ' + [Management.ManagementDateTimeConverter]::ToDateTime($os.LastBootUpTime))
