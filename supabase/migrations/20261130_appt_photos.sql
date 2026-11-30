-- Dock photos (v1.7.0). Applied as Supabase migration "appt_photos".
-- Table appt_photos + private bucket dock-photos; photo count / damage flag added to appt_admin_board and appt_admin_search rows.
-- Files go through the dock-photos Edge Function (supabase/functions/dock-photos), which checks the team sign-in.
create table if not exists public.appt_photos (
  id bigserial primary key,
  appt_id bigint not null references public.appt_appointments(id) on delete cascade,
  path text not null unique,
  kind text not null default 'other',     -- seal | open | load | damage | paperwork | other
  note text, taken_by text, taken_at timestamptz not null default now(), bytes int, w int, h int
);
create index if not exists appt_photos_appt_idx on public.appt_photos (appt_id);
alter table public.appt_photos enable row level security;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dock-photos', 'dock-photos', false, 5242880, array['image/jpeg']) on conflict (id) do nothing;
