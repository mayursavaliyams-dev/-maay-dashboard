$ErrorActionPreference='Continue'
$all = Get-ScheduledTask
foreach ($t in $all) {
  $p = $t.TaskPath
  $n = $t.Name
  $joined = $p + $n
  # match on the plain string pieces that surely exist
  if ($joined -like '*EVENTS*' -or $joined -like '*OUTLOOK*' -or $joined -like '*opening-drive*' -or $joined -like '*RESULTS*' -or $joined -like '*results-watch*' -or ($joined -like '*watchdog*' -and $joined -notlike '*OneDrive*')) {
    $hexP = [System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($p))
    $hexN = [System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($n))
    Write-Output ("TASK: joined=[" + $joined + "] state=" + $t.State)
    Write-Output ("  pathHex=" + $hexP)
    Write-Output ("  nameHex=" + $hexN)
  }
}
