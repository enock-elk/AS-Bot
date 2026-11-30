@echo off
setlocal
cd /d "%~dp0"

where npm >nul 2>&1
if errorlevel 1 (
  echo Node.js is required on this PC to rebuild the app.
  echo Install the LTS version from https://nodejs.org and then run this again.
  echo Other PCs only need the exe from the dist folder. They do not need Node.js.
  pause
  exit /b 1
)

echo Installing dependencies...
call npm install
if errorlevel 1 goto :fail

echo.
echo Building the Windows installer and portable exe...
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npm run dist
if errorlevel 1 goto :fail

echo.
echo Done. Share either file in the dist folder:
echo   OneSpace-Automation-Setup-*.exe      installs and adds a Start menu shortcut
echo   OneSpace-Automation-*-portable.exe   runs without installing
echo.
echo Logins and macros stay in the user's AppData folder, so installing a newer
echo build does not wipe them. Bump "version" in package.json before you rebuild
echo when you want the new file name and in-app version to match.
start "" "%~dp0dist"
pause
exit /b 0

:fail
echo.
echo Build failed. See the messages above.
pause
exit /b 1
