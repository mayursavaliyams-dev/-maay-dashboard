# Bot runbook

## Root

- Owner-verified live root: `C:\Expiry-Friday-5x` (see `docs/LIVE-ROOT.md`).
- `F:\01\Expiry-Friday-5x` is stale; do not launch or edit it.

## Start and stop

- Start from the live root with `.\start-bot.bat "manual start"` (or `.\start-bot.ps1 -Reason "manual start"`).
- Stop with `.\STOP.bat` only after confirming port 3000 belongs to this bot. It force-stops the listener and writes the owner-stop flag.
- Before a manual start after an owner stop, preserve that flag by moving it to `archive\<yyyymmdd>\`; do not delete it. Confirm the watchdog's state with the owner.

## Restart and health

- Do not restart or change loaded files on trading days from 09:00–15:40 IST. Outside that window, use `tools\safe-restart.ps1` only with owner approval, a reason, a verified commit, and no restart in the previous 60 minutes. Run its `-DryRun` first; do not bypass a refusal.
- Check `http://127.0.0.1:3000/api/health`. Require HTTP 200, `status: OK`, `tradeMode: paper`, and `token.valid: true`. Inspect only the validity flag, never credential values.
- Current setup note: Git in the live root is reported invalid (`.git` points to an unavailable repository); safe restart's clean-runtime Git guard may refuse until S1's repair is complete.

## Data locations

- `data\continuous\` — One-Side decision/alert records.
- `data\oneside-store\bars1m\` — held One-Side one-minute stock and `NIFTY` bars; related One-Side records are under `data\oneside-store\`.
- `data-s3\e14\m1\` — S3 historical one-minute backtest cache.
- `bt-data\` — other held history and research caches, grouped by source/task.
- `data\logs\` — runtime, launcher, watchdog, and worker logs.
- `reports\claude-chat\inbox\` and `outbox\` — owner orders and worker reports.

Do not treat a file's presence as proof of freshness or completeness; check its date and the relevant health/coverage report.
