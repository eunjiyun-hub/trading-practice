@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PY=python
where python >nul 2>nul || set PY=py
%PY% server.py
echo.
echo 창이 바로 닫히지 않게 멈춰 둡니다. 위에 오류가 보이면 그 내용을 알려 주세요.
pause
