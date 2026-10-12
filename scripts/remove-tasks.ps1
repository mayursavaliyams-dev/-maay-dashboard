<#
  remove-tasks.ps1 - AUTO-START KIT: unregister every task in \EF5X\ (stops all automatic runs).
  A run already in progress keeps going until it ends or hits its 45-min timeout. ASCII only.
#>
$ErrorActionPreference = 'Stop'
$tasks = @(Get-ScheduledTask -TaskPath '\EF5X\' -ErrorAction SilentlyContinue)
if ($tasks.Count -eq 0) { Write-Host 'No tasks in \EF5X\ - nothing to remove.'; exit 0 }
foreach ($t in $tasks) {
  Unregister-ScheduledTask -TaskPath $t.TaskPath -TaskName $t.TaskName -Confirm:$false
  Write-Host ('removed {0}{1}' -f $t.TaskPath, $t.TaskName)
}
try {   # remove the now-empty folder (best effort)
  $svc = New-Object -ComObject 'Schedule.Service'; $svc.Connect()
  $svc.GetFolder('\').DeleteFolder('EF5X', 0)
} catch { }
Write-Host ('{0} tasks removed. Automatic S1/S2/S3 runs are OFF.' -f $tasks.Count)
