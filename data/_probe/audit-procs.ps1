$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'"
foreach ($p in $procs) {
  Write-Output ("PID " + $p.ProcessId + " | " + $p.CreationDate + " | " + $p.CommandLine)
}
Write-Output "=== TCP LISTENING ==="
netstat -ano | Select-String 'LISTENING' | ForEach-Object { $_.Line } | Sort-Object -Unique
