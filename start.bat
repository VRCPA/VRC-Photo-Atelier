@echo off
setlocal
chcp 65001 >nul
title VRC Photo Atelier
cd /d "%~dp0"

echo Building VRC Photo Atelier...
call npm run pack
set "EXIT_CODE=%errorlevel%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] Build failed with exit code %EXIT_CODE%.
  pause
  exit /b %EXIT_CODE%
)

if not exist "release\win-unpacked\VRCPA.exe" (
  echo.
  echo [ERROR] Executable not found: release\win-unpacked\VRCPA.exe
  pause
  exit /b 1
)

start "" "release\win-unpacked\VRCPA.exe"
endlocal
