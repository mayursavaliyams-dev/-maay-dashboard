# Task Scheduler entry point for the daily F&O event database refresh (hidden, non-interactive).
# NSE public bhavcopy download + local import/study/snapshot/backup. No Dhan, no AI, no orders, no bot restart.
$ErrorActionPreference = 'Stop'
$EvRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $EvRoot
$EvNode = (Get-Command node -ErrorAction Stop).Source
$EvScript = Join-Path $EvRoot 'tools\event-db-daily.js'
if (-not (Test-Path -LiteralPath $EvScript -PathType Leaf)) { throw 'event-db daily worker is missing' }
$EvLogDir = Join-Path $EvRoot 'data\logs'
New-Item -ItemType Directory -Path $EvLogDir -Force | Out-Null
# one console log per month; older months stay on disk (nothing is deleted)
$EvLog = Join-Path $EvLogDir ('event-db-daily-' + (Get-Date -Format 'yyyyMM') + '.log')
Add-Content -LiteralPath $EvLog -Encoding utf8 -Value ("[launcher] start {0:o}" -f (Get-Date))
$EvExit = 1
$EvPref = $ErrorActionPreference
try {
    # Windows PowerShell 5 wraps native stderr in NativeCommandError; a warning must not kill a healthy worker.
    $ErrorActionPreference = 'Continue'
    & $EvNode $EvScript 2>&1 | ForEach-Object { $_.ToString() } | Select-Object -First 400 |
        Out-File -LiteralPath $EvLog -Append -Encoding utf8
    if ($null -ne $LASTEXITCODE) { $EvExit = [int]$LASTEXITCODE }
} finally {
    $ErrorActionPreference = $EvPref
}
Add-Content -LiteralPath $EvLog -Encoding utf8 -Value ("[launcher] exit {0:o}; code={1}" -f (Get-Date), $EvExit)
exit $EvExit
