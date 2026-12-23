@echo off
cd /d "%~dp0"
title Minecraft AI
chcp 65001 > nul

where node > nul 2>&1
if errorlevel 1 (
  echo.
  echo [!] Node.js is not installed.
  echo     Please install Node.js 22 LTS or newer from https://nodejs.org/
  echo     then run start.bat again.
  echo.
  start https://nodejs.org/
  pause
  exit /b 1
)

node -e "process.exit(parseInt(process.versions.node)>=22?0:1)"
if errorlevel 1 (
  echo.
  echo [!] Your Node.js is too old. Please install Node.js 22 LTS or newer from https://nodejs.org/
  echo.
  pause
  exit /b 1
)

set "NEED_INSTALL="
if not exist "node_modules\mineflayer" set "NEED_INSTALL=1"
node src\check-deps.js > nul 2>&1
if errorlevel 1 set "NEED_INSTALL=1"
if not exist "node_modules\electron\dist\electron.exe" set "NEED_INSTALL=1"
if defined NEED_INSTALL (
  echo Installing / updating libraries. This takes a few minutes...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo [!] npm install failed. Check your internet connection and try again.
    echo     You can still use the browser version: server-only.bat
    pause
    exit /b 1
  )
)

rem --- Electron 45+ no longer downloads its program during npm install. Download it here. ---
if not exist "node_modules\electron\dist\electron.exe" (
  echo Downloading the app window program ^(about 100 MB^). Please wait...
  node "node_modules\electron\install.js"
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo.
  echo [!] Could not download the app window program.
  echo     Opening the browser version instead. Check your internet connection and run start.bat again later.
  echo.
  timeout /t 5 > nul
  node src\index.js
  pause
  exit /b 1
)

rem --- Desktop / Start menu shortcuts (opens the app without this black window) ---
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0desktop\make-shortcut.ps1" > nul 2>&1

rem --- Open the app window and close this window ---
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0
