<#
  Creates (or replaces) the scheduled task "LWH Appt Sync to TLand":
  every 15 minutes, all day, every day, whether or not you are signed in to APP02.
  Run it once on APP02 from Setup-ScheduledTask.cmd. It asks for your Windows password
  so the task can run while you are signed out (same as the McLeod / Samsara tasks).
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$name = 'LWH Appt Sync to TLand'
$script = Join-Path $here 'Sync-Appointments.ps1'
if (-not (Test-Path (Join-Path $here 'config.json'))) { throw 'Make config.json first (copy config.sample.json and paste the export key).' }

$user = '{0}\{1}' -f $env:USERDOMAIN, $env:USERNAME
$cred = Get-Credential -UserName $user -Message "Windows password for $user (lets the sync run while you are signed out)"

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $script) -WorkingDirectory $here
# daily trigger at midnight, repeating every 15 minutes for the whole day
$trigger = New-ScheduledTaskTrigger -Daily -At '00:00'
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At '00:00' -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 1)).Repetition
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)

if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited `
    -Description 'ArcBest dock appointments (Supabase) -> TLand. Logs: logs\ApptSync_yyyyMM.log' | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Task '$name' created and started. Check logs\ in $here in a minute."
