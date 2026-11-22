@echo off
chcp 65001 >nul
title VRC Photo Atelier - 一键启动
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [缺少 Node.js]
  echo   请先安装 Node.js 18 或更高版本：https://nodejs.org/
  echo   安装完成后重新双击本文件。
  echo.
  pause
  exit /b 1
)

echo.
echo   VRC Photo Atelier 一键启动
echo   ─────────────────────────────
echo.

if not exist "node_modules\vite" (
  echo   [1/3] 安装依赖（首次约 3-5 分钟，需联网）...
  call npm install
  if errorlevel 1 goto fail
) else (
  echo   [1/3] 依赖已就绪，跳过安装。
)

echo   [2/3] 检查 AI 模型与 wasm 资源（缺失时自动下载，约 277 MB）...
call node scripts\fetch-assets.mjs
if errorlevel 1 goto fail

if not exist "release\win-unpacked\VRCPA.exe" (
  echo   [3/3] 首次启动，正在打包桌面版（约 1-3 分钟）...
  call npm run pack
  if errorlevel 1 goto fail
) else (
  echo   [3/3] 已有打包结果，直接启动。
)

echo.
echo   启动中...
start "" "release\win-unpacked\VRCPA.exe"
exit /b 0

:fail
echo.
echo   [失败] 上一步出错，请把上面的报错信息发给作者。
echo.
pause
exit /b 1
