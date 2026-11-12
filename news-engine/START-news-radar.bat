@echo off
title NEWS RADAR (INFO_ONLY)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js not found. Install from nodejs.org & pause & exit /b 1)
start "" http://localhost:3100/news.html
node scripts\news-server.js
pause
