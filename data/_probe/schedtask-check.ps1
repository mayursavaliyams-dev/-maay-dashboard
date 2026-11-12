$t = Get-ScheduledTask -TaskName 'Codex-StockPaper-Backfill-1m'
$t.Actions | ForEach-Object { Write-Output ('EXECUTE: ' + $_.Execute); Write-Output ('ARGS: ' + $_.Arguments); Write-Output ('WD: ' + $_.WorkingDirectory) }
$t.Triggers | ForEach-Object { Write-Output ('TRIGGER: ' + $_.PullStart() + ' | type=' + $_.TriggerType) }
$p = $t.Principal
Write-Output ('PRINCIPAL: user=' + $p.UserId + ' logon=' + $p.LogonType + ' runLevel=' + $p.RunLevel)
$info = Get-ScheduledTaskInfo $t
Write-Output ('LASTRUN: ' + $info.LastRunTime + ' result=' + $info.LastTaskResult)
Write-Output ('NEXTRUN: ' + $info.NextRunTime)
$proc = Get-Process -Id 21728 -ErrorAction SilentlyContinue
if ($proc) { Write-Output ('PID21728: ALIVE ' + $proc.ProcessName + ' created ' + $proc.StartTime) } else { Write-Output 'PID21728: not running' }
