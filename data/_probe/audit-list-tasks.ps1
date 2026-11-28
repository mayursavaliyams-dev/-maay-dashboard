$ErrorActionPreference = 'SilentlyContinue'
$targets = @()
foreach ($p in 'Antigravity*', 'Codex*', 'Expiry*') {
  $t = Get-ScheduledTask | Where-Object { $_.TaskName -like $p }
  $targets += $t
}
foreach ($t in $targets) {
  $info = Get-ScheduledTaskInfo -TaskName $t.TaskName
  Write-Output ('==== TASK: ' + $t.TaskName + ' ====')
  Write-Output ('State: ' + $t.State + '  (Enabled=' + $t.Enabled + ')')
  Write-Output ('LastRun: ' + $info.LastRunTime + '  LastResult: ' + $info.LastTaskResult + '  NextRun: ' + $info.NextRunTime)
  Write-Output ('Created: ' + $info.CreationTime + '  LastRunDuration(ms): ' + $info.LastRunDuration)
  $st = Get-ScheduledTask -TaskName $t.TaskName
  foreach ($a in $st.Actions) {
    Write-Output ('ACTION: exe=' + $a.Execute + '  args=' + $a.Arguments + '  cwd=' + $a.WorkingDirectory + '  psi=' + $a.PowerShell)
  }
  foreach ($trig in $st.Triggers) {
    $line = 'TRIGGER: type=' + $trig.CimClass.CimClassName
    if ($trig.StartBoundary) { $line += ' start=' + $trig.StartBoundary }
    if ($trig.Repetition) {
      $line += ' repInterval=' + $trig.Repetition.Interval + ' repDur=' + $trig.Repetition.Duration + ' repEndBoundary=' + $trig.Repetition.EndBoundary
    }
    if ($trig.WeeklyDays) { $line += ' weeklyDays=' + $trig.WeeklyDays }
    if ($trig.Delay) { $line += ' delay=' + $trig.Delay }
    if ($trig.EndBoundary) { $line += ' end=' + $trig.EndBoundary }
    Write-Output $line
  }
  foreach ($cond in @($st.Settings)) {
    Write-Output ('SETTINGS: WakeToRun=' + $cond.WakeToRun + ' AllowStartIfOnBatteries=' + $cond.StartWhenAvailable + ' DOWriteIfIdle=' + $cond.DisallowStartIfOnBatteries + ' MIO=' + $cond.MultipleInstances)
  }
  Write-Output ''
}
Write-Output '==== ROOT-LEVEL + ALL NON-DEFAULT-FOLDER TASKS NAMED LIKE BOT/EF5X/WHOTAG ===='
Get-ScheduledTask | Where-Object { $_.TaskPath -ne '\'} | Where-Object { $_.TaskName -match 'EF5X|Antigravity|Expiry|Bot|Whotag|Watchdog' } | ForEach-Object {
  $i = Get-ScheduledTaskInfo -TaskName $_.TaskName
  Write-Output ('PATH=' + $_.TaskPath + ' Name=' + $_.TaskName + ' State=' + $_.State + ' LastRun=' + $i.LastRunTime + ' LastResult=' + $i.LastTaskResult + ' NextRun=' + $i.NextRunTime)
}
