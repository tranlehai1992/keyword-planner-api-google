@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "APP_DIR=%~dp0"
set "EXE_PATH=%APP_DIR%Keyword-Planner-Launcher.exe"

if not exist "%EXE_PATH%" (
    echo Dang khoi tao Mini App Keyword-Planner-Launcher.exe cho may tinh nay...
    call "%APP_DIR%scripts\build-launcher.bat"
    if %ERRORLEVEL% neq 0 (
        echo [LOI] Khong the tao Keyword-Planner-Launcher.exe.
        pause
        exit /b 1
    )
)

powershell -NoProfile -Command "try { Unblock-File -LiteralPath $env:EXE_PATH -ErrorAction SilentlyContinue } catch {}; $ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop'); $s = $ws.CreateShortcut((Join-Path $desk 'Keyword Planner SEO.lnk')); $s.TargetPath = $env:EXE_PATH; $s.WorkingDirectory = $env:APP_DIR; $s.IconLocation = $env:EXE_PATH + ',0'; $s.Description = 'Keyword Planner SEO - Trinh Quan Ly May Chu & Phan Tich Tu Khoa'; $s.Save()"

echo.
echo [THANH CONG] Da tao bieu tuong "Keyword Planner SEO" ngoai man hinh Desktop!
echo Tu gio ban chi can bam dup bieu tuong KP tren Desktop de mo Mini App quan ly Bat/Tat/Restart ^& Giao dien Web.
echo.
pause
