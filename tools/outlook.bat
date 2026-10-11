@echo off
REM Next Session Outlook jobs (docs/227): evening ^| early ^| morning ^| measure ^| fill. INFO ONLY - no order code, no broker request.
REM Run by Task Scheduler (tools\outlook-install.ps1); outlook.js itself skips the 06:30 / 08:45 runs on NSE holidays.
cd /d "%~dp0.."
if not exist "bt-data\logs" mkdir "bt-data\logs"
if "%~1"=="" goto usage
echo ----- %date% %time% outlook.bat %~1 >> "bt-data\logs\outlook.log"
node outlook.js --job=%~1 >> "bt-data\logs\outlook.log" 2>&1
exit /b %errorlevel%
:usage
echo usage: outlook.bat evening^|early^|morning^|measure^|fill
exit /b 2
