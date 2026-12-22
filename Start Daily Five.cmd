@echo off
rem Double-click to open Daily Five in your browser. Keep this window open while you use it.
title Daily Five
cd /d "%~dp0"
set "PATH=%~dp0tools\node;%PATH%"
node serve.mjs
pause
