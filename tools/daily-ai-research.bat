@echo off
REM Daily AI research runner (owner order 2026-11-03). Read-only research, PAPER only - no order code.
REM Run by Task Scheduler (tools\daily-ai-research-install.ps1) at 16:15 IST on weekdays.
REM The runner itself skips exchange holidays (config/market-holidays.json) and is fail-closed:
REM an invalid key / downed bot / not-yet-mounted route logs ONE honest line and exits 0.
cd /d "%~dp0.."
if not exist "data\logs" mkdir "data\logs"
if not exist "data\ai-research" mkdir "data\ai-research"
echo ----- %date% %time% daily-ai-research.bat >> "data\logs\daily-ai-research.log"
node tools\daily-ai-research.js >> "data\logs\daily-ai-research.log" 2>&1
exit /b %errorlevel%
