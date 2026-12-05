@echo off
setlocal EnableExtensions
title GAMEHUB X - Build Installer
cd /d "%~dp0"
echo Building GAMEHUB X Windows installer (.exe) ...
if not exist venv\Scripts\python.exe ( echo Run START_GAMEHUB_X.bat once first. & pause & exit /b )
venv\Scripts\python.exe -m pip install --quiet pyinstaller
venv\Scripts\pyinstaller.exe --noconfirm --name backend --distpath dist-backend --hidden-import util --hidden-import sysmon --hidden-import recorder --hidden-import clipforge --hidden-import ai --hidden-import optimizer --collect-submodules uvicorn --collect-submodules anyio --collect-all imageio_ffmpeg --collect-all yt_dlp backend\main.py
if errorlevel 1 ( echo Backend build failed. & pause & exit /b )
call npm install --no-audit --no-fund
call npx electron-builder --win --publish never
if errorlevel 1 ( echo Installer build failed. & pause & exit /b )
echo.
echo Done. Your installer is in the "dist" folder: GAMEHUB X Setup 10.0.0-beta.1.exe
explorer dist
pause
