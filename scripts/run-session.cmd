@echo off
chcp 65001 >nul
rem AUTO-START KIT: run-session.cmd <S1|S2|S3> <promptfile> [timeoutMin]  (docs/246-AUTO-START-KIT.md)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-session.ps1" %*
exit /b %ERRORLEVEL%
