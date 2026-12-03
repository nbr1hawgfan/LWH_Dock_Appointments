-- Actual trucking company + driver into the team-side feeds GAS reads (calendar, WMS list, daily/next-day schedule).
-- Carrier-facing emails (appt_mail_payload) are unchanged. Applied 2026-12-02.
create or replace function appt_carrier_extra(a appt_appointments)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('actual_carrier', a.actual_carrier, 'driver_name', a.driver_name, 'driver_phone', a.driver_phone)
$$;
-- appt_gas_cal_pull: items now include appt_carrier_extra(a)
-- appt_wms_payload: items now include 'actual_carrier'
-- appt_tick: daily + next-day schedule items now include 'actual_carrier'
-- (full definitions applied via Supabase migration "appt_actual_carrier_feeds")
