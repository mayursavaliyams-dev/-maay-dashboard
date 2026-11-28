$ErrorActionPreference = "Continue"
Write-Output "===== System log 11-07 09:00..14:00 local (power/restart-relevant ids) ====="
$from = Get-Date "2026-11-07 09:00:00"
$events = Get-WinEvent -FilterHashtable @{ LogName='System'; StartTime=$from } -ErrorAction SilentlyContinue |
  Where-Object { $_.Id -in 41,42,6005,6006,6008,1074,107,7036 }
$events | Sort-Object TimeCreated | ForEach-Object {
  $m = ($_.Message -replace "`r`n"," ")
  $short = if ($m.Length -gt 130) { $m.Substring(0,130) } else { $m }
  Write-Output ($_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss") + "  id=" + $_.Id + "  " + $short)
}
Write-Output ""
Write-Output "===== Shutdown/Eventlog service start on 11-07 ====="
$svc = Get-WinEvent -FilterHashtable @{ LogName='System'; StartTime=(Get-Date '2026-11-07 00:00:00'); Id=@(6005) } -ErrorAction SilentlyContinue
$svc | Sort-Object TimeCreated | ForEach-Object { Write-Output ($_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss") + "  id=6005 service start") }
