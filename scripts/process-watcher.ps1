# process-watcher.ps1 - records HOW and AROUND WHAT the bot's server.js process ended (owner 28-11-2026:
# "process watcher"). READ ONLY: it never stops, starts or changes any process. ASCII ONLY (Windows
# PowerShell reads a .ps1 without a BOM as ANSI).
#
# Why: on 27-11 16:33 and 28-11 16:45 server.js vanished with nothing in server.log, crash.log or the
# Windows event logs; the watchdog only saw "no server.js process". A crash, an out-of-memory abort and
# a kill by another program look the same from outside. This watcher holds an open handle on the
# server.js process, so when it ends Windows still tells us its EXIT CODE, and it keeps a 3-minute
# memory of every new process (name / pid / parent), with the command line kept only when it mentions kill / stop / taskkill / server.js / start-bot
# / restart (who could have ended it).
#
# Output (data\logs\):
#   process-watch.log            one line per event (attach, exit, suspicious process started)
#   process-watch-deaths.jsonl   one JSON object per server.js end: exitCode (dec + hex) + likely meaning,
#                                uptime, last memory seen, the suspicious processes of the last 180 s
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\process-watcher.ps1 [-Match 'server\.js'] [-Once]
#   -Match  regex on the node command line (tests point it at a dummy process)
#   -Once   stop after the first recorded end (tests)
# One instance only (named mutex). No broker, no orders, no tokens; command lines are cut to 300 chars.

param(
    [string] $Match = 'node(\.exe)?"?\s+server\.js(\s|$)',
    [string] $LogDir = '',
    [switch] $Once
)
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
if (-not $LogDir) { $LogDir = Join-Path $Root 'data\logs' }
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }
$Log = Join-Path $LogDir 'process-watch.log'
$Deaths = Join-Path $LogDir 'process-watch-deaths.jsonl'
function Say([string] $m) { Add-Content -Path $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) }

$mutexName = 'Global\ClaudeProcessWatcher_' + ([Math]::Abs($Match.GetHashCode()))
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
if (-not $mutex.WaitOne(0)) { exit 0 }   # another watcher already runs for this target

# exit codes seen on Windows for a node process, and what they usually mean
function Hex([int64] $code) {
    $b = [BitConverter]::GetBytes([int64]$code)              # little-endian; the low 4 bytes are the Win32 exit code
    return '0x' + ('{0:X2}{1:X2}{2:X2}{3:X2}' -f $b[3], $b[2], $b[1], $b[0])
}
function Meaning([string] $hex) {
    switch ($hex) {
        '0x00000000' { return 'clean exit (graceful shutdown or process.exit(0))' }
        '0x00000001' { return 'exit 1: process.exit(1) / uncaught error, OR taskkill /F' }
        '0x00000086' { return 'abort (134): V8 fatal error, usually JavaScript heap out of memory' }
        '0xFFFFFFFF' { return 'killed: Stop-Process -Force / .NET Kill (TerminateProcess -1)' }
        '0xC0000005' { return 'native crash: access violation (a native module such as sqlite)' }
        '0xC0000409' { return 'native crash: stack buffer overrun / fail-fast abort' }
        '0xC00000FD' { return 'native crash: stack overflow' }
        '0xC000013A' { return 'Ctrl+C / console closed' }
        '0x40010004' { return 'Windows ended it (logoff or shutdown)' }
        default      { return 'unknown code - see hex value' }
    }
}

$SUSPECT = '(?i)(taskkill|stop-process|kill\b|\.kill\(|server\.js|start-bot|restart|shutdown)'
$recent = New-Object System.Collections.ArrayList   # @{ at, pid, ppid, name, cmd }
$query = "SELECT * FROM __InstanceCreationEvent WITHIN 1 WHERE TargetInstance ISA 'Win32_Process'"
try { Register-CimIndicationEvent -Query $query -SourceIdentifier 'PW_Create' -ErrorAction Stop | Out-Null; Say 'watching process starts (WMI, 1 s)' }
catch { Say ('process-start watch unavailable: ' + $_.Exception.Message) }

