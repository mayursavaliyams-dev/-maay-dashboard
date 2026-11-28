# run-ai-intraday.ps1 - called by the Claude-AI-* scheduled tasks (owner 28-11: "all day chalvi joie").
# One run of tools\ai-intraday.js in the given mode. Gemini via the bot's own read-only research agent;
# 0 Dhan calls, no orders. The script never prints or logs a key. Exit code is always 0 (a scheduled job
# must not crash-loop); the status line goes to data\ai-intraday\log.jsonl and data\logs\ai-intraday-YYYYMM.log.
param([ValidateSet('hourly', 'close', 'weekend')][string] $Mode = 'hourly')
$ErrorActionPreference = 'Continue'
$Root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $Root
# a Claude Code shell exports ANTHROPIC_* / CLAUDE* - never pass them on (the bot reads its own .env)
Get-ChildItem Env: | Where-Object { $_.Name -like 'ANTHROPIC*' -or $_.Name -like 'CLAUDE*' } | ForEach-Object { Remove-Item ('Env:' + $_.Name) }
$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
$LogDir = Join-Path $Root 'data\logs'
New-Item -ItemType Directory -Force $LogDir | Out-Null
$Log = Join-Path $LogDir ('ai-intraday-' + (Get-Date -Format 'yyyyMM') + '.log')
if (-not $Node) { Add-Content -Path $Log -Value ((Get-Date -Format 's') + " $Mode node not found on PATH"); exit 0 }
$out = & $Node (Join-Path $Root 'tools\ai-intraday.js') ("--" + $Mode) 2>&1 | Out-String
Add-Content -Path $Log -Value ((Get-Date -Format 's') + ' ' + $out.Trim())
exit 0
