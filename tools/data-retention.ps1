# data-retention.ps1 - keeps C:\Expiry-Friday-5x light (owner order 26-11-2026: "data should never keep growing").
# Rules (owner said yes to all 26-11 ~21:40):
#   ticks          EXPIRY TO EXPIRY (owner 30-11-2026): C: keeps every day after the monthly expiry before the last
#                  passed one (= last full expiry cycle + the running cycle; tools/expiry-cycle.js); older day-folders
#                  MOVE to E:\Expiry-Friday-5x-archive\ticks. Deleting the E: copies of expired cycles is a separate
#                  switch, -DeleteExpiredTicks (owner 30-11: "અત્યારે ડિલીટ ના કરો" - OFF until the owner turns it on).
#   ws-bars        keep newest 20 day entries on C:, older MOVE to E:\Expiry-Friday-5x-archive\ws-bars
#   iv-history     oi-*.jsonl older than 10 days -> gzip in place (.jsonl.gz), original removed after verify
#   raw-journal    *.jsonl / *.ndjson older than 7 days -> gzip in place, original removed after verify
#   *.bak / *.pre-* / *.stale-* under data, bt-data, config: older than 7 days -> delete
#   data-s3\e13-store, data-s3\e13-out-chunked: MOVE to E: archive (one time; E13 = NO EDGE)
# Default is a dry run (prints what it would do). -Apply does it. Log: data\logs\data-retention-YYYYMM.log
param([switch]$Apply, [switch]$DeleteExpiredTicks)
$ErrorActionPreference = 'Stop'
$Root = 'C:\Expiry-Friday-5x'
$Arch = 'E:\Expiry-Friday-5x-archive'
$Log = Join-Path $Root ('data\logs\data-retention-' + (Get-Date -Format 'yyyyMM') + '.log')
$now = Get-Date
$freed = 0
function Write-Note([string]$m) { $line = ('{0:yyyy-MM-dd HH:mm:ss} {1} {2}' -f (Get-Date), ($(if ($Apply) { 'APPLY' } else { 'DRY' })), $m); Write-Output $line; if ($Apply) { Add-Content -LiteralPath $Log -Value $line -Encoding utf8 } }
function Get-Size($p) { if (Test-Path -LiteralPath $p -PathType Leaf) { return (Get-Item -LiteralPath $p).Length }; return ((Get-ChildItem -LiteralPath $p -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) }
function Move-ToArchive($src, $sub) {
  $dst = Join-Path (Join-Path $Arch $sub) (Split-Path $src -Leaf)
  $sz = Get-Size $src
  Write-Note ("move {0:N1} MB {1} -> {2}" -f ($sz / 1MB), $src, $dst)
  if ($Apply) {
    New-Item -ItemType Directory -Force (Split-Path $dst -Parent) | Out-Null
    if (Test-Path -LiteralPath $dst) { $dst = $dst + '-' + (Get-Date -Format 'yyyyMMddHHmmss') }
    robocopy $src $dst /E /MOVE /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE) for $src" }
    if (Test-Path -LiteralPath $src) { Remove-Item -LiteralPath $src -Recurse -Force -ErrorAction SilentlyContinue }
  }
  $script:freed += $sz
}
function Compress-File($f) {
  $gz = $f.FullName + '.gz'
  if (Test-Path -LiteralPath $gz) { return }
  Write-Note ("gzip {0:N1} MB {1}" -f ($f.Length / 1MB), $f.FullName)
  if ($Apply) {
    $in = [IO.File]::OpenRead($f.FullName); $out = [IO.File]::Create($gz)
    $z = New-Object IO.Compression.GZipStream($out, [IO.Compression.CompressionLevel]::Optimal)
    try { $in.CopyTo($z) } finally { $z.Dispose(); $out.Dispose(); $in.Dispose() }
    # verify: decompressed length equals the original before removing it
    $chk = [IO.File]::OpenRead($gz); $zr = New-Object IO.Compression.GZipStream($chk, [IO.Compression.CompressionMode]::Decompress)
    $n = 0; $buf = New-Object byte[] 1048576
    try { while (($r = $zr.Read($buf, 0, $buf.Length)) -gt 0) { $n += $r } } finally { $zr.Dispose(); $chk.Dispose() }
    if ($n -ne $f.Length) { Remove-Item -LiteralPath $gz -Force; throw "gzip verify failed for $($f.FullName)" }
    $script:freed += $f.Length - (Get-Item -LiteralPath $gz).Length
    Remove-Item -LiteralPath $f.FullName -Force
  }
}
# 1 ticks: expiry to expiry (owner 30-11-2026). Cutoff from tools/expiry-cycle.js (market-calendar aware).
$t = Join-Path $Root 'data\ticks'
$cyc = $null
try { $cyc = (& node (Join-Path $Root 'tools\expiry-cycle.js')) | ConvertFrom-Json } catch { $cyc = $null }
if (-not $cyc -or -not $cyc.keepAfter) {
  Write-Note 'ticks: expiry cycle unknown (node / calendar) - ticks left untouched'
} else {
  Write-Note ("ticks: keep days after {0} (cycle {0} -> {1}, running to {2})" -f $cyc.keepAfter, $cyc.lastExpiry, $cyc.nextExpiry)
  if (Test-Path $t) { Get-ChildItem $t -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' -and $_.Name -le $cyc.keepAfter } | Sort-Object Name | ForEach-Object { Move-ToArchive $_.FullName 'ticks' } }
  # E: copies of expired cycles: deleted ONLY with -DeleteExpiredTicks -Apply (the owner's switch); otherwise reported
  $et = Join-Path $Arch 'ticks'
  if (Test-Path $et) {
    $old = @(Get-ChildItem $et -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}' -and $_.Name.Substring(0, 10) -le $cyc.keepAfter } | Sort-Object Name)
    $oldSz = 0; foreach ($o in $old) { $oldSz += (Get-Size $o.FullName) }
    if ($old.Count) {
      if ($DeleteExpiredTicks -and $Apply) {
        foreach ($o in $old) { Write-Note ("delete expired-cycle ticks {0:N1} MB {1}" -f ((Get-Size $o.FullName) / 1MB), $o.FullName); Remove-Item -LiteralPath $o.FullName -Recurse -Force }
        $script:freed += $oldSz
      } else {
        Write-Note ("ticks on E: from expired cycles (<= {0}): {1} day-folders {2}..{3}, {4:N2} GB - NOT deleted (needs -DeleteExpiredTicks -Apply, owner's switch)" -f $cyc.keepAfter, $old.Count, $old[0].Name, $old[-1].Name, ($oldSz / 1GB))
      }
    }
  }
}
# 2 ws-bars: keep newest 20 day entries (folders or files named by date)
$w = Join-Path $Root 'data\ema-scanner\ws-bars'
if (Test-Path $w) {
  $items = Get-ChildItem $w | Where-Object { $_.Name -match '\d{4}-\d{2}-\d{2}' }
  $keepDays = $items | ForEach-Object { [regex]::Match($_.Name, '\d{4}-\d{2}-\d{2}').Value } | Sort-Object -Unique -Descending | Select-Object -First 20
  $items | Where-Object { $keepDays -notcontains [regex]::Match($_.Name, '\d{4}-\d{2}-\d{2}').Value } | ForEach-Object { if ($_.PSIsContainer) { Move-ToArchive $_.FullName 'ws-bars' } else { Write-Note ("move file {0}" -f $_.FullName); if ($Apply) { $dd = Join-Path $Arch 'ws-bars'; New-Item -ItemType Directory -Force $dd | Out-Null; Move-Item -LiteralPath $_.FullName -Destination $dd -Force }; $script:freed += $_.Length } } }
# 3 iv-history oi-*.jsonl older than 10 days -> gzip
$iv = Join-Path $Root 'data\ema-scanner\iv-history'
if (Test-Path $iv) { Get-ChildItem $iv -File -Filter 'oi-*.jsonl' | Where-Object { $_.LastWriteTime -lt $now.AddDays(-10) } | ForEach-Object { Compress-File $_ } }
# 4 raw-journal *.jsonl / *.ndjson older than 7 days -> gzip
$rj = Join-Path $Root 'data\raw-journal'
if (Test-Path $rj) { Get-ChildItem $rj -Recurse -File | Where-Object { $_.Extension -in '.jsonl', '.ndjson', '.json', '.log' -and $_.LastWriteTime -lt $now.AddDays(-7) } | ForEach-Object { Compress-File $_ } }
# 5 backup-like files older than 7 days -> delete
foreach ($b in 'data', 'bt-data', 'config') {
  $p = Join-Path $Root $b
  Get-ChildItem $p -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '\.bak|\.pre-|\.stale-' -and $_.LastWriteTime -lt $now.AddDays(-7) } | ForEach-Object { Write-Note ("delete {0:N1} MB {1}" -f ($_.Length / 1MB), $_.FullName); $script:freed += $_.Length; if ($Apply) { Remove-Item -LiteralPath $_.FullName -Force } }
}
# 6 one-time: finished S3 E13 stores -> E: archive
foreach ($e in 'data-s3\e13-store', 'data-s3\e13-out-chunked') { $p = Join-Path $Root $e; if (Test-Path $p) { Move-ToArchive $p 'data-s3' } }
Write-Note ("freed on C: {0:N2} GB" -f ($freed / 1GB))
