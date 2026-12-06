-- Seal number (v2.0.0). Applied as Supabase migration "appt_seal_no".
-- Typed in the load window next to the Seal photo button; saved with the other check-in fields,
-- burned into the photo stamp, searchable on the dock board and in the customer photo viewer.
-- Patches the live functions in place (adds one field each) so nothing else in them changes.
alter table public.appt_appointments add column if not exists seal_no text not null default '';

do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.appt_admin_update(text,bigint,jsonb,boolean)'::regprocedure);
  if position('seal_no' in d) = 0 then
    execute replace(d, $q$('driver_phone',30,'keep',false)$q$, $q$('driver_phone',30,'keep',false), ('seal_no',40,'upper',false)$q$);
  end if;

  d := pg_get_functiondef('public.appt_team_extra(appt_appointments)'::regprocedure);
  if position('seal_no' in d) = 0 then
    execute replace(d, $q$'driver_phone', a.driver_phone)$q$, $q$'driver_phone', a.driver_phone, 'seal_no', a.seal_no)$q$);
  end if;

  d := pg_get_functiondef('public.appt_admin_search(text,text)'::regprocedure);
  if position('seal_no' in d) = 0 then
    execute replace(d, $q$or lower(trailer_no) like q$q$, $q$or lower(trailer_no) like q or lower(seal_no) like q$q$);
  end if;
end $mig$;

-- Keep full-size photos in Supabase for 13 months (customer requires 6, prefers 12) before the Drive archive.
update public.appt_settings set photo_archive_days = 395 where id = 1 and photo_archive_days < 395;
