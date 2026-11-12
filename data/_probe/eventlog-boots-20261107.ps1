$ErrorActionPreference = "Continue"
Write-Output "===== Kernel-Power 41/42/1074 + System 6005/6008/6006/4688 (last 4 days) ====="
$from = (Get-Date).AddDays(-4)
Get-WinEvent -LogName System -ErrorAction SilentlyContinue |
  Where-Object { $_.TimeCreated -ge $from -and $_.Id -in 41,42,1074,6005,6006,6008 } |
  Sort-Object TimeCreated -Descending |
  ForEach-Object { Write-Output ($_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss") + "  id=" + $_.Id + "  " + $_.Message.Split("`r")[0].Substring(0, [Math]::Min(110, $_.Message.Length))) }
Write-Output ""
Write-Output "===== Task Scheduler operational history for bot tasks (last 4 days) ====="
try {
  Get-WinEvent -LogName "Microsoft-Windows-TaskScheduler/Operational" -ErrorAction Stop |
    Where-Object { $_.TimeCreated -ge $from -and ($_.Message -match "Expiry-Friday|Antigravity|Backfill|watchdog") } |
    Sort-Object TimeCreated -Descending |
    Select-Object -First 60 |
    ForEach-Object { Write-Output ($_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss") + "  " + $_.Message.Substring(0, [Math]::Min(160, $_.Message.Length))) }
} catch { Write-Output ("TaskScheduler/Operational: " + $_.Exception.Message) }
