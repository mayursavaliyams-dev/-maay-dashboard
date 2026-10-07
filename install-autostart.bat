@echo off
title Install: bot auto-start + watchdog
cd /d "%~dp0"
REM ============================================================
REM  One-time setup (owner said yes on 29-09-2026).
REM   1. Bot starts when Windows logs on (only if no logon task exists yet).
REM   2. Watchdog every 5 minutes, 24x7: starts the bot again if it is not running.
REM  To remove later:
REM    schtasks /Delete /TN "Expiry-Friday-5x watchdog" /F
REM    schtasks /Delete /TN "Expiry-Friday-5x bot" /F
REM ============================================================
if not exist "data\logs" mkdir "data\logs"
set LOG=data\logs\autostart-install.log
echo ==== %date% %time% ==== >> "%LOG%"
schtasks /Query /TN "AntigravityBot-Server" >nul 2>&1
if errorlevel 1 (
  echo [logon] creating "Expiry-Friday-5x bot" >> "%LOG%"
  schtasks /Create /TN "Expiry-Friday-5x bot" /TR "%~dp0start-bot.bat" /SC ONLOGON /RL LIMITED /F >> "%LOG%" 2>&1
) else (
  echo [logon] "AntigravityBot-Server" logon task already exists - kept >> "%LOG%"
)
echo [watchdog] creating "Expiry-Friday-5x watchdog" >> "%LOG%"
schtasks /Create /TN "Expiry-Friday-5x watchdog" /TR "wscript.exe %~dp0tools\bot-watchdog.vbs" /SC MINUTE /MO 5 /F >> "%LOG%" 2>&1
echo [check] >> "%LOG%"
schtasks /Query /TN "Expiry-Friday-5x watchdog" >> "%LOG%" 2>&1
schtasks /Query /TN "AntigravityBot-Server" >> "%LOG%" 2>&1
schtasks /Query /TN "Expiry-Friday-5x bot" >> "%LOG%" 2>&1
schtasks /Query /TN "Antigravity-Bot-Auto-Start" >> "%LOG%" 2>&1
type "%LOG%"
echo.
echo Done. This window closes in 20 seconds.
timeout /t 20 >nul
