@echo off
title Expiry-Friday-5x  RESTART
color 0E
cd /d "%~dp0"

REM ============================================================
REM  Restart the bot, giving it a chance to flush state first.
REM  server.js has a graceful shutdown that writes market-state
REM  and the EOD snapshot, so we ask politely before forcing.
REM ============================================================

echo ============================================================
echo   RESTARTING the Expiry-Friday-5x trading bot
echo ============================================================
echo.

set FOUND=
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do (
    set FOUND=1
    echo   Asking process %%P to close ...
    taskkill /PID %%P >nul 2>&1
)

if defined FOUND (
    echo   Waiting 6 seconds for state to flush ...
    timeout /t 6 /nobreak >nul
)

REM anything still holding the port gets forced
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do (
    echo   Forcing process %%P ...
    taskkill /PID %%P /F >nul 2>&1
)

timeout /t 2 /nobreak >nul
echo   Starting again ...
start "" "%~dp0START.bat"
timeout /t 3 /nobreak >nul
