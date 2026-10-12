@echo off
rem AUTO-START KIT wrapper (docs/246-AUTO-START-KIT.md)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0remove-tasks.ps1" %*
exit /b %ERRORLEVEL%
