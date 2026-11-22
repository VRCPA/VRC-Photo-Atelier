@echo off
chcp 65001 >nul
title VRC Photo Atelier - 网页调试版
cd /d "%~dp0"
echo 网页调试版：不支持工作目录与保存，日常使用请运行“启动桌面版.bat”
node scripts\fetch-assets.mjs --quiet
start "" "http://localhost:5173"
npm run dev
