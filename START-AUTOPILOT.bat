@echo off
REM START-AUTOPILOT.bat - opens Claude Code in this folder and starts the PROMPT-OPTION-SYSTEM autopilot.
REM Paper only. No orders. No git commit/push. Rules are in AUTOPILOT-RUN-PROMPT.md.
cd /d "%~dp0"
title AUTOPILOT - Expiry-Friday-5x

set "CLAUDE_EXE="
where claude >nul 2>nul && set "CLAUDE_EXE=claude"
if not defined CLAUDE_EXE if exist "%USERPROFILE%\.local\bin\claude.exe" set "CLAUDE_EXE=%USERPROFILE%\.local\bin\claude.exe"
if not defined CLAUDE_EXE if exist "%APPDATA%\npm\claude.cmd" set "CLAUDE_EXE=%APPDATA%\npm\claude.cmd"

if not defined CLAUDE_EXE (
  echo.
  echo Claude Code CLI was not found on this PC.
  echo Install it once, then double-click this file again:
  echo     npm install -g @anthropic-ai/claude-code
  echo.
  pause
  exit /b 1
)

if not exist "AUTOPILOT-RUN-PROMPT.md" (
  echo AUTOPILOT-RUN-PROMPT.md is missing in this folder.
  pause
  exit /b 1
)

echo Starting Claude Code autopilot in %CD% ...
echo File edits are auto-accepted. Shell commands still ask once - choose "Yes, don't ask again" for npm test.
echo.
"%CLAUDE_EXE%" --permission-mode acceptEdits --allowedTools "Bash(npm test)" "Bash(npm test:*)" "Read AUTOPILOT-RUN-PROMPT.md fully and follow it now, in continuous mode."
pause
