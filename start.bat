@echo off
chcp 65001 >nul
cd /d "%~dp0"
title DH Console - local server

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python not found. Install Python 3.9+ and enable "Add to PATH".
  pause
  exit /b 1
)

echo Starting local server, browser will open automatically...
python -u server.py %*
echo.
echo Server stopped.
pause
