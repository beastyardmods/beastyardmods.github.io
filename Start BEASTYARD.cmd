@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1

if not exist "compose.yaml" (
    echo Put this file in the Beastyard folder beside compose.yaml.
    goto failed
)
where docker.exe >nul 2>&1
if errorlevel 1 (
    echo Install Docker Desktop for Windows, then reopen this file.
    goto failed
)
rem Use only local Windows Docker pipes and keep this choice inside the launcher.
set "DOCKER_CONTEXT="
set "DOCKER_HOST=npipe:////./pipe/dockerDesktopLinuxEngine"
call :check_linux
if not errorlevel 1 goto menu
set "DOCKER_HOST=npipe:////./pipe/docker_engine"
call :check_linux
if not errorlevel 1 goto menu

echo Could not connect to a local Linux engine. Docker reported:
set "DOCKER_HOST=npipe:////./pipe/dockerDesktopLinuxEngine"
docker.exe info --format "Docker Desktop engine: {{.OSType}}"
set "DOCKER_HOST=npipe:////./pipe/docker_engine"
docker.exe info --format "Default engine: {{.OSType}}"
echo If Docker reports Windows, right-click the Docker Desktop tray icon and choose Switch to Linux containers.
goto failed

:menu
echo.
echo BEASTYARD local setup
echo 1. Start or update BEASTYARD
echo 2. Make a verified profile an admin
echo X. Close
choice /c 12X /n /m "Choose an option: "
if errorlevel 3 goto done
if errorlevel 2 goto admin
if not errorlevel 1 goto done

powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if (!(Test-Path -LiteralPath '.env')) { $bytes=New-Object byte[] 32; $rng=[Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }; $secret=[BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant(); [IO.File]::WriteAllText((Join-Path (Get-Location).Path '.env'), 'BETTER_AUTH_SECRET=' + $secret + [Environment]::NewLine, [Text.Encoding]::ASCII) }"
if errorlevel 1 goto failed
echo Building and starting BEASTYARD. The first run can take a few minutes.
docker.exe compose up -d --build
if errorlevel 1 goto failed
start "" "http://localhost:3000/"
start "" "http://localhost:8025/"
goto menu

:admin
powershell.exe -NoProfile -Command "$handle=(Read-Host 'Enter your verified BEASTYARD profile handle').Trim().ToLowerInvariant(); if ($handle -notmatch '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$') { Write-Host 'Use your profile handle, with 3 to 40 letters, numbers or hyphens.'; exit 1 }; & docker.exe compose exec -T web npm run operator -- grant-admin $handle; exit $LASTEXITCODE"
if errorlevel 1 echo Start BEASTYARD, verify your email, and finish creating your profile before trying again.
goto menu

:failed
echo.
echo Setup stopped. The message above shows what to check.
pause
popd
exit /b 1

:done
popd
exit /b 0

:check_linux
powershell.exe -NoProfile -NonInteractive -Command "$engineType=& docker.exe info --format '{{.OSType}}' 2>$null; if ($LASTEXITCODE -eq 0 -and ([string]$engineType).Trim() -ieq 'linux') { exit 0 }; exit 1"
exit /b %errorlevel%
