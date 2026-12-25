@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist scripts\start.mjs (
  echo 请先完整解压 ChalkAI Physics，再双击解压目录中的 start.cmd。
  pause
  exit /b 1
)
if exist runtime\node.exe (
  runtime\node.exe scripts\start.mjs
) else (
  where node.exe >nul 2>nul
  if errorlevel 1 (
    echo 没有找到 Node.js。请从 https://nodejs.org/ 安装 Node.js 24，再双击 start.cmd。
    echo 也可以使用自带运行环境的本机版，或直接打开单文件示范课。
    pause
    exit /b 1
  )
  node scripts\start.mjs
)
if errorlevel 1 (
  pause
  exit /b 1
)
