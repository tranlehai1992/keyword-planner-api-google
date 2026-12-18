@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0.."

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
if not exist "%CSC%" (
    echo [LOI] Khong tim thay trinh bien dich .NET Framework csc.exe tren Windows.
    exit /b 1
)

echo [1/2] Dang tao bieu tuong ung dung KP (app.ico ^& public\favicon.ico)...
set "ICOGEN=%TEMP%\kp_icongen_%RANDOM%.exe"
"%CSC%" /nologo /optimize+ /codepage:65001 /r:System.Drawing.dll /out:"%ICOGEN%" "scripts\launcher\IconGenerator.cs"
if %ERRORLEVEL% neq 0 (
    echo [LOI] Khong the bien dich IconGenerator.cs
    exit /b 1
)

"%ICOGEN%" "scripts\launcher\app.ico" "public\favicon.ico"
set "ICO_ERR=%ERRORLEVEL%"
if exist "%ICOGEN%" del /q "%ICOGEN%" >nul 2>&1
if %ICO_ERR% neq 0 (
    echo [LOI] Khong the xuat file icon app.ico
    exit /b 1
)

echo [2/2] Dang dong goi Keyword-Planner-Launcher.exe...
taskkill /F /IM Keyword-Planner-Launcher.exe >nul 2>&1
if %ERRORLEVEL% equ 0 ping -n 2 127.0.0.1 >nul
"%CSC%" /nologo /optimize+ /codepage:65001 /target:winexe /win32icon:"scripts\launcher\app.ico" /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /out:"Keyword-Planner-Launcher.exe" "scripts\launcher\KeywordPlannerLauncher.cs"
if %ERRORLEVEL% neq 0 (
    echo [LOI] Khong the ghi Keyword-Planner-Launcher.exe ^(co the trinh quan ly dang mo, hay tat han truoc khi build lai^).
    exit /b 1
)

echo [HOAN TAT] Da tao thanh cong Keyword-Planner-Launcher.exe!
exit /b 0
