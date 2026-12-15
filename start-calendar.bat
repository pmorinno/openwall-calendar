@echo off
REM Windows: double-click to start the calendar full screen.
cd /d "%~dp0"
set PY=python
where py >nul 2>nul && set PY=py
start "OpenWall Calendar server" /min %PY% server.py
set /a TRIES=0
:wait
set /a TRIES+=1
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:8787/ | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 if %TRIES% LSS 30 ( timeout /t 1 /nobreak >nul & goto wait )
start "" msedge --kiosk http://127.0.0.1:8787 --edge-kiosk-type=fullscreen
echo Calendar running. Press Alt+F4 to leave full screen. Close the minimized "OpenWall Calendar server" window to stop it.
