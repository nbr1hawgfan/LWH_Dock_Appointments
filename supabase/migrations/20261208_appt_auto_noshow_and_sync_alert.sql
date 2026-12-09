-- Applied 2026-12-08 (Supabase migration "appt_auto_noshow_and_sync_alert").
-- 1. appt_auto_noshow(): a load still BOOKED (never checked in, no photos) becomes NO_SHOW once its
--    location's dock has been closed for appt_settings.auto_noshow_hours (default 2; 0 = off).
--    Only appointments on/after appt_settings.auto_noshow_since (2026-12-09). Adds a team note
--    and an 'no_show' history event by 'Auto'. No emails or pushes.
-- 2. TLand sync health: Sync-Appointments.ps1 calls appt_export_report() after every run.
--    appt_sync_watch() emails tland_alert_to (kind 'alert') once if no good run for
--    tland_alert_minutes (default 60), and once more when it recovers.
-- 3. Both run from appt_tick() every 10 minutes.
--
-- Settings (SQL editor):
--   update appt_settings set auto_noshow_hours = 3 where id = 1;            -- wait longer after close
--   update appt_settings set auto_noshow_hours = 0 where id = 1;            -- turn auto no-show off
--   update appt_settings set tland_alert_to = 'a@x.com,b@y.com' where id = 1;
--   update appt_settings set tland_alert_minutes = 90 where id = 1;
-- Full function bodies: see the live database (pg_get_functiondef) — this file records the change.
alter table appt_settings add column if not exists auto_noshow_hours integer not null default 2,
  add column if not exists auto_noshow_since date;
alter table appt_settings add column if not exists tland_last_ok timestamptz,
  add column if not exists tland_last_fail timestamptz,
  add column if not exists tland_last_msg text,
  add column if not exists tland_alert_at timestamptz,
  add column if not exists tland_alert_minutes integer not null default 60,
  add column if not exists tland_alert_to text not null default 'tjennings@logistics-warehouse.com';