function Drain() {
    foreach ($e in @(Get-Event -SourceIdentifier 'PW_Create' -ErrorAction SilentlyContinue)) {
        $ti = $e.SourceEventArgs.NewEvent.TargetInstance
        Remove-Event -EventIdentifier $e.EventIdentifier -ErrorAction SilentlyContinue
        $cmd = [string]$ti.CommandLine
        if ($cmd -match 'process-watcher\.ps1') { continue }
        $sus = $cmd -match $SUSPECT
        $row = @{ at = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss'); pid = [int]$ti.ProcessId; ppid = [int]$ti.ParentProcessId; name = [string]$ti.Name; suspect = $sus;
                  cmd = $(if (-not $sus) { $null } elseif ($cmd.Length -gt 300) { $cmd.Substring(0, 300) } else { $cmd }) }
        [void]$recent.Add($row)
        if ($sus) { Say ('started ' + $row.name + ' pid ' + $row.pid + ' (parent ' + $row.ppid + '): ' + $row.cmd) }
    }
    $cut = (Get-Date).AddSeconds(-180)
    for ($i = $recent.Count - 1; $i -ge 0; $i--) { if ([datetime]$recent[$i].at -lt $cut) { $recent.RemoveAt($i) } }
}

function FindTarget() {
    $w = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
         Where-Object { $_.CommandLine -and ($_.CommandLine -match $Match) -and ($_.CommandLine -notmatch 'mcp-server\.js') } | Select-Object -First 1
    if (-not $w) { return $null }
    try { $p = [System.Diagnostics.Process]::GetProcessById([int]$w.ProcessId); $null = $p.Handle; return $p } catch { return $null }
}

Say ('process-watcher started (pid ' + $PID + ', match ' + $Match + ')')
$target = $null; $lastMem = $null; $peakMem = 0; $start = $null
while ($true) {
    Drain
    if (-not $target) {
        $target = FindTarget
        if ($target) {
            $start = $target.StartTime; $peakMem = 0
            Say ('attached to pid ' + $target.Id + ' (started ' + $start.ToString('yyyy-MM-dd HH:mm:ss') + ')')
        } else { Start-Sleep -Seconds 5; continue }
    }
    if ($target.HasExited) {
        Start-Sleep -Milliseconds 300; Drain
        $code = [int64]$target.ExitCode
        $hex = Hex $code
        $ended = $target.ExitTime
        $row = [ordered]@{
            at = $ended.ToString('yyyy-MM-ddTHH:mm:ss'); pid = $target.Id; started = $start.ToString('yyyy-MM-ddTHH:mm:ss');
            uptimeMin = [math]::Round(($ended - $start).TotalMinutes, 1); exitCode = $code; exitHex = $hex; meaning = (Meaning $hex);
            lastPrivateMB = $lastMem; peakPrivateMB = $peakMem;
            suspectsLast180s = @($recent | Where-Object { $_.suspect } | ForEach-Object { [ordered]@{ at = $_.at; pid = $_.pid; ppid = $_.ppid; name = $_.name; cmd = $_.cmd } });
            startedLast180s = @($recent | ForEach-Object { $_.name + ':' + $_.pid + '<' + $_.ppid })
        }
        Add-Content -Path $Deaths -Value ($row | ConvertTo-Json -Compress -Depth 4)
        Say ('ENDED pid ' + $target.Id + ' exit ' + $code + ' (' + $hex + ') - ' + $row.meaning + ' - ' + $row.suspectsLast180s.Count + ' suspect process(es) in the last 180 s')
        $target.Dispose(); $target = $null
        if ($Once) { break }
        continue
    }
    try { $target.Refresh(); $lastMem = [math]::Round($target.PrivateMemorySize64 / 1MB); if ($lastMem -gt $peakMem) { $peakMem = $lastMem } } catch { $lastMem = $null }
    # hourly heartbeat: if the watcher itself dies, the log shows roughly when (2026-11-29)
    if (-not $script:lastBeat -or ((Get-Date) - $script:lastBeat).TotalMinutes -ge 60) {
        $script:lastBeat = Get-Date
        Say ('alive - pid ' + $target.Id + ' private ' + $lastMem + ' MB (peak ' + $peakMem + ' MB)')
    }
    Start-Sleep -Seconds 2
}
Unregister-Event -SourceIdentifier 'PW_Create' -ErrorAction SilentlyContinue
$mutex.ReleaseMutex()
