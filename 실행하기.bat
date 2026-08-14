@echo off
cd /d "%~dp0"
echo 코딩 자료 업로드 사이트를 시작합니다...
start "" http://localhost:3000
node server.js
pause
