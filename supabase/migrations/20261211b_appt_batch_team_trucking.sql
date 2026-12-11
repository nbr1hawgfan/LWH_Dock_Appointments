-- Applied 2026-12-11 (Supabase migration "appt_batch_team_trucking").  v2.6.0
-- 1) Open bookings per email: default and Hwy 45 raised to 300.
-- 2) Trucking company (actual_carrier) can be entered at booking: carrier page (single + batch) and team (single + batch).
--    It is the "Trucking company" on the load window and prints on the driver check-in sheet, so the dock doesn't write it in.
-- 3) appt_admin_book_batch(token, p, force): team batch booking (admin role). Each row goes through appt_admin_book,
--    so team rules apply (Override bypasses full / blocked / short notice / cutoff / day full, and one-truck-per-order).
alter table public.appt_settings alter column max_open_per_email set default 300;
update public.appt_settings set max_open_per_email = 300 where max_open_per_email < 300;
-- (function bodies as applied: see the migration in Supabase; appt_book_core, appt_book_batch and appt_admin_book now carry actual_carrier)

-- FIX applied 2026-12-11 3:22 PM CT (migration "appt_fix_blank_actual_carrier"): appt_appointments.actual_carrier is NOT NULL
-- (default ''), but appt_book_core and appt_admin_book wrote nullif(...,'') = NULL when Trucking company was left blank, so every
-- booking without a trucking company failed (carrier page 11:43 AM-3:21 PM CT Dec 11, team Book 11:29 AM-3:07 PM CT).
-- Both now write appt_clean(p->>'actual_carrier',80) (empty string when blank).
