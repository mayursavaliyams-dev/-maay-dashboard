@echo off
REM Big-move research runner (owner order 2026-11-11: free key, extreme use, F&O big
REM movement capture + measurement). Runs BOTH arms (A event+OI+moment, B OI buildup)
REM against the running bot's read-only /api/ai-agent. Paper-only research: no orders,
REM no config write, no restart. Holiday/weekend days are skipped inside the runner
REM (0 API calls); an invalid key logs KEY_INVALID at Rs0 and never retries.
cd /d "%~dp0.."
if not exist "data\logs" mkdir "data\logs"
echo ----- %date% %time% big-move-research.bat >> "data\logs\big-move-research.log"
node tools\big-move-research.js >> "data\logs\big-move-research.log" 2>&1
exit /b %errorlevel%
