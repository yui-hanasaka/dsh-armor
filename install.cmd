@echo off
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 node，请先安装 Node.js 再运行。
  pause
  exit /b 1
)
node "%~dp0install.mjs" %*
echo.
pause
