$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$all=Get-ScheduledTask
foreach($t in $all){
  $j=$t.TaskPath + $t.Name
  if($j.IndexOf('Expiry', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or $j.IndexOf('EF5X', [System.StringComparison]::Ordinal) -ge 0){
    $hexP=[System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($t.TaskPath))
    $hexN=[System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($t.Name))
    Write-Output ('JOINED=' + $j + ' state=' + $t.State)
    Write-Output ('  pathHex=' + $hexP)
    Write-Output ('  nameHex=' + $hexN)
  }
}
Write-Output 'TOTAL=' + $all.Count
