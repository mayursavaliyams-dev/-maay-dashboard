# scripts/backup-before-format.ps1 - owner 2026-11-13: "apda bot nu ek mane safe folder joie che, mare maru windows pc format karvu che"
# Copies the bot and everything it needs outside its folder to ONE folder on E: (a different physical disk than C:).
# Copy only: never deletes or changes the source. Robocopy without /MIR or /PURGE, so nothing in the target is removed either.
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-before-format.ps1 [-Dest E:\Expiry-Friday-5x-SAFE-20261113]
param([string]$Dest = 'E:\Expiry-Friday-5x-SAFE-20261113', [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Home2 = $env:USERPROFILE
$ProjectSlug = $Root -replace ':', '-' -replace '\\', '-'
$ClaudeProject = Join-Path (Join-Path $Home2 '.claude\projects') $ProjectSlug
if ($DryRun) {
  [pscustomobject]@{ mode = 'DRY_RUN'; root = $Root; home = $Home2; destination = $Dest; claudeProject = $ClaudeProject } | ConvertTo-Json -Compress
  exit 0
}
New-Item -ItemType Directory -Force -Path $Dest, "$Dest\_logs", "$Dest\scheduled-tasks" | Out-Null
$report = [ordered]@{ startedAt = (Get-Date).ToString('s'); dest = $Dest; parts = @() }

function Copy-Part([string]$name, [string]$src, [string]$dst, [string[]]$xf = @(), [string[]]$xd = @()) {
  if (-not (Test-Path $src)) { $script:report.parts += [ordered]@{ name = $name; src = $src; status = 'SOURCE_MISSING' }; return }
  $log = "$Dest\_logs\$name.log"
  $args = @($src, $dst, '/E', '/COPY:DAT', '/DCOPY:T', '/R:2', '/W:2', '/XJ', '/NP', '/NFL', '/NDL', "/LOG:$log")
  if ($xf.Count) { $args += '/XF'; $args += $xf }
  if ($xd.Count) { $args += '/XD'; $args += $xd }
  & robocopy @args | Out-Null
  $code = $LASTEXITCODE
  $s = Get-ChildItem -LiteralPath $src -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $p = $_.FullName; -not ($xd | Where-Object { $p -like "*\$_\*" }) -and -not ($xf -contains $_.Name) } | Measure-Object Length -Sum
  $d = Get-ChildItem -LiteralPath $dst -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum
  $script:report.parts += [ordered]@{ name = $name; src = $src; dst = $dst; robocopyExit = $code; ok = ($code -lt 8);
    srcFiles = $s.Count; srcBytes = [int64]$s.Sum; dstFiles = $d.Count; dstBytes = [int64]$d.Sum; excludedFiles = $xf; excludedDirs = $xd }
  Write-Host ("{0}: exit {1} | files {2} -> {3} | GB {4:N2} -> {5:N2}" -f $name, $code, $s.Count, $d.Count, ($s.Sum / 1GB), ($d.Sum / 1GB))
}

# 1. the bot folder itself (code, data, .env, node_modules, everything)
Copy-Part 'bot' $Root "$Dest\Expiry-Friday-5x"
# 2. the git worktrees of other sessions (Codex branches)
Copy-Part 'worktrees' "$Root.worktrees" "$Dest\Expiry-Friday-5x.worktrees"
# 3. Claude Code notes for this project (memory, chat history), global CLAUDE.md, settings, skills
Copy-Part 'claude-project' $ClaudeProject (Join-Path "$Dest\user-profile\.claude\projects" $ProjectSlug)
Copy-Part 'claude-skills' "$Home2\.claude\skills" "$Dest\user-profile\.claude\skills"
foreach ($f in 'CLAUDE.md', 'settings.json', 'settings.local.json') { if (Test-Path "$Home2\.claude\$f") { Copy-Item -LiteralPath "$Home2\.claude\$f" -Destination "$Dest\user-profile\.claude\$f" -Force } }
# 4. Codex settings and history WITHOUT its login files (log in again after the format)
Copy-Part 'codex' "$Home2\.codex" "$Dest\user-profile\.codex" @('auth.json', 'auth.json.lock', 'auth.lock') @('.sandbox-secrets', '.tmp', 'cache')
# 5. every scheduled task of the bot, as XML (Register-ScheduledTask -Xml can bring each back)
$tasks = Get-ScheduledTask | Where-Object { $_.TaskName -match 'Claude|Codex|Antigravity|Expiry|EF5X' }
foreach ($t in $tasks) {
  $safe = ($t.TaskName -replace '[^A-Za-z0-9._-]', '_')
  Export-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath | Set-Content -LiteralPath "$Dest\scheduled-tasks\$safe.xml" -Encoding Unicode
}
$report.scheduledTasks = @($tasks | ForEach-Object { [ordered]@{ name = $_.TaskName; state = [string]$_.State } })
# 6. versions to reinstall after the format
$report.versions = [ordered]@{ node = (& node -v); npm = (& npm -v); git = (& git --version); windows = [string](Get-CimInstance Win32_OperatingSystem).Caption }
# 7. fingerprints of a few key files (hash only, never the content)
$key = @('.env', 'package.json', 'package-lock.json', 'server.js', 'data\events\events.db', 'config\market-holidays.json')
$report.keyHashes = @(foreach ($k in $key) { $a = Join-Path $Root $k; $b = Join-Path "$Dest\Expiry-Friday-5x" $k
  if (Test-Path $a) { $ha = (Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash; $hb = if (Test-Path $b) { (Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash } else { $null }
    [ordered]@{ file = $k; same = ($ha -eq $hb); sha256 = $ha } } })
$report.gitdirFile = (Get-Content -LiteralPath "$Root\.git" -ErrorAction SilentlyContinue) -join ' '
$report.finishedAt = (Get-Date).ToString('s')
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath "$Dest\BACKUP-REPORT.json" -Encoding UTF8
Write-Host "report: $Dest\BACKUP-REPORT.json"
