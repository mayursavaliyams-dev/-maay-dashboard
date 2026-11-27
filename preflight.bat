@echo off
REM Antigravity — Pre-flight check.
REM Run this 8:30 AM Thursday morning before market open.
REM
REM Verifies: server up, token fresh, NIFTY engine armed, paper mode,
REM no halts, capital sane.

cd /d "%~dp0"
node preflight.js
echo.
pause
