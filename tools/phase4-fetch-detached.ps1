# Starts tools/phase4-fetch-supervisor.js DETACHED (Win32_Process.Create, the start-bot.ps1 pattern): WmiPrvSE is the
# parent, so closing this terminal or the agent session cannot kill it. Output: bt-data/phase4/logs/supervisor-console.log
# Resumable: run it again after a reboot; the fetch skips every cached window.
param([string]$NotBefore = '2026-10-11 00:05', [string]$Until = '2026-10-12 08:30', [switch]$DryRun)
$Root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$log = Join-Path $Root 'bt-data\phase4\logs\supervisor-console.log'
$script = Join-Path $Root 'tools\phase4-fetch-supervisor.js'
$line = 'cmd.exe /c ""{0}" "{1}" --not-before "{2}" --until "{3}" >> "{4}" 2>&1"' -f $node, $script, $NotBefore, $Until, $log
if ($DryRun) {
  [pscustomobject]@{ mode = 'DRY_RUN'; root = $Root; node = $node; script = $script; workingDirectory = $Root; commandLine = $line } | ConvertTo-Json -Compress
  exit 0
}
$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*phase4-fetch-supervisor*' })
if ($running.Count -gt 0) { Write-Host ("already running: pid {0}" -f $running[0].ProcessId); exit 0 }
$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]7 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $line; CurrentDirectory = $Root; ProcessStartupInformation = $si }
Write-Host ("Win32_Process.Create return {0}, pid {1}" -f $r.ReturnValue, $r.ProcessId)
