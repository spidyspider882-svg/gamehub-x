@echo off
setlocal EnableExtensions
title GAMEHUB X - Setup
cd /d "%~dp0"
echo.
echo  ===== GAMEHUB X =====
echo  First run installs everything automatically. Please wait...
echo.
set NEEDRESTART=
node --version >nul 2>nul
if errorlevel 1 (
  echo [1/4] Installing Node.js ...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  set NEEDRESTART=1
)
python --version >nul 2>nul
if errorlevel 1 (
  echo [2/4] Installing Python ...
  winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
  set NEEDRESTART=1
)
if defined NEEDRESTART (
  echo.
  echo  Tools installed. Close this window and double-click START_GAMEHUB_X.bat again.
  pause
  exit /b
)
if not exist venv\Scripts\python.exe (
  echo [3/4] Creating Python environment ...
  python -m venv venv
)
if not exist venv\.ready (
  venv\Scripts\python.exe -m pip install --quiet --upgrade pip
  venv\Scripts\python.exe -m pip install --quiet -r backend\requirements.txt
  if errorlevel 1 ( echo Python packages failed to install. Check your internet. & pause & exit /b )
  echo ok> venv\.ready
)
if not exist node_modules\electron (
  echo [4/4] Installing app files, this takes a few minutes the first time ...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( echo npm install failed. Check your internet. & pause & exit /b )
)
echo Starting GAMEHUB X ...
start "" /min cmd /c "npm start"
exit /b
