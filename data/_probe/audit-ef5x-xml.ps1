$ErrorActionPreference='Continue'
$out='C:\Users\Admin\Downloads\Expiry-Friday-5x\data\_probe'
$ts=@('EF5X-S1-NOTE','EF5X-S1-PLAN','EF5X-S1-PUSH','EF5X-S1-REPORT','EF5X-S1-TOKEN','EF5X-S2-PART','EF5X-S3-PART','EF5X-S2-LOOP','EF5X-S3-LOOP','EF5X-S1-LOOP','EF5X-S3-LOOP-WEEKEND','EF5X-CATCHUP')
foreach($t in $ts){
  $f=Join-Path $out ("EFXML_$t.xml")
  & schtasks.exe /Query /TN ("\EF5X\" + $t) /XML *> $f
  $c=Get-Content $f -Raw
  if($c -match 'ERROR'){ Write-Output ("ERR " + $t) } else { Write-Output ("OK  " + $t + " " + $c.Length) }
}
