# Antigravity Bot launcher - starts the trading server and the warehouse helpers,
# and starts each one ONLY if it is not already running.
#
# WHY A GUARD
#   Two scheduled tasks point at this launcher on purpose:
#     Antigravity-Bot-Auto-Start : weekdays 08:50, so the bot is up before the 09:15
#                                  open even if nobody has logged in.
#     AntigravityBot-Server      : at logon, so a machine started late still catches up.
#   On any day you log in after 08:50 both fire. Without a guard that is two servers
#   racing for port 3000 and two of every helper hitting the broker, which is how the
#   2026-07-27 Upstox rate-limit happened.
#
# WHY POWERSHELL AND NOT THE .BAT
#   The guard has to match on a process COMMAND LINE, and expressing that check inside
#   a batch file meant a PowerShell one-liner nested in batch quoting. It silently ate
#   the $_ and the check never ran: on 2026-07-29 it logged nothing and skipped nothing,
#   and only looked correct because everything happened to be running already. A guard
#   that cannot fail loudly is not a guard.
#
# ASCII ONLY, DELIBERATELY
#   Windows PowerShell reads a .ps1 without a BOM as ANSI. The first version of this
#   file used em dashes in its comments and every one of them became mojibake that
#   broke the parser, so the launcher failed before it started anything. Keep this
#   file to plain ASCII.
#
# WHY A REASON
#   Owner 2026-11-23: every restart must say why. The caller passes -Reason (the logon task,
#   the 08:50 task, the watchdog, a manual start); it goes into the LAUNCH banner, which
#   boot-reasons.js copies into data\logs\boot-reasons.jsonl.

param([string] $Reason = 'manual start (start-bot.bat / start-bot.ps1)')
$ErrorActionPreference = 'Stop'
# Root = the folder this launcher lives in (2026-11-22: bot moved to F:\01 after the
# PC format; a hardcoded C:\Users\Admin path stopped the launcher on the new machine).
$Root = $PSScriptRoot
Set-Location $Root
# Node may be a per-user install that WMI-started children do not see on PATH.
# Resolve it here and hand cmd.exe the folder explicitly; the node command line
# itself stays 'node <script>' so the running-process guard below still matches.
$nodeExe = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeExe) {
    $guess = Join-Path $env:LOCALAPPDATA 'Programs\node-v24.14.1-win-x64\node.exe'
    if (Test-Path $guess) { $nodeExe = Get-Item $guess }
}
if (-not $nodeExe) { throw 'node.exe not found - install Node.js v24.14.1 first' }
$NodeDir = Split-Path -Parent $(if ($nodeExe.Source) { $nodeExe.Source } else { $nodeExe.FullName })
$LogDir = Join-Path $Root 'data\logs'
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }

# One CIM query for the whole run: on a busy machine this is the slow part.
$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)

