@echo off
REM Creates the "LWH Appt Sync to TLand" scheduled task (every 15 minutes). Asks for your Windows password once.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Register-ApptSyncTask.ps1"
echo.
pause
