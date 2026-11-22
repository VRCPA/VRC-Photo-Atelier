@echo off
chcp 65001 >nul
title VRC Photo Atelier - 沙盒环境
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [缺少 Node.js] 请先安装 Node.js 18 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo.
  echo   [缺少依赖] 请先在本目录执行 npm install。
  echo.
  pause
  exit /b 1
)

echo.
echo   VRC Photo Atelier 沙盒环境
echo   ─────────────────────────────
echo   沙盒使用独立的配置目录，不会改动你日常使用时的设置与最近目录。
echo.
choice /c 12 /n /m "  1 = 继续当前沙盒    2 = 重置后启动（走首次启动向导）  "
if errorlevel 2 (
  set "VRCPA_SANDBOX_ARGS=--fresh"
) else (
  set "VRCPA_SANDBOX_ARGS="
)
echo.
echo.

node scripts\sandbox.mjs %VRCPA_SANDBOX_ARGS% %*
set "VRCPA_EXIT=%errorlevel%"
if not "%VRCPA_EXIT%"=="0" pause
exit /b %VRCPA_EXIT%