function Start-IfMissing {
    param(
        [Parameter(Mandatory)][string] $Match,    # substring to look for in the command line
        [Parameter(Mandatory)][string] $Title,    # window title
        [Parameter(Mandatory)][string] $Command,  # node command to run
        [Parameter(Mandatory)][string] $Log       # log file name under data/logs
    )
    $logPath = Join-Path $LogDir $Log
    # What the launcher decided goes in the launcher's log. A component's own log is
    # held open by that component, so writing decisions into it fails the moment the
    # component is already running - which is precisely when there is something to say.
    $decisions = Join-Path $LogDir 'launcher.log'
    # MATCH THE SCRIPT AS A WHOLE WORD, NOT A SUBSTRING.
    # Measured 2026-09-16 in launcher.log: the 'server.js' guard reported THREE pids
    # (21284, 35628, 35560) because '*server.js*' also matched 'mcp-server.js', the
    # read-only MCP bridge. The bridge outlives a server crash, so with this guard
    # the 08:50 task would have skipped restarting a dead server for as long as the
    # bridge stayed up - a guard that cannot see the thing it guards. The pattern
    # below requires the script name to follow 'node' and whitespace, so
    # 'mcp-server.js' no longer satisfies 'server.js'. ASCII only, per the header.
    $pattern = 'node\s+' + [regex]::Escape($Match) + '(\s|$)'
    $already = $running | Where-Object { $_.CommandLine -and ($_.CommandLine -match $pattern) }
    if ($already) {
        $ids = ($already | ForEach-Object { $_.ProcessId }) -join ', '
        Add-Content -Path $decisions -Value ("[skip]  {0} already running (pid {1}) - not started again" -f $Match, $ids)
        Write-Host ("skip   {0}  (pid {1})" -f $Match, $ids)
        return
    }
    # START DETACHED FROM WHOEVER RAN THIS LAUNCHER.
    # Measured 2026-10-08: at 23:39 on 2026-10-07 this launcher was run from inside an
    # editor/agent terminal session. Start-Process made the bot a descendant of that
    # session, so when the session closed at 23:58 the server and all four warehouse
    # helpers got SIGHUP and exited together ("[shutdown] SIGHUP received" in server.log,
    # watchdog "no server.js process" at 23:59). Test: a shell started one node each way
    # and was tree-killed - the Start-Process child died, the Win32_Process.Create child
    # lived. Win32_Process.Create makes WmiPrvSE the parent, so the bot belongs to no
    # terminal, editor or task: it stops only when someone stops it. Same user, same
    # interactive session, same working directory, PATH and node verified the same way.
    # ShowWindow 0 = hidden. Pass the existing OpenAI key in memory only to the
    # server child: WMI does not inherit this shell's process environment.
    $line = 'cmd.exe /c set "PATH={2};%PATH%" && {0} >> "{1}" 2>&1' -f $Command, $logPath, $NodeDir
    # MEASURED 2026-11-29: the server ran with V8's default ~4 GB heap (heap_size_limit 4192 MB), not the
    # 8 GB set below as $env:NODE_OPTIONS - WMI does not pass this shell's environment unless the OpenAI
    # branch builds EnvironmentVariables. So NODE_OPTIONS is put on the server's own cmd line, like PATH.
    if ($Match -eq 'server.js' -and -not [string]::IsNullOrWhiteSpace($env:NODE_OPTIONS)) {
        $line = 'cmd.exe /c set "PATH={2};%PATH%" && set "NODE_OPTIONS={3}" && {0} >> "{1}" 2>&1' -f $Command, $logPath, $NodeDir, $env:NODE_OPTIONS
    }
    $how = 'detached'
    try {
        $startupProperties = @{ ShowWindow = [uint16]0 }
        if ($Match -eq 'server.js') {
            $reportKey = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'Process')
            if ([string]::IsNullOrWhiteSpace($reportKey)) { $reportKey = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'User') }
            if (-not [string]::IsNullOrWhiteSpace($reportKey)) {
                $childEnvironment = @([Environment]::GetEnvironmentVariables('Process').GetEnumerator() | Where-Object { $_.Key -ne 'OPENAI_API_KEY' } | ForEach-Object { '{0}={1}' -f $_.Key, $_.Value })
                $startupProperties.EnvironmentVariables = [string[]]($childEnvironment + ('OPENAI_API_KEY=' + $reportKey))
            }
        }
        $si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property $startupProperties
        $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
            CommandLine = $line; CurrentDirectory = $Root; ProcessStartupInformation = $si }
        if ($r.ReturnValue -ne 0) { throw ("Win32_Process.Create returned {0}" -f $r.ReturnValue) }
    } catch {
        # Never refuse to start the bot over HOW it is started: fall back to the old
        # attached start, and say so, because an attached bot dies with its terminal.
        $how = 'ATTACHED - dies if this terminal closes (' + $_.Exception.GetType().Name + ')'
        $previousReportKey = [Environment]::GetEnvironmentVariable('OPENAI_API_KEY', 'Process')
        try {
            if ($Match -eq 'server.js' -and -not [string]::IsNullOrWhiteSpace($reportKey)) { [Environment]::SetEnvironmentVariable('OPENAI_API_KEY', $reportKey, 'Process') }
            Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('{0} >> "{1}" 2>&1' -f $Command, $logPath) `
                -WorkingDirectory $Root -WindowStyle Hidden | Out-Null
        } finally { [Environment]::SetEnvironmentVariable('OPENAI_API_KEY', $previousReportKey, 'Process') }
    }
    Add-Content -Path $decisions -Value ("[start] {0}  ({1})" -f $Command, $how)
    Write-Host ("start  {0}  ({1})" -f $Command, $how)
}

# The banner goes to the launcher's own log, not server.log. A running server holds
# server.log open for append, so writing to it from here fails with a sharing
# violation and, under $ErrorActionPreference = 'Stop', kills the launcher before it
# starts anything. The banner is about this script; it belongs in this script's log.
$banner = "`r`n" + ('=' * 60) + "`r`nLAUNCH " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " reason=" + ($Reason -replace '[\r\n]', ' ') + "`r`n" + ('=' * 60)
Add-Content -Path (Join-Path $LogDir 'launcher.log') -Value $banner

# 26-11 OOM (docs: oneside opt1m build 3.1 GB on top of a 1.3 GB bot hit V8's ~4 GB default). 8 GB = safety margin
# only (machine 31.7 GB); set as NODE_OPTIONS so the 'node server.js' command line every guard matches stays identical.
$env:NODE_OPTIONS = '--max-old-space-size=8192'
Start-IfMissing -Match 'server.js'            -Title 'antigravity-server' `
                -Command 'node server.js'                       -Log 'server.log'

# Warehouse helpers:
#   mirror : rescues option history day-by-day before the 40-file purge (every 5 min)
#   derive : rebuilds each strike's High/Low record from the mirror (every 10 min)
#   api    : read-only archive on 127.0.0.1:3100, powers the day dropdown
Start-IfMissing -Match 'option-warehouse.js'  -Title 'wh-mirror' `
                -Command 'node option-warehouse.js --every 300' -Log 'wh-mirror.log'
Start-IfMissing -Match 'warehouse-derive.js'  -Title 'wh-derive' `
                -Command 'node warehouse-derive.js --every 600' -Log 'wh-derive.log'
Start-IfMissing -Match 'warehouse-api.js'     -Title 'wh-api' `
                -Command 'node warehouse-api.js'                -Log 'wh-api.log'

# capture: chain snapshots, outcome rows with entry Greeks, and the daily NAV series.
# 300s, NOT faster: the server's option-snapshot cache is only 4s, so every capture
# cycle forces a fresh upstream broker fetch. At 60s x 3 instruments that added ~180
# chain calls an hour and helped trigger an Upstox 429 on 2026-07-27. 300s costs
# 12/hour. It appends only when the content changed, so it self-gates out of hours.
# A second copy of this line at 60s survived the 2026-07-28 edit and was the one
# actually running on 2026-07-29: the comment said 300 while the process said 60.
Start-IfMissing -Match 'warehouse-capture.js' -Title 'wh-capture' `
                -Command 'node warehouse-capture.js --every 300' -Log 'wh-capture.log'

exit 0
