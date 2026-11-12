$ErrorActionPreference='Continue'
Write-Output "=== BOOT INFO ==="
$os = Get-CimInstance Win32_OperatingSystem
Write-Output ("LastBoot: " + $os.LastBootUpTime + " | BootTime: " + $os.LocalDateTime)
Write-Output ""
Write-Output "=== TRIGGER TYPES (raw) ==="
$names = @('Antigravity-Bot-Auto-Start','AntigravityBot-Server','AntigravityBot-Tunnel','Codex-StockPaper-Backfill-1m','Expiry5x-AutoStart')
foreach($n in $names){
  $t = Get-ScheduledTask -TaskName $n
  $trs = @($t.Triggers | ForEach-Object { "type=[" + $_.TriggerType + "]" })
  Write-Output ($n + " : " + ($trs -join " ; "))
}
Write-Output ""
Write-Output "=== TASK SCHEDULER EVENT LOG (today, bot tasks only) ==="
$ev = Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-TaskScheduler/Operational'; Id=106,107,200,201,202,203,300,301,302} -ErrorAction SilentlyContinue | Where-Object {
  $_.TimeCreated -gt (Get-Date).Date
} | Sort-Object TimeCreated
foreach($e in $ev){
  $msg = $e.Message
  if($msg -match 'Antigravity|Expiry-Friday-5x|EF5X|Codex|StockPaper'){
    Write-Output ("[" + $e.TimeCreated + "] id=" + $e.Id + " " + ($msg -split "\r?\n")[0..1] -join " | ")
  }
}
Write-Output "=== DONE ==="
