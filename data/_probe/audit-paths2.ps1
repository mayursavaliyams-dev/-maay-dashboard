$ErrorActionPreference='Continue'
$all = Get-ScheduledTask
foreach ($t in $all) {
  $joined = $t.TaskPath + $t.Name
  if ($joined -like '*EVENTS*' -or $joined -like '*OUTLOOK*' -or $joined -like '*opening-drive*' -or $joined -like '*RESULTS*' -or $joined -like '*results-watch*' -or ($joined -like '*watchdog*' -and $joined -notlike '*OneDrive*')) {
    $b = [System.Text.Encoding]::UTF8.GetBytes($joined)
    $hex = [System.BitConverter]::ToString($b)
    Write-Output ("TASK joined=[" $joined "] state=" $t.State)
    Write-Output ("  hex=" $hex)
  }
}
