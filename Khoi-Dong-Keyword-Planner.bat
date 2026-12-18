@echo off
chcp 65001 >nul
title Keyword Planner - SEO Tu Khoa ^& San Pham
cd /d "%~dp0"

where node >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo [LOI] Khong tim thay Node.js tren may tinh nay.
    echo Vui long cai dat Node.js ^(ban LTS hoac v22+^) tai https://nodejs.org/
    pause
    exit /b 1
)

echo =================================================================
echo   DANG KHOI DONG UNG DUNG PHAN TICH TU KHOA ^& SAN PHAM SEO...
echo =================================================================
node src/start.mjs --open
if %ERRORLEVEL% neq 0 (
    echo.
    echo [THONG BAO] Ung dung da dung voi ma trang thai %ERRORLEVEL%.
    pause
)
