@echo off
REM One-shot, Mon 2026-10-12 07:55 IST (task "Expiry-Friday-5x results-watch-enable"): enables the three
REM results-watch tasks that tools\results-watch-install.ps1 registered DISABLED (docs/224).
cd /d "%~dp0.."
if not exist "bt-data\logs" mkdir "bt-data\logs"
echo ----- %date% %time% enabling the results-watch tasks >> "bt-data\logs\results-watch.log"
schtasks /Change /TN "Expiry-Friday-5x RESULTS-WATCH" /ENABLE >> "bt-data\logs\results-watch.log" 2>&1
schtasks /Change /TN "Expiry-Friday-5x EVENTS-PREOPEN" /ENABLE >> "bt-data\logs\results-watch.log" 2>&1
schtasks /Change /TN "Expiry-Friday-5x EVENTS-EOD" /ENABLE >> "bt-data\logs\results-watch.log" 2>&1
