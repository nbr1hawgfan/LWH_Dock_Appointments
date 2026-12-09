@echo off
REM Catch-up sync: ArcBest dock appointments -> TLand
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Sync-Appointments.ps1"
echo.
pause
