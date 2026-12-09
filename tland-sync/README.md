# Dock Appointments -> TLand

Copies the ArcBest dock appointment data from Supabase into TLand on APP02 every 15 minutes.
Standalone, like the PTO and Customer Footage syncs: its own folder, script, log and scheduled task.
It does **not** touch `Sync-TLand.ps1`.

## What lands in TLand
| Table / view | What it holds |
|---|---|
| `dbo.ApptAppointments` | One row per load: location, IN/OUT, appointment time, status, booked carrier and actual trucking company, PO/BOL/SO, trailer, seal, door, check-in / at-door / done / cancelled times, reschedules, photo count, damage flag |
| `dbo.ApptHistory` | Every event: booked, checked in, at door, done, rescheduled (from/to), edited, cancelled, photos, and who did it |
| `dbo.ApptShipments` | ArcBest shipment lines (origin, model, qty), mirrored, so deleted lines drop off |
| `dbo.ApptSites` | Locations (Hwy 45 = 1), doors and daily limits |
| `dbo.vApptLoads` | Loads plus minutes early/late, minutes waiting for a door, minutes at the door, minutes on site, booked hours ahead, units |

Times are Central (Fort Smith) local. Carrier contact details and driver names/phones are **not** copied.

## One-time setup on APP02
1. Copy this `tland-sync` folder to `C:\Scripts\ApptSync-TLand`.
2. In SSMS on TLand, run **`01_Create_Appt_Tables.sql`**.
3. Get the export key. In Supabase, go to SQL Editor and run:
   `select export_key from appt_settings where id = 1;`
4. Copy `config.sample.json` to **`config.json`** and paste the key into `ExportKey`.
5. Double-click **`Run-ApptSync.cmd`**. The first run copies everything. The window should end with `OK ... TLand now has N loads`.
6. Double-click **`Setup-ScheduledTask.cmd`** and enter your Windows password. This creates **LWH Appt Sync to TLand**, which runs every 15 minutes whether or not you are signed in.

## Day to day
- Log: `logs\ApptSync_yyyyMM.log`, one line per run (`OK ...` or `FAILED ...`). Logs older than 6 months are deleted.
- `Run-FullResync.cmd` re-sends everything. It is safe any time, for example after restoring TLand.
- Each run asks for changes since the last run, minus 10 minutes, so nothing slips between runs.
- If the export key ever needs changing: in Supabase run `update appt_settings set export_key = encode(extensions.gen_random_bytes(24),'hex') where id = 1;` then paste the new key into `config.json`.

## Alert if the sync stops
Each run tells Supabase whether it worked. If there is no good run for **60 minutes**, an email goes to
tjennings@logistics-warehouse.com ("TLand sync has not run since ..."), once, plus one more when it is running again.
Change the address or the wait in the Supabase SQL editor:
`update appt_settings set tland_alert_to = 'you@x.com,other@y.com', tland_alert_minutes = 60 where id = 1;`
The alert email is sent by the dock app's Apps Script mailer (needs the Dec 8 `gas/Code.gs`).

## Quick check
```sql
SELECT ApptDate, DirectionName, COUNT(*) Loads,
       SUM(CASE WHEN Status = 'DONE' THEN 1 ELSE 0 END) Done,
       AVG(WaitForDoorMin) AvgWaitMin, AVG(AtDoorMin) AvgAtDoorMin, SUM(Units) Units
FROM dbo.vApptLoads WHERE IsLive = 1
GROUP BY ApptDate, DirectionName ORDER BY ApptDate DESC, DirectionName;
```
