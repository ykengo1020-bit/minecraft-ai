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
if defined NEED_INSTALL (
  echo Installing / updating libraries. This takes a minute...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo [!] npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

rem --- Start the LM Studio server automatically (if LM Studio is installed) ---
set "LMS=%USERPROFILE%\.lmstudio\bin\lms.exe"
if exist "%LMS%" (
  echo Starting LM Studio server...
  "%LMS%" server start > nul 2>&1
)

echo Browser mode: the control panel opens in your web browser.
node src\index.js
pause
