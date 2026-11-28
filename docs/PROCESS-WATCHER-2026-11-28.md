# Process watcher (owner 28-11-2026)

**Why.** On 27-11 16:33 and 28-11 16:45 `server.js` vanished. Nothing was written to `server.log`, `data/crash.log`
or the Windows event logs, and the watchdog only saw "no server.js process". From outside, a crash, an
out-of-memory abort and a kill by another program all look the same.

**What.** `scripts/process-watcher.ps1` keeps an open handle on the running `server.js`. When it ends, Windows still
reports its **exit code**. It also keeps a 3-minute list of new processes (name / pid / parent). For a process
whose command line mentions kill / Stop-Process / taskkill / server.js / start-bot / restart / shutdown, it also
keeps the command line, cut to 300 chars.

The watcher is read only: it never stops, starts or changes a process. It makes no Dhan or AI call.

| Output | Content |
|---|---|
| `data/logs/process-watch.log` | attach, suspect process started, ENDED with exit code + meaning |
| `data/logs/process-watch-deaths.jsonl` | one JSON row per end: exitCode/exitHex/meaning, uptime, last + peak private MB, suspectsLast180s, startedLast180s |

**Exit codes, measured on this PC (dummy node process, 28-11):**

| Exit code | Name | How it was produced |
|---|---|---|
| `0xFFFFFFFF` | killed | `Stop-Process -Force` |
| `0x00000001` | exit 1 | `taskkill /F` |
| `0x00000000` | clean | `process.exit(0)` |
| `0x00000086` | 134 | heap out of memory (`--max-old-space-size=64`) |

A kill run from another PowerShell was caught together with its command line.

**Limit.** The process-start watch polls every 1 s (WMI; the kernel start trace needs admin, and this user is not
admin). A process that lives for less than about 1 s can be missed, for example a bare `taskkill`. Its parent
PowerShell or cmd is usually caught. The exit code is always recorded.

**Running.** Scheduled task `Claude-Process-Watcher`: at logon, hidden, no time limit, IgnoreNew. A named mutex
allows only one instance. Started 28-11 17:19, attached to PID 15844.
