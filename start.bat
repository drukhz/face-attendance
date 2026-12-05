@echo off
REM ==========================================================
REM  FaceAttend - double-click to start the app.
REM  Keeps running while this window is open. Close it to stop.
REM ==========================================================
title FaceAttend server - close this window to stop
cd /d "%~dp0"

REM Already running? Just open the dashboard.
netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul
if not errorlevel 1 (
    echo FaceAttend is already running - opening the dashboard...
    start "" "http://localhost:5000/dashboard"
    timeout /t 3 >nul
    exit /b 0
)

if not exist "venv\Scripts\python.exe" (
    echo The virtual environment is missing. Run these once in this folder:
    echo     python -m venv venv
    echo     venv\Scripts\pip install -r requirements.txt
    echo     venv\Scripts\python download_models.py
    pause
    exit /b 1
)

REM Open the dashboard a few seconds after the server starts.
start "" /min cmd /c "timeout /t 4 >nul & start "" http://localhost:5000/dashboard"

venv\Scripts\python.exe app.py
echo.
echo The server has stopped.
pause
