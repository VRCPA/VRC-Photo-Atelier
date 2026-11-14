@echo off
chcp 65001 >nul
title Rom Photo Studio
cd /d "%~dp0"
node scripts\fetch-assets.mjs --quiet
if not exist "release\win-unpacked\RPS.exe" (
  echo 尚未打包，正在构建桌面版...
  call npm run pack
)
start "" "release\win-unpacked\RPS.exe"
