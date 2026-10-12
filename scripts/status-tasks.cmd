@echo off
chcp 65001 >nul
rem AUTO-START KIT wrapper (docs/246-AUTO-START-KIT.md)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0status-tasks.ps1" %*
exit /b %ERRORLEVEL%
