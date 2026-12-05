-- Photo thumbnails + 6-month archive to Google Drive (v1.9.0). Applied as Supabase migration "appt_photo_archive".
-- thumb_path: small (~360px) copy kept in Supabase for the dock board grid, even after the full photo is archived.
-- archived_at / drive_id: set by the Apps Script archive job once the full photo is saved in Drive and removed from the bucket.
alter table public.appt_photos add column if not exists thumb_path text;
alter table public.appt_photos add column if not exists archived_at timestamptz;
alter table public.appt_photos add column if not exists drive_id text;
create index if not exists appt_photos_archive_idx on public.appt_photos (taken_at) where archived_at is null;

-- Days a full-size photo stays in Supabase before the archive job moves it to Drive (0 = never archive).
alter table public.appt_settings add column if not exists photo_archive_days int not null default 180;
