@echo off
REM Next Session Outlook jobs (docs/227): evening ^| early ^| morning ^| measure ^| fill. INFO ONLY - no order code, no broker request.
REM Run by Task Scheduler (tools\outlook-install.ps1); outlook.js itself skips the 06:30 / 08:45 runs on NSE holidays.
cd /d "%~dp0.."
if not exist "bt-data\logs" mkdir "bt-data\logs"
if "%~1"=="" goto usage
echo ----- %date% %time% outlook.bat %~1 >> "bt-data\logs\outlook.log"
node outlook.js --job=%~1 >> "bt-data\logs\outlook.log" 2>&1
set "OUTLOOK_RC=%errorlevel%"
REM T237: NSE bhavcopy catch-up (tools/bhav-daily.js, free public archive, 0 Dhan, holiday-aware, idempotent) after the
REM evening edition - NSE posts the day's files by ~19:00, so 20:00 gets today; the bat still exits with outlook's code
if /i "%~1"=="evening" node tools\bhav-daily.js >> "bt-data\logs\bhav-daily-evening.log" 2>&1
exit /b %OUTLOOK_RC%
:usage
echo usage: outlook.bat evening^|early^|morning^|measure^|fill
exit /b 2
