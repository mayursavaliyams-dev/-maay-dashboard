# C: drive — what can be removed (measured 2026-11-13, read-only)

Owner question: "C drive km full che, emathi su nikali shakay che" / "details sathe apo su nikalvu che".
C: = 476 GB, 401 GB used, 75 GB free. Sizes measured with a read-only robocopy /L listing. Nothing was deleted by the agent.

## A. Safe to remove (not used by the bot)

| # | Item | Path | GB | What it is | How to remove |
|---|---|---|---|---|---|
| 1 | GTA V Enhanced | `C:\Program Files (x86)\Grand Theft Auto V Enhanced` | 91.7 | Game | Steam → Library → GTA V → Manage → Uninstall (or Rockstar Launcher) |
| 2 | Asphalt Legends | `C:\XboxGames\Asphalt Legends` | 9.5 | Game | Xbox app / Settings → Apps → Installed apps → Uninstall |
| 3 | Hibernate file | `C:\hiberfil.sys` | 12.7 | Windows hibernate / fast startup | Terminal (Admin): `powercfg /h off` (re-enable: `powercfg /h on`) |
| 4 | Old "to delete" folder | `C:\Users\Admin\_to_delete` | 5.9 | antigravity-ide 2.4 (Jun), cache 2.2, antigravity 0.9 (Apr), lingma, rembg | Delete folder (already named for deletion) |
| 5 | Naughty Dog data | `C:\ProgramData\Naughty Dog` | 3.4 | Uncharted shader cache / data | Delete if the game is not played |
| 6 | Steam | `C:\Program Files (x86)\Steam` | 2.0 | Game launcher | Uninstall after the games, if no other Steam game |
| 7 | npm cache | `C:\Users\Admin\AppData\Local\npm-cache` | 1.8 | Download cache, rebuilt on demand | `npm cache clean --force` |
| 8 | Temp | `C:\Users\Admin\AppData\Local\Temp` | 1.3 | Temporary files | Settings → System → Storage → Temporary files |
| 9 | Recycle Bin | `C:\$Recycle.Bin` | 0.2 | Deleted files | Empty Recycle Bin |

Total A ≈ 128 GB.

## B. Only if not used

| Item | Path | GB |
|---|---|---|
| Phone Link / CrossDevice | `C:\Users\Admin\CrossDevice` | 4.0 |
| Gemini CLI data | `C:\Users\Admin\.gemini` | 2.3 |
| Binance app + updater | `AppData\Roaming\Binance`, `AppData\Local\binance-updater` | 2.4 |
| MetaQuotes (MT4/MT5) | `AppData\Roaming\MetaQuotes`, `C:\ProgramData\MetaQuotes` | 1.4 |
| OneDrive local copy | `C:\Users\Admin\OneDrive` | 9.7 (use "Free up space", files stay in the cloud) |

## C. Keep

Bot `Downloads\Expiry-Friday-5x` (29 GB) · `Documents\Codex` (37 GB, copied to E:) · `.cache\codex-runtimes` (Codex needs it) ·
Claude app folders (Claude-3p 13.8, Claude-Data 11.6) · `.codex`, `.claude` · VS Code · Chrome profile (12.2; cache inside is small) ·
Windows, `pagefile.sys` (22), NVIDIA drivers.

If the PC is formatted anyway, C: is wiped and this cleanup is not needed; the bot and `Documents\Codex` are already on E:
(`E:\Expiry-Friday-5x-SAFE-20261113\`).
