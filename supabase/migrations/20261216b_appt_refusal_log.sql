-- v2.9.0 (applied 2026-12-16, migration "appt_refusal_log") Refused bookings are recorded: who tried, order/PO, time wanted, and the exact message they saw.
-- The booking logic is untouched: each entry point is renamed *_core and a thin wrapper with the old name calls it, then logs any refusal.
--   appt_book -> appt_book_core (already existed)      appt_book_batch -> appt_book_batch_core
--   appt_admin_book -> appt_admin_book_core            appt_admin_book_batch -> appt_admin_book_batch_core
--   appt_reschedule -> appt_reschedule_core            appt_admin_update -> appt_admin_update_core
-- TO CHANGE BOOKING RULES, EDIT THE *_core FUNCTION. Logging can never block a booking. Kept 90 days.
create table if not exists public.appt_refusals (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,            -- carrier | team
  action text not null,            -- book | book several | reschedule | change
  who text, site_id int, direction text, ref_no text, carrier_name text, start_at timestamptz,
  code text, message text, override boolean not null default false, appt_id bigint
);
create index if not exists appt_refusals_at on public.appt_refusals(at desc);
alter table public.appt_refusals enable row level security;
revoke all on public.appt_refusals from public, anon, authenticated;

create or replace function public.appt_log_refusal(p_source text, p_action text, p_who text, p jsonb, r json, p_force boolean default false, p_appt bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_start timestamptz; v_site int;
begin
  if coalesce((r->>'ok')::boolean, true) then return; end if;
  begin v_start := nullif(p->>'start','')::timestamptz; exception when others then v_start := null; end;
  begin v_site := nullif(p->>'site_id','')::int; exception when others then v_site := null; end;
  insert into appt_refusals(source, action, who, site_id, direction, ref_no, carrier_name, start_at, code, message, override, appt_id)
  values (p_source, p_action, left(p_who, 80), coalesce(v_site, 1), left(upper(p->>'direction'), 5), left(p->>'ref_no', 60), left(p->>'carrier_name', 80),
          v_start, left(r->>'error', 40), left(r->>'message', 400), coalesce(p_force, false), p_appt);
  delete from appt_refusals where at < now() - interval '90 days';
exception when others then null;   -- never let the log get in the way of a booking
end $$;

-- one line per load that didn't book, or one line if the whole batch was refused
create or replace function public.appt_log_batch(p_source text, p_who text, p jsonb, r json, p_force boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not coalesce((r->>'ok')::boolean, true) then
    perform appt_log_refusal(p_source, 'book several', p_who, p, r, p_force);
  else
    for x in select * from jsonb_array_elements(coalesce((r->'results')::jsonb, '[]')) loop
      perform appt_log_refusal(p_source, 'book several', p_who, (p - 'rows') || jsonb_build_object('ref_no', x->>'ref_no', 'start', x->>'start'), x::json, p_force);
    end loop;
  end if;
exception when others then null;
end $$;

alter function public.appt_book_batch(jsonb) rename to appt_book_batch_core;
alter function public.appt_admin_book(text, jsonb, boolean) rename to appt_admin_book_core;
alter function public.appt_admin_book_batch(text, jsonb, boolean) rename to appt_admin_book_batch_core;
alter function public.appt_reschedule(text, text, timestamptz) rename to appt_reschedule_core;
alter function public.appt_admin_update(text, bigint, jsonb, boolean) rename to appt_admin_update_core;

create or replace function public.appt_book(p jsonb) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json;
begin
  r := appt_book_core(p, false);
  perform appt_log_refusal('carrier', 'book', p->>'contact_name', p, r);
  return r;
end $$;

create function public.appt_book_batch(p jsonb) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json;
begin
  r := appt_book_batch_core(p);
  perform appt_log_batch('carrier', p->>'contact_name', p, r);
  return r;
end $$;

create function public.appt_admin_book(p_token text, p jsonb, p_force boolean default false) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json;
begin
  r := appt_admin_book_core(p_token, p, p_force);
  if not coalesce((p->>'batch')::boolean, false) then   -- Book Several logs its own rows
    perform appt_log_refusal('team', 'book', (appt_admin_of(p_token)).name, p, r, p_force);
  end if;
  return r;
end $$;

create function public.appt_admin_book_batch(p_token text, p jsonb, p_force boolean default false) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json;
begin
  r := appt_admin_book_batch_core(p_token, p, p_force);
  perform appt_log_batch('team', (appt_admin_of(p_token)).name, p, r, p_force);
  return r;
end $$;

create function public.appt_reschedule(p_conf text, p_key text, p_start timestamptz) returns json language plpgsql security definer set search_path = public, extensions as $$
declare r json; a appt_appointments;
begin
  r := appt_reschedule_core(p_conf, p_key, p_start);
  if not coalesce((r->>'ok')::boolean, true) then
    a := appt_find(p_conf, p_key);
    perform appt_log_refusal('carrier', 'reschedule', a.contact_name, jsonb_build_object('start', p_start, 'site_id', a.site_id, 'direction', a.direction,
      'ref_no', coalesce(a.ref_no, p_conf), 'carrier_name', a.carrier_name), r, false, a.id);
  end if;
  return r;
end $$;

create function public.appt_admin_update(p_token text, p_id bigint, p jsonb, p_force boolean default false) returns json language plpgsql security definer set search_path = public as $$
declare r json; a appt_appointments;
begin
  r := appt_admin_update_core(p_token, p_id, p, p_force);
  if not coalesce((r->>'ok')::boolean, true) then
    select * into a from appt_appointments where id = p_id;
    perform appt_log_refusal('team', case when p ? 'start' then 'reschedule' else 'change' end, (appt_admin_of(p_token)).name,
      jsonb_build_object('start', coalesce(p->>'start', p->>'actual_start', a.start_at::text), 'site_id', a.site_id, 'direction', a.direction,
        'ref_no', coalesce(p->>'ref_no', a.ref_no), 'carrier_name', a.carrier_name), r, p_force, a.id);
  end if;
  return r;
end $$;

-- team: the recent list (Search page), for the locations the user can see
create or replace function public.appt_admin_refusals(p_token text, p_days int default 7) returns json
language plpgsql stable security definer set search_path = public as $$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  return json_build_object('ok', true, 'items', coalesce((select json_agg(x order by x.at desc) from (
    select f.id, f.at, f.source, f.action, f.who, f.site_id, f.direction, f.ref_no, f.carrier_name, f.code, f.message, f.override,
           to_char(appt_local(f.start_at), 'YYYY-MM-DD') want_date, to_char(appt_local(f.start_at), 'HH24:MI') want_time
      from appt_refusals f where f.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90)) and appt_site_ok(m, f.site_id)
     order by f.at desc limit 200) x), '[]'));
end $$;

revoke all on function public.appt_log_refusal(text, text, text, jsonb, json, boolean, bigint), public.appt_log_batch(text, text, jsonb, json, boolean),
  public.appt_book_batch_core(jsonb), public.appt_admin_book_core(text, jsonb, boolean), public.appt_admin_book_batch_core(text, jsonb, boolean),
  public.appt_reschedule_core(text, text, timestamptz), public.appt_admin_update_core(text, bigint, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.appt_book(jsonb), public.appt_book_batch(jsonb), public.appt_admin_book(text, jsonb, boolean), public.appt_admin_book_batch(text, jsonb, boolean),
  public.appt_reschedule(text, text, timestamptz), public.appt_admin_update(text, bigint, jsonb, boolean), public.appt_admin_refusals(text, int) from public;
grant execute on function public.appt_book(jsonb), public.appt_book_batch(jsonb), public.appt_admin_book(text, jsonb, boolean), public.appt_admin_book_batch(text, jsonb, boolean),
  public.appt_reschedule(text, text, timestamptz), public.appt_admin_update(text, bigint, jsonb, boolean), public.appt_admin_refusals(text, int) to anon, authenticated, service_role;
notify pgrst, 'reload schema';
