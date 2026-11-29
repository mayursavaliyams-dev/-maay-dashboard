# Task Scheduler entry point (Claude-Improve-Research, Mon-Fri 16:20): the alert research that fills
# data/alert-report/improve.json (Alert Report -> Improvement tab, Improvement Task page).
# Reads the running bot's scorecard on loopback + held 1-min files. No Dhan, no AI, no orders, no bot restart.
$ErrorActionPreference = 'Stop'
$IrRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $IrRoot
Get-ChildItem env: | Where-Object { $_.Name -like 'ANTHROPIC_*' -or $_.Name -like 'CLAUDE*' } | ForEach-Object { Remove-Item ('env:' + $_.Name) }
$IrNode = (Get-Command node -ErrorAction Stop).Source
$IrScript = Join-Path $IrRoot 'tools\improve-research.js'
if (-not (Test-Path -LiteralPath $IrScript -PathType Leaf)) { throw 'improve-research tool is missing' }
$IrLogDir = Join-Path $IrRoot 'data\logs'
New-Item -ItemType Directory -Path $IrLogDir -Force | Out-Null
# one log per month; older months stay on disk (nothing is deleted)
$IrLog = Join-Path $IrLogDir ('improve-research-' + (Get-Date -Format 'yyyyMM') + '.log')
Add-Content -LiteralPath $IrLog -Encoding utf8 -Value ("[launcher] start {0:o}" -f (Get-Date))
$IrExit = 1
$IrPref = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    & $IrNode $IrScript 2>&1 | ForEach-Object { Add-Content -LiteralPath $IrLog -Encoding utf8 -Value $_.ToString() }
    if ($null -ne $LASTEXITCODE) { $IrExit = [int]$LASTEXITCODE }
} finally {
    $ErrorActionPreference = $IrPref
}
Add-Content -LiteralPath $IrLog -Encoding utf8 -Value ("[launcher] exit {0:o}; code={1}" -f (Get-Date), $IrExit)
exit $IrExit
