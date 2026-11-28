$ErrorActionPreference='Continue'
# 1. byte-level look at TaskPath from Get-ScheduledTask
$all=Get-ScheduledTask | Where-Object { ($_.TaskPath -replace '\','') -match 'Expiry|EF5X' }
foreach($t in $all){
  $raw=$t.TaskPath
  $hex=([System.Text.Encoding]::UTF8.GetBytes($raw) | ForEach-Object { '{0:x2}' -f $_ }) -join ' '
  Write-Output ("RAW [" + $raw + $t.Name + "] len=" + $raw.Length + " hex=" + $hex)
}
# 2. WMI namespace export
$wmi=Get-WmiObject -Namespace "root\Microsoft\Wmi" -Class __ScheduledTask
$wmi=$wmi | Where-Object { ($_.TaskPath + $_.Name) -match 'Expiry-Friday-5x|EF5X|Antigravity|StockPaper' }
foreach($t in $wmi){
  $full=$t.TaskPath + $t.Name
  $safe=$full -replace '[\\/:*?"<>|]','_'
  $f="C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe\WMI_$safe.xml"
  Set-Content -Path $f -Value $t.XML -Encoding ASCII
  Write-Output ("WMI " + $full + " state=" + $t.State + " -> " + $f)
}
Write-Output "WMICOUNT=" + (@($wmi)).Count
