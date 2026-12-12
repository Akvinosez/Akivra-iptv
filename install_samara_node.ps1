# Akivra-IPTV — Установщик домашнего узла v10.1 MAX (Самара, Windows 10/11)
# Запустите в PowerShell от имени Администратора под вашей учётной записью Windows:
#   powershell -ExecutionPolicy Bypass -File .\install_samara_node.ps1

$ErrorActionPreference = "Continue"
$TargetDir = "C:\actions-runner"
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
New-Item -ItemType Directory -Force -Path "$TargetDir\logs" | Out-Null

Write-Host "=== 1. Проверка Python, FFmpeg и Tuna ===" -ForegroundColor Cyan
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "[!] Python не найден. Устанавливаем Python 3.11..." -ForegroundColor Yellow
    winget install --id Python.Python.3.11 -e --accept-source-agreements --accept-package-agreements
} else {
    Write-Host "[OK] Python: $(python --version 2>&1)" -ForegroundColor Green
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Host "[*] Устанавливаем FFmpeg через winget..." -ForegroundColor Yellow
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
} else {
    Write-Host "[OK] FFmpeg уже установлен." -ForegroundColor Green
}

if (-not (Get-Command tuna -ErrorAction SilentlyContinue)) {
    Write-Host "[*] Устанавливаем Tuna через winget..." -ForegroundColor Yellow
    winget install --id yruslan.tuna -e --accept-source-agreements --accept-package-agreements
} else {
    Write-Host "[OK] Tuna уже установлена." -ForegroundColor Green
}

Write-Host "=== 2. Копирование файлов прокси v10.1 MAX в $TargetDir ===" -ForegroundColor Cyan
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Copy-Item -Force "$ScriptDir\home_stream_proxy.py" "$TargetDir\home_stream_proxy.py"
Copy-Item -Force "$ScriptDir\start_akivra_proxy.bat" "$TargetDir\start_akivra_proxy.bat"

Write-Host "=== 3. Проверка и синхронизация переменных окружения (User -> Machine) ===" -ForegroundColor Cyan
$botTokMachine = [Environment]::GetEnvironmentVariable("TG_BOT_TOKEN", "Machine")
$botTokUser = [Environment]::GetEnvironmentVariable("TG_BOT_TOKEN", "User")
$botTok = if ($botTokMachine) { $botTokMachine } else { $botTokUser }

if ($botTokUser -and -not $botTokMachine) {
    [Environment]::SetEnvironmentVariable("TG_BOT_TOKEN", $botTokUser, "Machine")
    Write-Host "[OK] TG_BOT_TOKEN скопирован из User в Machine (доступен до входа в систему)." -ForegroundColor Green
} elseif ($botTok) {
    Write-Host "[OK] TG_BOT_TOKEN обнаружен." -ForegroundColor Green
} else {
    Write-Host "[!] TG_BOT_TOKEN не задан. Задайте его командой:" -ForegroundColor Yellow
    Write-Host '    [Environment]::SetEnvironmentVariable("TG_BOT_TOKEN", "ВАШ_ТОКЕН_БОТА", "Machine")' -ForegroundColor White
}

$tunaTokMachine = [Environment]::GetEnvironmentVariable("TUNA_TOKEN", "Machine")
$tunaTokUser = [Environment]::GetEnvironmentVariable("TUNA_TOKEN", "User")
if ($tunaTokUser -and -not $tunaTokMachine) {
    [Environment]::SetEnvironmentVariable("TUNA_TOKEN", $tunaTokUser, "Machine")
    Write-Host "[OK] TUNA_TOKEN скопирован из User в Machine." -ForegroundColor Green
}

$tunaCfgPaths = @(
    "$env:USERPROFILE\.config\tuna",
    "$env:APPDATA\tuna"
)
$hasTunaCfg = $false
foreach ($p in $tunaCfgPaths) {
    if (Test-Path $p) { $hasTunaCfg = $true }
}
if ($hasTunaCfg -or $tunaTokMachine -or $tunaTokUser) {
    Write-Host "[OK] Конфигурация Tuna обнаружена в профиле пользователя ($env:USERNAME)." -ForegroundColor Green
} else {
    Write-Host "[!] Токен Tuna пока не сохранён. Выполните: tuna config save-token <ВАШ_ТОКЕН>" -ForegroundColor Yellow
}

Write-Host "=== 4. Открытие порта 8787 (LAN TCP) в Брандмауэре Windows ===" -ForegroundColor Cyan
if (-not (Get-NetFirewallRule -DisplayName "Akivra Proxy 8787" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "Akivra Proxy 8787" -Direction Inbound -Protocol TCP -LocalPort 8787 -Profile Private,Domain -Action Allow | Out-Null
    Write-Host "[OK] Правило брандмауэра для порта 8787 создано (LAN Private/Domain)." -ForegroundColor Green
} else {
    Write-Host "[OK] Правило брандмауэра уже существует." -ForegroundColor Green
}

Write-Host "=== 5. Регистрация автозапуска от имени пользователя $env:USERNAME ===" -ForegroundColor Cyan
$TaskName = "AkivraHomeProxy"
$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$Action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$TargetDir\start_akivra_proxy.bat`"" -WorkingDirectory $TargetDir
$Triggers = @(
    (New-ScheduledTaskTrigger -AtStartup),
    (New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser)
)
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -MultipleInstances IgnoreNew

try {
    # S4U запускает задачу от вашего пользователя даже без входа в Windows и видит ваш профиль Tuna (%USERPROFILE%)
    $Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType S4U -RunLevel Highest
    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers -Settings $Settings -Principal $Principal -Force -ErrorAction Stop | Out-Null
    Write-Host "[OK] Задача '$TaskName' зарегистрирована под $CurrentUser (S4U: старт до входа + доступ к профилю Tuna)." -ForegroundColor Green
} catch {
    Write-Host "[!] S4U недоступен для $CurrentUser ($($_.Exception.Message)). Переключаемся на Interactive..." -ForegroundColor Yellow
    $Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers -Settings $Settings -Principal $Principal -Force | Out-Null
    Write-Host "[OK] Задача '$TaskName' зарегистрирована под $CurrentUser (Interactive при входе в систему)." -ForegroundColor Green
}

Write-Host "=== 6. Проверка и запуск ===" -ForegroundColor Cyan
if ($botTok) {
    Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 3
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8787/health" -TimeoutSec 5
        Write-Host "[OK] Прокси отвечает! Версия: $($resp.version), LAN: $($resp.lan_url)" -ForegroundColor Green
        Write-Host "Откройте с телефона в домашней сети: $($resp.lan_url)/dashboard" -ForegroundColor Cyan
    } catch {
        Write-Host "[!] Сервис запущен, но /health ещё инициализируется. Проверьте логи в $TargetDir\logs\" -ForegroundColor Yellow
    }
}
Write-Host "=== Готово! Если Tuna ещё не авторизована: tuna config save-token <ВАШ_ТОКЕН> ===" -ForegroundColor Green
