@echo off
rem ============================================================
rem  sync-to-drive — re-sync the 5-year backtest cache to the
rem  owner's 5 TB Google Drive (incremental: only new/changed).
rem
rem  Run any time (e.g. after a backfill night). Uses the rclone
rem  "google-drive" remote already linked via drive-link-5tb.bat.
rem  Target:  My Drive\fno-backtest\cache\...   (mirror of local)
rem
rem  Local source: bt-data\stock-paper-1m-20261020\cache
rem  No Dhan / order / trading path. Storage only.
rem ============================================================
cd /d "C:\Users\Admin\Downloads\Expiry-Friday-5x"

if not exist tools\bin\rclone.exe (
    echo rclone missing — run drive-link-5tb.bat first (it installs + links the Drive account).
    pause
    exit /b 1
)

rem quick token sanity (rclone auto-refreshes the refresh_token; a 401 here means re-link)
tools\bin\rclone.exe lsd google-drive: >nul 2>&1
if errorlevel 1 (
    echo Drive remote NOT reachable (token expired or remote missing).
    echo Re-link:  drive-link-5tb.bat
    pause
    exit /b 1
)

echo === incremental sync: local backtest cache -^> Drive\fno-backtest\cache ===
tools\bin\rclone.exe copy "bt-data\stock-paper-1m-20261020\cache" "google-drive:fno-backtest/cache" --create-empty-src-dirs -P --transfers 8
echo.
tools\bin\rclone.exe size "google-drive:fno-backtest" 2>nul
echo.
pause
