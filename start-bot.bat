@echo off
REM Antigravity Bot launcher. Kept as a .bat because the Task Scheduler entries point at it;
REM the work itself lives in start-bot.ps1 (see its header). Optional first argument = the
REM restart reason, e.g.  start-bot.bat "08:50 weekday task"  (it is logged in boot-reasons).

if "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-bot.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-bot.ps1" -Reason "%~1"
)
exit /b %errorlevel%
