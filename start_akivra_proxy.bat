@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title Akivra-IPTV Home Proxy v10.1 MAX (Samara)

set "BASE_DIR=C:\actions-runner"
set "LOG_DIR=%BASE_DIR%\logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

:: Подхватываем TG_BOT_TOKEN и TUNA_TOKEN из реестра (Machine / User), если задача запущена до перезагрузки
if "%TG_BOT_TOKEN%"=="" (
    for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "$v=[Environment]::GetEnvironmentVariable('TG_BOT_TOKEN','Machine'); if(-not $v){$v=[Environment]::GetEnvironmentVariable('TG_BOT_TOKEN','User')}; if($v){Write-Output $v}" 2^>nul`) do set "TG_BOT_TOKEN=%%T"
)
if "%TUNA_TOKEN%"=="" (
    for /f "usebackq delims=" %%T in (`powershell -NoProfile -Command "$v=[Environment]::GetEnvironmentVariable('TUNA_TOKEN','Machine'); if(-not $v){$v=[Environment]::GetEnvironmentVariable('TUNA_TOKEN','User')}; if($v){Write-Output $v}" 2^>nul`) do set "TUNA_TOKEN=%%T"
)

if "%TG_BOT_TOKEN%"=="" (
    echo [ERR] Переменная окружения TG_BOT_TOKEN не задана!
    echo Выполните в PowerShell от Администратора:
    echo   [Environment]::SetEnvironmentVariable("TG_BOT_TOKEN", "ВАШ_ТОКЕН", "Machine")
    exit /b 1
)

:loop
for /f "tokens=1-3 delims=. " %%a in ("%date%") do set "D=%%c-%%b-%%a"
set "LOG_FILE=%LOG_DIR%\proxy_%D%.log"

:: Ротация логов старше 7 дней
forfiles /p "%LOG_DIR%" /m proxy_*.log /d -7 /c "cmd /c del /q @path" >nul 2>&1

echo [%date% %time%] Starting Akivra Home Proxy v10.1 MAX... >> "%LOG_FILE%"
python -u "%BASE_DIR%\home_stream_proxy.py" >> "%LOG_FILE%" 2>&1
set "RC=%ERRORLEVEL%"
echo [%date% %time%] Proxy exited with code %RC%. Restarting in 5s... >> "%LOG_FILE%"
timeout /t 5 /nobreak >nul
goto loop
