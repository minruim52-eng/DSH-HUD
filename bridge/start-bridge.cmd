@echo off
rem DeepSeek Usage Bridge launcher: starts the local proxy in a minimized
rem window. Double-click it (or run it at logon) whenever the widget shows
rem "bridge offline". The bridge must run for the DSH usage widget to work.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Install Node.js 18+ first.
  pause
  exit /b 1
)
echo Starting DeepSeek Usage Bridge on http://127.0.0.1:3777 ...
echo Press Ctrl+C to stop it. Closing this window stops the bridge.
node server.mjs
pause
