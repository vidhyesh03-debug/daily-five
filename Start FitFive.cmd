@echo off
rem Double-click to open FitFive in your browser. Keep this window open while you use it.
title FitFive
cd /d "%~dp0"
set "PATH=%~dp0tools\node;%PATH%"
node serve.mjs
pause
