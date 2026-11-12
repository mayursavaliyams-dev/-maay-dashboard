$ErrorActionPreference='Continue'
$all=Get-CimInstance -ClassName MSFT_ScheduledTask
foreach($t in $all){
  $full=$t.TaskPath + $t.Name
  if($full -like '*Expiry*' -or $full -like '*EF5X*'){
    $tb=$t.TaskPath.ToByteArray()
    $hex=($tb | ForEach-Object { '{0:x2}' -f $_ }) -join ' '
    Write-Output ("RAWPATH: [" + $t.TaskPath + $t.Name + "]")
    Write-Output ("HEX: " + $hex)
  }
}
