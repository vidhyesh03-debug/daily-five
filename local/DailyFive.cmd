@echo off
rem Daily Five on this PC. Double-click this file to open the menu.
setlocal EnableExtensions
title Daily Five
cd /d "%~dp0"
set "DF_ROOT=%~dp0"
if "%DF_ROOT:~-1%"=="\" set "DF_ROOT=%DF_ROOT:~0,-1%"

if /i not "%DF_ROOT:~0,2%"=="E:" (
  echo.
  echo  This folder is on %DF_ROOT:~0,2% but Daily Five is set up to live on E:.
  echo  Move the whole DailyFive folder to E:\ and open DailyFive.cmd from there.
  echo.
  pause
  exit /b 1
)

rem ---- keep everything this program writes inside E:\DailyFive (nothing on C:) ----
set "ORIG_USERPROFILE=%USERPROFILE%"
set "HOME=%DF_ROOT%\home"
set "USERPROFILE=%DF_ROOT%\home"
set "APPDATA=%DF_ROOT%\home\AppData\Roaming"
set "LOCALAPPDATA=%DF_ROOT%\home\AppData\Local"
set "TEMP=%DF_ROOT%\tmp"
set "TMP=%DF_ROOT%\tmp"
set "npm_config_cache=%DF_ROOT%\tools\npm-cache"
set "DOCKER_CONFIG=%DF_ROOT%\home\.docker"
set "DO_NOT_TRACK=1"
set "DF_SUPABASE=%DF_ROOT%\tools\cli\node_modules\.bin\supabase.cmd"
set "PATH=%DF_ROOT%\tools\node;%PATH%"
for %%d in (home home\AppData\Roaming home\AppData\Local home\.docker tmp data) do if not exist "%DF_ROOT%\%%d" mkdir "%DF_ROOT%\%%d"

:menu
cls
echo.
echo   ============================================
echo     Daily Five  (runs on this PC only)
echo   ============================================
echo.
echo     1  Start Daily Five
echo     2  First-time setup  (downloads the tools into E:\DailyFive\tools)
echo     3  Copy my data from the online version
echo     4  Save my JSearch key
echo     5  Fetch jobs now
echo     6  Back up now
echo     7  Restore a backup
echo     8  Stop Daily Five  (backs up first)
echo     9  Status
echo     0  Exit
echo.
set "c="
set /p "c=  Type a number and press Enter: "
if "%c%"=="2" goto setup
if "%c%"=="0" exit /b 0
if not exist "%DF_ROOT%\tools\node\node.exe" goto needsetup
if not exist "%DF_SUPABASE%" goto needsetup
call :docker || goto menu
if "%c%"=="1" ( node app\dailyfive.mjs start & goto done )
if "%c%"=="3" ( node app\dailyfive.mjs import & goto done )
if "%c%"=="4" ( node app\dailyfive.mjs set-key & goto done )
if "%c%"=="5" ( node app\dailyfive.mjs fetch-now & goto done )
if "%c%"=="6" ( node app\dailyfive.mjs backup & goto done )
if "%c%"=="7" ( node app\dailyfive.mjs restore & goto done )
if "%c%"=="8" ( node app\dailyfive.mjs stop & goto done )
if "%c%"=="9" ( node app\dailyfive.mjs status & goto done )
goto menu

:setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%DF_ROOT%\app\setup-tools.ps1"
goto done

:needsetup
echo.
echo   The tools aren't downloaded yet. Choose 2 first.
goto done

:docker
rem Docker Desktop keeps its own connection settings; use them if the empty E: copy doesn't connect
docker info --format "{{.ServerVersion}}" >nul 2>&1 && exit /b 0
set "DOCKER_CONFIG=%ORIG_USERPROFILE%\.docker"
docker info --format "{{.ServerVersion}}" >nul 2>&1 && exit /b 0
echo.
echo   Docker Desktop isn't running. Open it, wait until it says "Engine running", then try again.
echo.
pause
exit /b 1

:done
echo.
pause
goto menu
