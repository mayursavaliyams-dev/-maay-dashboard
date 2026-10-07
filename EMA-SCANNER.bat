@echo off
cd /d "%~dp0"
title EMA 9/21 Scanner (scanner only)
where node >nul 2>nul || (echo [X] Node.js not found. Install from https://nodejs.org & pause & exit /b 1)
echo Starting EMA 9/21 scanner on http://localhost:3100 ...
echo It uses the bot's existing Dhan token. No orders are placed.
start "" /min cmd /c "timeout /t 4 >nul & start http://localhost:3100"
node tools\ema-scan\server.js
echo.
echo Scanner stopped.
pause
