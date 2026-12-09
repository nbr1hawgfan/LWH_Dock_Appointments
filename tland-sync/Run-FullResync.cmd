@echo off
REM Re-sends every load, event and shipment line to TLand. Safe to run any time.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Sync-Appointments.ps1" -Full
echo.
pause
