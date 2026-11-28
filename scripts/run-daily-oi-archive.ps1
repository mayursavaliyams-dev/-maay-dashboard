# Claude-Daily-OI-Archive: digest held bot OI day-files into compact per-contract
# digests (data/daily-oi-archive/). RESEARCH-ONLY: no Dhan calls, no network,
# no bot restart, writes only under data/daily-oi-archive/. Idempotent:
# existing day digests are skipped, never overwritten.
$root = "C:\Users\Admin\Downloads\Expiry-Friday-5x"
$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) { $node = "node" }
& $node "$root\tools\daily-oi-archive.js" --all 2>&1 | Out-File "$root\data\daily-oi-archive\task-log.txt" -Append
exit 0
