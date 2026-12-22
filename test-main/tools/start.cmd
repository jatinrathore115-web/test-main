@echo off
rem Last Light Rescue launcher (Windows): double-click to play.
rem Serves the game on your own computer only (127.0.0.1) and opens it in your browser.
rem Needs Node.js (https://nodejs.org). Nothing is downloaded: the whole game is in this folder.
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed, so the game server can't start.
  echo Install Node.js, or open index.html in this folder directly.
  pause
  exit /b 1
)
node tools\serve.mjs 8140 --open
pause
