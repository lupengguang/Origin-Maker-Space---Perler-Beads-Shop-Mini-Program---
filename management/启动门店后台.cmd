@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo 请安装 Node.js 22 或更高版本 & pause & exit /b 1)
set "MANAGEMENT_MODE=demo"
set "MANAGEMENT_PORT=4318"
echo 本机管理后台 http://127.0.0.1:4318/
echo 服务启动后，请在浏览器打开上方地址。按 Ctrl+C 停止。
node server.js
pause
