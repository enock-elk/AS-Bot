@echo off
setlocal
cd /d "%~dp0"

set "ELECTRON=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON%" (
  echo OneSpace Automation cannot start yet.
  echo Electron is missing from node_modules\electron\dist\electron.exe.
  echo In this folder, run: npm.cmd install
  echo.
  pause
  exit /b 1
)

rem Launch inside the signed Electron program. The packaged exe in dist\
rem is unsigned, so Windows Smart App Control blocks that file.
start "" "%ELECTRON%" "%~dp0"
exit /b 0
