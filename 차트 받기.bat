@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PY=python
where python >nul 2>nul || set PY=py
echo watchlist.txt 에 적힌 종목의 차트를 받습니다.
%PY% collector\collect.py
echo.
pause
