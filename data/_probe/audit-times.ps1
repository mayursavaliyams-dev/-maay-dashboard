$ErrorActionPreference = 'SilentlyContinue'
Write-Output '==== process start times (bot PIDs) ===='
Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -in 21340,6552,21500,21480,20672 } | ForEach-Object {
  Write-Output ('pid ' + $_.ProcessId + ' created ' + $_.CreationDate + ' | ' + $_.CommandLine)
}
Write-Output ''
Write-Output '==== system boot time ===='
$os = Get-CimInstance Win32_OperatingSystem
Write-Output ('LastBootUpTime: ' + $os.LastBootUpTime)
Write-Output ('current local: ' + (Get-Date))
Write-Output ''
Write-Output '==== port 3000 / 3100 owners ===='
Get-NetTCPConnection -LocalPort 3000,3100 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess)
  Write-Output ('port ' + $_.LocalPort + ' owned by pid ' + $_.OwningProcess + ' (' + $p.Name + ' ' + $p.CommandLine + ')')
}
