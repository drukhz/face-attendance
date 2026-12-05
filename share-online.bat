@echo off
REM ==================================================================
REM  FaceAttend - make the app reachable from ANY phone over the internet
REM  using a free Cloudflare quick tunnel (no account needed).
REM  Close this window to stop sharing.
REM ==================================================================
title FaceAttend - internet link (close this window to stop sharing)
cd /d "%~dp0"

REM 1) make sure the app itself is running
netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul
if errorlevel 1 (
    echo Starting the FaceAttend server first...
    start "" "%~dp0start.bat"
    timeout /t 6 >nul
)

REM 2) find cloudflared (install it once with winget if missing)
set "CF="
where cloudflared >nul 2>nul && set "CF=cloudflared"
if not defined CF if exist "%ProgramFiles(x86)%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles(x86)%\cloudflared\cloudflared.exe"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if defined CF goto run

echo Cloudflare Tunnel is not installed yet - installing it once (approve the prompt if Windows asks)...
winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
if exist "%ProgramFiles(x86)%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles(x86)%\cloudflared\cloudflared.exe"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if defined CF goto run
echo.
echo Could not find cloudflared after installing. Close this window and double-click share-online.bat again.
pause
exit /b 1

:run
echo.
echo  =====================================================================
echo   In a few seconds a link like  https://something.trycloudflare.com
echo   appears below (inside a box). Open it on your phone and add:
echo        /login   /logout   /register   /dashboard
echo   Anyone with the link can open the app - share it only with your group.
echo   The link changes every time you run this. Close this window to stop.
echo  =====================================================================
echo.
"%CF%" tunnel --no-autoupdate --url https://localhost:5000 --no-tls-verify
pause
