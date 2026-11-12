$ErrorActionPreference='Continue'
$all=Get-ScheduledTask | Where-Object { ($_.TaskPath -replace '\\','') -match 'Expiry|EF5X' }
foreach($t in $all){
  $raw=$t.TaskPath
  $hex=([System.Text.Encoding]::UTF8.GetBytes($raw) | ForEach-Object { '{0:x2}' -f $_ }) -join ' '
  Write-Output ("RAW [" + $raw + $t.Name + "] len=" + $raw.Length + " hex=" + $hex)
}
