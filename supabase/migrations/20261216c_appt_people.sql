-- v2.11.0 (applied 2026-12-16, migration "appt_people") Who's Booking: one line per person, with how to reach them and how it's going.
--   appt_admins.shared  = a login several people use (ArcBest). Bookings made with it are credited to the contact name typed on the booking.
--                         Any other team login is credited to that login. Shared logins can't open this list.
--   appt_refusals       + contact / email / phone, so a refusal leads straight to the person.
alter table public.appt_admins add column if not exists shared boolean not null default false;
update public.appt_admins set shared = true where name = 'ArcBest';
alter table public.appt_refusals add column if not exists contact text, add column if not exists email text, add column if not exists phone text;

create or replace function public.appt_log_refusal(p_source text, p_action text, p_who text, p jsonb, r json, p_force boolean default false, p_appt bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; v_site int;
begin
  if coalesce((r->>'ok')::boolean, true) then return; end if;
  begin v_start := nullif(p->>'start','')::timestamptz; exception when others then v_start := null; end;
  begin v_site := nullif(p->>'site_id','')::int; exception when others then v_site := null; end;
  insert into appt_refusals(source, action, who, site_id, direction, ref_no, carrier_name, start_at, code, message, override, appt_id, contact, email, phone)
  values (p_source, p_action, left(p_who, 80), coalesce(v_site, 1), left(upper(p->>'direction'), 5), left(p->>'ref_no', 60), left(p->>'carrier_name', 80),
          v_start, left(r->>'error', 40), left(r->>'message', 400), coalesce(p_force, false), p_appt,
          left(p->>'contact_name', 80), lower(left(p->>'email', 120)), left(p->>'phone', 30));
  delete from appt_refusals where at < now() - interval '90 days';
exception when others then null;   -- never let the log get in the way of a booking
end $$;

create or replace function public.appt_reschedule(p_conf text, p_key text, p_start timestamptz) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json; a appt_appointments;
begin
  r := appt_reschedule_core(p_conf, p_key, p_start);
  if not coalesce((r->>'ok')::boolean, true) then
    a := appt_find(p_conf, p_key);
    perform appt_log_refusal('carrier', 'reschedule', a.contact_name, jsonb_build_object('start', p_start, 'site_id', a.site_id, 'direction', a.direction,
      'ref_no', coalesce(a.ref_no, p_conf), 'carrier_name', a.carrier_name, 'contact_name', a.contact_name, 'email', a.email, 'phone', a.phone), r, false, a.id);
  end if;
  return r;
end $$;

-- same person = same full name, or same first name at the same company (email domain); no usable name = the email; nothing at all = the login
-- (second migration "appt_people_merge_full_names": key + email cleanup)
create or replace function public.appt_person_key(p_name text, p_email text, p_login text) returns text
language sql immutable set search_path = public as $$
  select case when trim(coalesce(p_name, '')) ~ '\S\s+\S' then regexp_replace(lower(trim(p_name)), '\s+', ' ', 'g')
              when coalesce(p_name, '') <> '' then lower(trim(p_name)) || '|' || split_part(lower(coalesce(p_email, '')), '@', 2)
              when coalesce(p_email, '') <> '' then lower(p_email) else 'login:' || coalesce(p_login, '') end
$$;
-- "Name <a@b.com>" -> a@b.com
create or replace function public.appt_email_only(p text) returns text
language sql immutable set search_path = public as $$ select coalesce(substring(lower(p) from '[^<>\s,;]+@[^<>\s,;]+'), '') $$;

create or replace function public.appt_admin_people(p_token text, p_days int default 30) returns json
language plpgsql stable security definer set search_path = public as $$
declare m appt_admins; v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  if m.shared then return appt_err('not_allowed', 'This list is for the LWH team.'); end if;
  return json_build_object('ok', true, 'people', coalesce((
    with b0 as (
      select a.*, coalesce(nullif(a.booked_by, ''), 'carrier') login, (coalesce(nullif(a.booked_by, ''), 'carrier') = 'carrier' or coalesce(u.shared, false)) typed, u.email login_email
        from appt_appointments a left join appt_admins u on u.name = a.booked_by
       where a.created_at >= v_from and appt_site_ok(m, a.site_id)),
    b as (
      select b0.*, case when typed then case when contact_name like '%@%' or contact_name in ('', '—') then '' else trim(contact_name) end else login end pname,
             case when typed then coalesce(nullif(appt_email_only(email), ''), case when contact_name like '%@%' then lower(contact_name) end, '') else coalesce(login_email, '') end pemail,
             case when typed then coalesce(phone, '') else '' end pphone from b0),
    k as (select b.*, appt_person_key(pname, pemail, login) key from b),
    r0 as (   -- bookings and carrier reschedules; a shared login's edits can't be tied to one person
      select f.*, (f.source = 'carrier' or coalesce(u.shared, false)) typed, u.email login_email from appt_refusals f left join appt_admins u on f.source = 'team' and u.name = f.who
       where f.at >= v_from and appt_site_ok(m, f.site_id) and not (f.source = 'team' and coalesce(u.shared, false) and f.action not in ('book', 'book several'))),
    r as (select appt_person_key(case when typed then case when contact like '%@%' or contact in ('', '—') then '' else trim(contact) end else who end,
                 case when typed then coalesce(nullif(appt_email_only(email), ''), case when contact like '%@%' then lower(contact) end, '') else coalesce(login_email, '') end, who) key,
                 at, message, ref_no, case when typed then coalesce(contact, '') else who end nm, case when typed then appt_email_only(email) else coalesce(login_email, '') end em, case when typed then coalesce(phone, '') else '' end ph from r0),
    keys as (select key from k union select key from r)
    select json_agg(x order by x.booked desc, x.last_at desc nulls last) from (
      select q.key,
        coalesce((select pname from k where k.key = q.key and pname <> '' order by created_at desc limit 1), (select nm from r where r.key = q.key and nm <> '' order by at desc limit 1), '') name,
        (select coalesce(json_agg(e order by n desc), '[]') from (select pemail e, count(*) n from (select pemail, created_at from k where k.key = q.key union all select em, at from r where r.key = q.key) z where pemail <> '' group by 1) w) emails,
        (select coalesce(json_agg(p order by l desc), '[]') from (select (array_agg(pphone order by created_at desc))[1] p, max(created_at) l from (select pphone, created_at from k where k.key = q.key union all select ph, at from r where r.key = q.key) z
            where pphone <> '' group by regexp_replace(pphone, '\D', '', 'g')) w) phones,
        (select count(*) from k where k.key = q.key) booked,
        (select count(*) from k where k.key = q.key and login = 'carrier') via_carrier,
        (select coalesce(json_agg(distinct login), '[]') from k where k.key = q.key and login <> 'carrier') logins,
        (select count(*) from k where k.key = q.key and direction = 'IN') n_in, (select count(*) from k where k.key = q.key and direction = 'OUT') n_out,
        (select count(*) from k where k.key = q.key and status = 'BOOKED' and start_at > now()) upcoming,
        (select count(*) from k where k.key = q.key and status = 'CANCELLED') cancelled,
        (select count(*) from k where k.key = q.key and reschedule_count > 0) moved,
        (select max(created_at) from k where k.key = q.key) last_at,
        (select count(*) from r where r.key = q.key) refused,
        (select json_build_object('at', at, 'ref_no', ref_no, 'message', message) from r where r.key = q.key order by at desc limit 1) last_refusal,
        (select json_agg(json_build_object('conf_no', conf_no, 'ref_no', ref_no, 'direction', direction, 'status', status, 'made', created_at,
            'date', to_char(appt_local(start_at), 'YYYY-MM-DD'), 'time', to_char(appt_local(start_at), 'HH24:MI')) order by created_at desc)
           from (select * from k where k.key = q.key order by created_at desc limit 10) w) recent
      from keys q) x), '[]'));
end $$;

-- the refused list now carries how to reach them (not for shared logins)
create or replace function public.appt_admin_refusals(p_token text, p_days int default 7) returns json
language plpgsql stable security definer set search_path = public as $$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  return json_build_object('ok', true, 'items', coalesce((select json_agg(x order by x.at desc) from (
    select f.id, f.at, f.source, f.action, f.who, f.site_id, f.direction, f.ref_no, f.carrier_name, f.code, f.message, f.override,
           case when not m.shared then nullif(f.contact, '') end contact, case when not m.shared then nullif(f.email, '') end email, case when not m.shared then nullif(f.phone, '') end phone,
           to_char(appt_local(f.start_at), 'YYYY-MM-DD') want_date, to_char(appt_local(f.start_at), 'HH24:MI') want_time
      from appt_refusals f where f.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90)) and appt_site_ok(m, f.site_id)
     order by f.at desc limit 200) x), '[]'));
end $$;

-- the board tells the app whether this is a shared login (hides the Who's Booking tab)
do $$ declare d text; old text := '''sites'', m.sites),';
begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'appt_admin_board' and pronamespace = 'public'::regnamespace));
  if (length(d) - length(replace(d, old, ''))) / length(old) <> 1 then raise exception 'pattern not found once'; end if;
  execute replace(d, old, '''sites'', m.sites, ''shared'', m.shared),');
end $$;

revoke all on function public.appt_person_key(text, text, text), public.appt_email_only(text) from public, anon, authenticated;
revoke all on function public.appt_admin_people(text, int) from public;
grant execute on function public.appt_admin_people(text, int) to anon, authenticated, service_role;
notify pgrst, 'reload schema';
