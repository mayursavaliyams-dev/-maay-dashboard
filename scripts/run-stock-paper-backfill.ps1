# Hidden Task Scheduler entry point for the owner-authorized, resumable download.
# Node enforces time, storage, shared budget, source identity and authentication gates.
$ErrorActionPreference = 'Stop'
$BackfillRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $BackfillRoot
$BackfillNode = (Get-Command node -ErrorAction Stop).Source
$BackfillScript = Join-Path $BackfillRoot 'tools\stock-paper-backfill.js'
$BackfillLog = Join-Path $BackfillRoot 'bt-data\stock-paper-1m-20261020\worker-console.log'
Add-Content -LiteralPath $BackfillLog -Encoding utf8 -Value ("[launcher] start {0:o}" -f (Get-Date))
$BackfillExitCode = 1
$BackfillErrorPreference = $ErrorActionPreference
try {
    # Windows PowerShell 5 turns native stderr into NativeCommandError records.
    # safe-write emits routine new-file warnings there; they must be logged, not
    # terminate an otherwise healthy worker. Keep file-write failures terminating.
    $ErrorActionPreference = 'Continue'
    & $BackfillNode $BackfillScript run --yes-call-dhan 2>&1 |
        ForEach-Object { $_.ToString() } |
        Out-File -LiteralPath $BackfillLog -Append -Encoding utf8 -ErrorAction Stop
    if ($null -eq $LASTEXITCODE) { throw 'Backfill worker returned no exit code' }
    $BackfillExitCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $BackfillErrorPreference
}
Add-Content -LiteralPath $BackfillLog -Encoding utf8 -Value ("[launcher] exit {0:o} code={1}" -f (Get-Date), $BackfillExitCode)
exit $BackfillExitCode
