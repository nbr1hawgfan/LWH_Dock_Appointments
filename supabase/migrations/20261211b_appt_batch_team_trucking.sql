-- Applied 2026-12-11 (Supabase migration "appt_batch_team_trucking").  v2.6.0
-- 1) Open bookings per email: default and Hwy 45 raised to 300.
-- 2) Trucking company (actual_carrier) can be entered at booking: carrier page (single + batch) and team (single + batch).
--    It is the "Trucking company" on the load window and prints on the driver check-in sheet, so the dock doesn't write it in.
-- 3) appt_admin_book_batch(token, p, force): team batch booking (admin role). Each row goes through appt_admin_book,
--    so team rules apply (Override bypasses full / blocked / short notice / cutoff / day full, and one-truck-per-order).
alter table public.appt_settings alter column max_open_per_email set default 300;
update public.appt_settings set max_open_per_email = 300 where max_open_per_email < 300;
-- (function bodies as applied: see the migration in Supabase; appt_book_core, appt_book_batch and appt_admin_book now carry actual_carrier)
