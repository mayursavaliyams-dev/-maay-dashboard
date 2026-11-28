# Read-only: size of each folder via robocopy /L (lists, copies nothing).
param([string[]]$Paths)
foreach ($p in $Paths) {
  if (-not (Test-Path -LiteralPath $p)) { continue }
  $out = & robocopy $p 'C:\__nonexistent_target__' /L /S /NJH /BYTES /NFL /NDL /NC /NS /XJ /R:0 /W:0 2>$null
  $line = $out | Where-Object { $_ -match '^\s*Bytes\s*:' } | Select-Object -First 1
  $b = if ($line) { [int64](($line -split '\s+') | Where-Object { $_ -match '^\d+$' } | Select-Object -First 1) } else { 0 }
  '{0,8:N1} GB  {1}' -f ($b / 1GB), $p
}
