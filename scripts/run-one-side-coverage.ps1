# Task Scheduler entry point: one-side tracking scoreboard, one process for the whole session (hidden, non-interactive).
# Asks the running bot on loopback only (memory-only routes). No Dhan, no AI, no orders, no bot restart.
$ErrorActionPreference = 'Stop'
$OsRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $OsRoot
$OsNode = (Get-Command node -ErrorAction Stop).Source
$OsScript = Join-Path $OsRoot 'tools\one-side-coverage.js'
if (-not (Test-Path -LiteralPath $OsScript -PathType Leaf)) { throw 'one-side coverage tool is missing' }
$OsLogDir = Join-Path $OsRoot 'data\logs'
New-Item -ItemType Directory -Path $OsLogDir -Force | Out-Null
# one log per month; older months stay on disk (nothing is deleted)
$OsLog = Join-Path $OsLogDir ('one-side-coverage-' + (Get-Date -Format 'yyyyMM') + '.log')
Add-Content -LiteralPath $OsLog -Encoding utf8 -Value ("[launcher] start {0:o}" -f (Get-Date))
$OsExit = 1
$OsPref = $ErrorActionPreference
try {
    # Windows PowerShell 5 wraps native stderr in NativeCommandError; a warning must not kill a healthy worker.
    $ErrorActionPreference = 'Continue'
    & $OsNode $OsScript --loop 2>&1 | ForEach-Object { Add-Content -LiteralPath $OsLog -Encoding utf8 -Value $_.ToString() }
    if ($null -ne $LASTEXITCODE) { $OsExit = [int]$LASTEXITCODE }
} finally {
    $ErrorActionPreference = $OsPref
}
Add-Content -LiteralPath $OsLog -Encoding utf8 -Value ("[launcher] exit {0:o}; code={1}" -f (Get-Date), $OsExit)
exit $OsExit
