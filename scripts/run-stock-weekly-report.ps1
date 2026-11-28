# Task Scheduler invokes this entry point with a hidden, non-interactive window.
# Offline reporting only. No bot restart, account access, downloads or orders.
$ErrorActionPreference = 'Stop'
$WeeklyRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $WeeklyRoot
$WeeklyNode = (Get-Command node -ErrorAction Stop).Source
$WeeklyScript = Join-Path $WeeklyRoot 'tools\stock-weekly-report.js'
if (-not (Test-Path -LiteralPath $WeeklyScript -PathType Leaf)) { throw 'Weekly report worker is missing' }
$WeeklyOut = [IO.Path]::GetFullPath((Join-Path $WeeklyRoot 'outputs\stock-weekly-reports'))
$WeeklyLog = [IO.Path]::GetFullPath((Join-Path $WeeklyOut 'worker.log'))
if (-not $WeeklyOut.StartsWith($WeeklyRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Report output escaped project root' }
New-Item -ItemType Directory -Path $WeeklyOut -Force | Out-Null
# Keep prior history. A bounded active console log is archived, never deleted.
if ((Test-Path -LiteralPath $WeeklyLog) -and (Get-Item -LiteralPath $WeeklyLog).Length -ge 5MB) {
    $WeeklyArchiveDir = [IO.Path]::GetFullPath((Join-Path $WeeklyOut 'console-archive'))
    $WeeklyArchive = [IO.Path]::GetFullPath((Join-Path $WeeklyArchiveDir ('worker-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '-' + [Guid]::NewGuid().ToString('N') + '.log')))
    if (-not $WeeklyLog.StartsWith($WeeklyOut.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or
        -not $WeeklyArchive.StartsWith($WeeklyOut.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected log archive target' }
    New-Item -ItemType Directory -Path $WeeklyArchiveDir -Force | Out-Null
    Move-Item -LiteralPath $WeeklyLog -Destination $WeeklyArchive -ErrorAction Stop
}
Add-Content -LiteralPath $WeeklyLog -Encoding utf8 -Value ("[launcher] start {0:o}; latest=5 completed regular sessions; offline" -f (Get-Date))
$WeeklyExitCode = 1
$WeeklyLines = 0
$WeeklyDropped = 0
$WeeklyTruncated = 0
$WeeklyErrorPreference = $ErrorActionPreference
try {
    # Windows PowerShell 5 wraps native stderr in NativeCommandError. A warning
    # must not terminate a healthy worker. Log I/O errors remain terminating.
    $ErrorActionPreference = 'Continue'
    & $WeeklyNode $WeeklyScript --project-root $WeeklyRoot --latest 5 --out $WeeklyOut 2>&1 |
        ForEach-Object {
            $WeeklyLine = $_.ToString()
            if ($WeeklyLines -lt 500) {
                if ($WeeklyLine.Length -gt 4096) { $WeeklyLine = $WeeklyLine.Substring(0, 4096) + ' [console line truncated]'; $WeeklyTruncated++ }
                $WeeklyLines++
                $WeeklyLine
            } else { $WeeklyDropped++ }
        } |
        Out-File -LiteralPath $WeeklyLog -Append -Encoding utf8 -ErrorAction Stop
    if ($null -eq $LASTEXITCODE) { throw 'Weekly worker returned no exit code' }
    $WeeklyExitCode = [int]$LASTEXITCODE
} finally {
    $ErrorActionPreference = $WeeklyErrorPreference
}
Add-Content -LiteralPath $WeeklyLog -Encoding utf8 -Value ("[launcher] exit {0:o}; code={1}; omittedConsoleLines={2}; truncatedConsoleLines={3}" -f (Get-Date), $WeeklyExitCode, $WeeklyDropped, $WeeklyTruncated)
exit $WeeklyExitCode
