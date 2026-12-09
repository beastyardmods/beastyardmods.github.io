@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0deploy\windows\start.ps1" -Cloudflare
if errorlevel 1 pause
