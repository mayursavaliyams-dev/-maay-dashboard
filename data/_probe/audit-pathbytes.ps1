$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all=Get-ScheduledTask
foreach($t in $all){
  $j=$t.TaskPath + $t.Name
  # Use Ordinal comparison to avoid culture mangling
  if([string]::IndexOf($j,'Expiry',0) -ge 0 -or [string]::IndexOf($j,'EF5X',0) -ge 0 -or [string]::IndexOf($j,'Antigravity',0) -ge 0 -or [string]::IndexOf($j,'Codex',0) -ge 0){
    $hex=[System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($j))
    Write-Output ('RAW=' + $hex)
  }
}
Write-Output 'END'
