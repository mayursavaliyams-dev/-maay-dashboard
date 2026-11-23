# Daily Dhan token check (task Antigravity-Token-Check, Mon-Fri 08:30 + 16:00). Owner decision 2026-11-23 (b):
# "token task = YES (daily 08:30 check + refresh, ONE shared token for all apps)".
#
# The bot holds the ONE token store (data\dhan-token.json, dhan-auth.js). This script only ASKS the running bot:
#   GET  /api/dhan/token          state + hours left (never the token itself)
#   POST /api/dhan/token/refresh  -> dhan-auth.ensureValid(): mints a new token ONLY when < 3 h are left
# Any other app on this PC (e.g. Option5000) must read data\dhan-token.json; a fresh mint can invalidate a copy.
# No token, PIN or TOTP is read or printed here. Log: data\logs\token-check.log. ASCII ONLY.

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
$Log = Join-Path $Root 'data\logs\token-check.log'
function Say([string] $m) { Add-Content -Path $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m) }
try {
    $before = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/dhan/token' -TimeoutSec 30
    $r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3000/api/dhan/token/refresh' -TimeoutSec 60
    Say ('state=' + $r.state + ' ok=' + $r.ok + ' minted=' + $r.minted + ' expiresAt=' + $r.expiresAt + ' previous=' + $before.expiresAt + ' msg=' + $r.message)
    if (-not $r.ok) { exit 1 }
} catch {
    Say ('bot not answering - token not checked (the watchdog restarts the bot): ' + $_.Exception.Message)
    exit 1
}
exit 0
