# Bot safe copy before the Windows format (2026-11-13)

Owner request (2026-11-13): "apda bot nu ek mane safe folder joie che, mare maru windows pc format karvu che".
Owner choices: destination **E:** and "stop the bot, then copy"; then "atiyare j close karo bot ne / kam start karo"
(stop now, 14:52 IST, market still open).

## Where everything is

| What | Safe location |
|---|---|
| The whole bot folder (code, `data/`, `bt-data/`, `.env`, `node_modules`, ...) | `E:\Expiry-Friday-5x-SAFE-20261113\Expiry-Friday-5x\` |
| Other sessions' git worktrees | `E:\Expiry-Friday-5x-SAFE-20261113\Expiry-Friday-5x.worktrees\` |
| Git history (already on E:, not copied again) | `E:\.git` (the bot folder's `.git` is a FILE containing `gitdir: E:/.git`) |
| Claude Code memory + chat history of this project, `CLAUDE.md`, settings, skills | `E:\...SAFE-20261113\user-profile\.claude\` |
| Codex settings/history (login files NOT copied: `auth.json`, `.sandbox-secrets`) | `E:\...SAFE-20261113\user-profile\.codex\` |
| Every bot scheduled task as XML (Claude-*, Codex-*, Antigravity*, Expiry-Friday-5x *, EF5X-*) | `E:\...SAFE-20261113\scheduled-tasks\` |
| Copy report: file counts, sizes, SHA-256 of key files, Node/npm/git versions | `E:\...SAFE-20261113\BACKUP-REPORT.json` |
| Event DB backups (older, separate) | `E:\Expiry-Friday-5x-backups\` and Google Drive |

The copy script is `scripts/backup-before-format.ps1` (copy only; it never deletes or changes the source; robocopy without
/MIR or /PURGE). Re-running it later copies only what changed.

## The one rule for the format

The PC has two physical disks:

| Disk | Model | Letters |
|---|---|---|
| Disk 1 | ESSENCORE NVMe SSD 477 GB | **C:** (Windows - this one is formatted) |
| Disk 0 | WDC WD10EZEX 932 GB (SATA hard disk) | D:, **E:**, G: |

In Windows Setup select and format ONLY the C: partition on the NVMe disk. Do not delete or format any partition on the
932 GB WDC disk: E: holds the safe copy AND the git history. A safe copy on the same PC does not protect against a
failed disk; a second copy on an external drive or the cloud is the owner's choice.

## Restore after the new Windows

1. Install Node.js **v24.14.1** (same as before), Git for Windows, Google Drive for desktop (F:), Claude Code / Codex as used.
2. Copy `E:\Expiry-Friday-5x-SAFE-20261113\Expiry-Friday-5x` back to **exactly** `C:\Users\Admin\Downloads\Expiry-Friday-5x`
   (several scripts hardcode this path; keep the Windows user name `Admin`). Same for `Expiry-Friday-5x.worktrees`.
3. Check `C:\Users\Admin\Downloads\Expiry-Friday-5x\.git` still says `gitdir: E:/.git`; run `git status` in the folder.
4. `node_modules` is in the copy. If the bot does not start, run `npm ci` in the folder.
5. Copy `user-profile\.claude\...` back to `C:\Users\Admin\.claude\` (memory + CLAUDE.md). Log in to Codex again.
6. Scheduled tasks: for each XML in `scheduled-tasks\` run (PowerShell, as the user):
   `Register-ScheduledTask -TaskName '<name>' -Xml (Get-Content '<file>.xml' | Out-String) -User "$env:USERDOMAIN\$env:USERNAME"`
   Tasks that were Disabled before (AntigravityBot-Tunnel, Expiry5x-AutoStart) should stay disabled.
7. The broker token / keys are in `.env` inside the copy (copied as a file, never printed). If Dhan says the token is
   expired, renew it the usual way.
8. Before starting the bot, move away the stop flag `data\bot-stopped-by-owner.flag` (rename, do not delete), otherwise
   the watchdog keeps the bot paused for that day only; then run `start-bot.bat`.
9. Check `http://127.0.0.1:3000/api/health` and that mode is PAPER.

## Stop record (2026-11-13 14:52 IST)

Market was open; the owner ordered the stop. Stopped: `server.js` PID 44044 (boot 1794546176491), its passive worker
20016, warehouse helpers 12392 / 35972 / 17512 / 12308. Wrote `data/bot-stopped-by-owner.flag` so the 5-minute
watchdog does not restart it today. Paper mode; memory-only engines lose their in-day state; disk-backed paper
positions stay on disk. The bot was NOT restarted after the copy (the owner is formatting the PC).

## Final incremental copy (2026-11-22, Sunday, market closed)

Owner: "pc format karvu che" -> "હા, backup લો" -> "બેકઅપ શરૂ કરો". Stop flag written first, then stopped server.js PID 10432,
warehouse helpers 11316 / 2596 / 18340 / 3324 and the backfill worker 2216 (status WAITING_WINDOW, checkpoint
cursor 15,232 / 428,370, resumes from status.json). Passive worker exited with the server. Paper mode.
Re-ran scripts/backup-before-format.ps1 into the same E:\Expiry-Friday-5x-SAFE-20261113 (copy only, nothing removed):
bot 286,398 files / 36.76 GB source; all parts robocopy exit 3 (ok); 6 key-file SHA-256 match; robocopy /L dry-run
afterwards: 0 bot files left to copy. Previous report kept as BACKUP-REPORT-20261113.json. The worktrees folder no
longer exists on C: (its 13 Nov copy is still on E:). Earlier the same day ~846 MB of unused items (apk-bot, APK,
.tmp-ptr-*, SCREEENSHOTS, test json) were moved to E:\C-Drive-Removed-20261122 (README there).
Bot NOT restarted. After restore: rename (not delete) data\bot-stopped-by-owner.flag, then start-bot.bat.
