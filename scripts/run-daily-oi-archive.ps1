# Claude-Daily-OI-Archive: digest held bot OI day-files into compact per-contract
# digests (data/daily-oi-archive/). RESEARCH-ONLY: no Dhan calls, no network,
# no bot restart, writes only under data/daily-oi-archive/. Idempotent:
# existing day digests are skipped, never overwritten.
param([switch]$DryRun)
$root = Split-Path -Parent $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCommand) { $nodeCommand.Source } else { 'node' }
$script = Join-Path $root 'tools\daily-oi-archive.js'
$log = Join-Path $root 'data\daily-oi-archive\task-log.txt'
if ($DryRun) {
  [pscustomobject]@{ mode = 'DRY_RUN'; root = $root; node = $node; script = $script; log = $log } | ConvertTo-Json -Compress
  exit 0
}
& $node $script --all 2>&1 | Out-File -LiteralPath $log -Append
exit 0
