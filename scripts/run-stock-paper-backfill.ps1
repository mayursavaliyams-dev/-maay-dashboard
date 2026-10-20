# Hidden Task Scheduler entry point for the owner-authorized, resumable download.
# Node enforces time, storage, shared budget, source identity and authentication gates.
$ErrorActionPreference = 'Stop'
$BackfillRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $BackfillRoot
$BackfillNode = (Get-Command node -ErrorAction Stop).Source
$BackfillScript = Join-Path $BackfillRoot 'tools\stock-paper-backfill.js'
$BackfillLog = Join-Path $BackfillRoot 'bt-data\stock-paper-1m-20261020\worker-console.log'
& $BackfillNode $BackfillScript run --yes-call-dhan 2>&1 | Out-File -LiteralPath $BackfillLog -Append -Encoding utf8
exit $LASTEXITCODE
