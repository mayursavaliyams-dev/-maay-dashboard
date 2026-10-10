@echo off
REM Results watch jobs (docs/224): watch ^| preopen ^| eod. Paper/research only - no order code, no broker writes.
REM Run by Task Scheduler (tools\results-watch-install.ps1) on weekdays; results-watch.js itself skips NSE holidays.
cd /d "%~dp0.."
if not exist "bt-data\logs" mkdir "bt-data\logs"
if "%~1"=="" goto usage
echo ----- %date% %time% results-watch.bat %~1 >> "bt-data\logs\results-watch.log"
node results-watch.js --job=%~1 >> "bt-data\logs\results-watch.log" 2>&1
exit /b %errorlevel%
:usage
echo usage: results-watch.bat watch^|preopen^|eod
exit /b 2
