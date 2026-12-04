@echo off
setlocal EnableExtensions
cd /d "%~dp0"
echo ===== Publish a new GAMEHUB X version =====
where git >nul 2>nul || ( echo Git is not installed. Install it from https://git-scm.com then run this again. & pause & exit /b )
set /p V=New version number (example 10.0.0-beta.2): 
if "%V%"=="" exit /b
powershell -NoProfile -Command "(Get-Content package.json) -replace '\"version\": \".*?\"', '\"version\": \"%V%\"' | Set-Content -Encoding ASCII package.json"
powershell -NoProfile -Command "(Get-Content backend\util.py) -replace 'VERSION = \".*?\"', 'VERSION = \"%V%\"' | Set-Content -Encoding ASCII backend\util.py"
git add -A
git commit -m "v%V%"
git tag v%V%
git push
git push --tags
echo.
echo Done. GitHub is now building the installer (about 5-10 minutes).
echo Watch it on your repository: Actions tab. When it finishes, the new version appears under Releases and testers get "Update available".
pause
