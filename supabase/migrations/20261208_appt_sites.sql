-- v2.2.0 — Locations (sites) groundwork.
-- Each row of appt_settings is now one location. Hwy 45 is id 1 and stays the default everywhere:
-- every existing call (no site given) behaves exactly as before. A second location is added later
-- from Settings and stays hidden from carriers until it is switched on.
--
-- Functions are changed with exact text patches (each must match exactly once, or the whole
-- migration rolls back), so the live logic is not retyped.

-- ---------- 1. tables ----------
alter table appt_settings drop constraint if exists appt_settings_id_check;
alter table appt_settings add column if not exists code text,
  add column if not exists short_name text,
  add column if not exists active boolean not null default true,
  add column if not exists sort integer not null default 1;
update appt_settings set code = coalesce(code, 'hwy45'), short_name = coalesce(short_name, 'Hwy 45') where id = 1;
create unique index if not exists appt_settings_code_key on appt_settings (lower(code));

alter table appt_hours add column if not exists site_id integer not null default 1 references appt_settings(id) on delete cascade;
alter table appt_hours drop constraint appt_hours_pkey;
alter table appt_hours add primary key (site_id, dow);

alter table appt_appointments add column if not exists site_id integer not null default 1 references appt_settings(id);
create index if not exists appt_appointments_site_start on appt_appointments (site_id, start_at);
alter table appt_blocks add column if not exists site_id integer not null default 1 references appt_settings(id) on delete cascade;
alter table appt_admins add column if not exists sites integer[];   -- null = every location

-- ---------- 2. helpers ----------
create or replace function public.appt_site_ok(m appt_admins, p_site integer) returns boolean
language sql immutable set search_path to 'public' as $$
  select m.sites is null or cardinality(m.sites) = 0 or p_site = any(m.sites)
$$;
create or replace function public.appt_int_arr(j jsonb) returns integer[]
language sql immutable set search_path to 'public' as $$
  select case when jsonb_typeof(j) = 'array' and jsonb_array_length(j) > 0
    then (select array_agg(distinct (x)::int order by (x)::int) from jsonb_array_elements_text(j) x) end
$$;
create or replace function public.appt_sites_json(p_all boolean default false, p_only integer[] default null) returns json
language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object('id', id, 'code', code, 'name', site_name, 'short', coalesce(short_name, site_name),
      'address', site_address, 'map_q', appt_map_q(s), 'active', active) order by sort, id), '[]')
  from appt_settings s where (p_all or active) and (p_only is null or cardinality(p_only) = 0 or id = any(p_only))
$$;
-- " · Hwy 45" on team push messages, only once there is more than one live location
create or replace function public.appt_site_tag(p_site integer) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when (select count(*) from appt_settings where active) > 1
    then coalesce(' · ' || (select coalesce(short_name, site_name) from appt_settings where id = p_site), '') else '' end
$$;

-- ---------- 3. patch tool (temporary) ----------
create or replace function pg_temp.patch(p_sig text, p_drop boolean, p_edits text[]) returns void language plpgsql as $$
declare src text; i int; n int; a text; b text;
begin
  src := pg_get_functiondef(p_sig::regprocedure);
  i := 1;
  while i < array_length(p_edits, 1) loop
    a := p_edits[i]; b := p_edits[i + 1];
    n := (length(src) - length(replace(src, a, ''))) / length(a);
    if n <> 1 then raise exception 'patch %: edit % matched % times: %', p_sig, (i + 1) / 2, n, left(a, 90); end if;
    src := replace(src, a, b);
    i := i + 2;
  end loop;
  if p_drop then execute 'drop function ' || p_sig; end if;
  execute src;
end $$;

-- ---------- 4. slot rules ----------
select pg_temp.patch('appt_day_slots(date)', true, array[
  'appt_day_slots(p_date date)', 'appt_day_slots(p_date date, p_site integer DEFAULT 1)',
  'select * into s from appt_settings where id = 1;', 'select * into s from appt_settings where id = p_site;',
  'select * into h from appt_hours where dow =', 'select * into h from appt_hours where site_id = p_site and dow =']);

select pg_temp.patch('appt_booking_deadline(date)', true, array[
  'appt_booking_deadline(p_date date)', 'appt_booking_deadline(p_date date, p_site integer DEFAULT 1)',
  'select * into s from appt_settings where id = 1;', 'select * into s from appt_settings where id = p_site;',
  '(select is_open from appt_hours where dow =', '(select is_open from appt_hours where site_id = p_site and dow =']);

select pg_temp.patch('appt_slot_problem(text,timestamptz,bigint,boolean)', true, array[
  'p_admin boolean DEFAULT false)', 'p_admin boolean DEFAULT false, p_site integer DEFAULT 1)',
  'select * into s from appt_settings where id = 1;', $q$select * into s from appt_settings where id = p_site;
  if s.id is null or (not s.active and not p_admin) then return 'closed'; end if;$q$,
  'select * into h from appt_hours where dow =', 'select * into h from appt_hours where site_id = p_site and dow =',
  'from appt_day_slots(d) x where x = t', 'from appt_day_slots(d, p_site) x where x = t',
  'now() >= appt_booking_deadline(d)', 'now() >= appt_booking_deadline(d, p_site)',
  'from appt_blocks b where b.block_date = d and', 'from appt_blocks b where b.site_id = p_site and b.block_date = d and',
  $q$from appt_appointments a where a.direction = p_dir and a.status not in ('CANCELLED')$q$,
    $q$from appt_appointments a where a.site_id = p_site and a.direction = p_dir and a.status not in ('CANCELLED')$q$,
  $q$from appt_appointments a where a.status not in ('CANCELLED')$q$,
    $q$from appt_appointments a where a.site_id = p_site and a.status not in ('CANCELLED')$q$,
  'and a.start_at < p_start + iv', 'and a.site_id = p_site and a.start_at < p_start + iv']);

select pg_temp.patch('appt_availability(text,date,integer,text,text)', true, array[
  'p_admin_token text DEFAULT NULL::text)', 'p_admin_token text DEFAULT NULL::text, p_site integer DEFAULT 1)',
  'v_isopen boolean;', 'v_isopen boolean; v_xs int;',
  'select * into s from appt_settings where id = 1;', 'p_site := coalesce(p_site, 1);',
  'select id into v_ex from appt_appointments where conf_no = upper(p_exclude_conf); end if;',
    $q$select id, site_id into v_ex, v_xs from appt_appointments where conf_no = upper(p_exclude_conf); p_site := coalesce(v_xs, p_site); end if;
  select * into s from appt_settings where id = p_site;$q$,
  'into v_isopen from appt_hours where dow =', 'into v_isopen from appt_hours where site_id = p_site and dow =',
  'from appt_day_slots(d) loop', 'from appt_day_slots(d, p_site) loop',
  'appt_slot_problem(p_dir, st, v_ex, v_admin)', 'appt_slot_problem(p_dir, st, v_ex, v_admin, p_site)',
  'from appt_appointments a where a.direction = p_dir and', 'from appt_appointments a where a.site_id = p_site and a.direction = p_dir and']);

-- ---------- 5. config + settings ----------
select pg_temp.patch('appt_public_config()', true, array[
  'appt_public_config()', 'appt_public_config(p_site integer DEFAULT 1)',
  $q$select json_build_object('ok', true,$q$, $q$select json_build_object('ok', true, 'site_id', s.id, 'site_short', coalesce(s.short_name, s.site_name), 'sites', appt_sites_json(false),$q$,
  'order by dow) from appt_hours),', 'order by dow) from appt_hours where site_id = s.id),',
  'from appt_settings s where s.id = 1', 'from appt_settings s where s.id = coalesce((select x.id from appt_settings x where x.id = p_site), 1)']);

select pg_temp.patch('appt_admin_settings_json()', true, array[
  'appt_admin_settings_json()', 'appt_admin_settings_json(p_site integer DEFAULT 1)',
  $q$select json_build_object('interval_min'$q$, $q$select json_build_object('site_id', s.id, 'code', s.code, 'site_short', s.short_name, 'active', s.active, 'sort', s.sort, 'interval_min'$q$,
  'order by dow) from appt_hours))', 'order by dow) from appt_hours where site_id = s.id))',
  'from appt_settings s where s.id = 1', 'from appt_settings s where s.id = p_site']);

select pg_temp.patch('appt_admin_save_settings(text,jsonb)', true, array[
  'appt_admin_save_settings(p_token text, p jsonb)', 'appt_admin_save_settings(p_token text, p jsonb, p_site integer DEFAULT 1)',
  $q$'View-only users cannot change settings.'); end if;$q$, $q$'View-only users cannot change settings.'); end if;
  if not appt_site_ok(m, p_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;$q$,
  'updated_at = now(), updated_by = m.name', $q$short_name = case when p ? 'site_short' then nullif(appt_clean(p->>'site_short',40),'') else short_name end,
    active = case when p_site <> 1 and p ? 'active' then (p->>'active')::boolean else active end,
    sort = coalesce(nullif(p->>'sort','')::int, sort),
    updated_at = now(), updated_by = m.name$q$,
  'where id = 1;', 'where id = p_site;',
  $q$where dow = (h->>'dow')::int;$q$, $q$where site_id = p_site and dow = (h->>'dow')::int;$q$,
  $q$'settings', appt_admin_settings_json())$q$, $q$'settings', appt_admin_settings_json(p_site))$q$]);

-- ---------- 6. dock board, search, blocks ----------
select pg_temp.patch('appt_admin_board(text,date,date)', true, array[
  'appt_admin_board(p_token text, p_from date, p_to date)', 'appt_admin_board(p_token text, p_from date, p_to date, p_site integer DEFAULT 1)',
  '  if p_to < p_from or', $q$  if not appt_site_ok(m, p_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  if p_to < p_from or$q$,
  $q$json_build_object('name', m.name, 'role', m.role),$q$, $q$json_build_object('name', m.name, 'role', m.role, 'sites', m.sites),
    'site_id', p_site, 'sites', appt_sites_json(true, m.sites),$q$,
  $q$'settings', appt_admin_settings_json(),$q$, $q$'settings', appt_admin_settings_json(p_site),$q$,
  'from appt_appointments a where appt_local(a.start_at)::date between p_from and p_to)', 'from appt_appointments a where a.site_id = p_site and appt_local(a.start_at)::date between p_from and p_to)',
  'from appt_blocks b where b.block_date between', 'from appt_blocks b where b.site_id = p_site and b.block_date between']);

select pg_temp.patch('appt_admin_search(text,text)', false, array[
  'from (select * from appt_appointments where lower(conf_no) like q', 'from (select * from appt_appointments where appt_site_ok(m, site_id) and (lower(conf_no) like q',
  'order by start_at desc limit 50) a)', ') order by start_at desc limit 50) a)']);

select pg_temp.patch('appt_admin_block_add(text,jsonb)', false, array[
  'v_hit int;', $q$v_hit int; v_site int := coalesce(nullif(p->>'site_id','')::int, 1);$q$,
  $q$d1 := (p->>'date')::date;$q$, $q$if not appt_site_ok(m, v_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  d1 := (p->>'date')::date;$q$,
  'insert into appt_blocks(block_date,', 'insert into appt_blocks(site_id, block_date,',
  'values (d, nullif', 'values (v_site, d, nullif',
  $q$where b.created_at > now() - interval '5 seconds'$q$, $q$where b.site_id = v_site and a.site_id = v_site and b.created_at > now() - interval '5 seconds'$q$]);

select pg_temp.patch('appt_admin_block_del(text,bigint)', false, array[
  'delete from appt_blocks where id = p_id;', 'delete from appt_blocks where id = p_id and appt_site_ok(m, site_id);']);

-- ---------- 7. booking + changes ----------
select pg_temp.patch('appt_book(jsonb)', false, array[
  'prob text; a appt_appointments;', $q$prob text; a appt_appointments; v_site int := coalesce(nullif(p->>'site_id','')::int, 1);$q$,
  'select * into s from appt_settings where id = 1;', $q$select * into s from appt_settings where id = v_site;
  if s.id is null or not s.active then return appt_err('closed','That location is not taking appointments online.'); end if;$q$,
  'where lower(ref_no) = lower(v_ref) and direction = v_dir', 'where lower(ref_no) = lower(v_ref) and direction = v_dir and site_id = v_site',
  'appt_slot_problem(v_dir, v_start, null, false)', 'appt_slot_problem(v_dir, v_start, null, false, v_site)',
  'insert into appt_appointments(conf_no,', 'insert into appt_appointments(site_id, conf_no,',
  'values (appt_new_conf(),', 'values (v_site, appt_new_conf(),',
  $q$' · PO/BOL ' || a.ref_no, 'appt-' || a.id$q$, $q$' · PO/BOL ' || a.ref_no || appt_site_tag(a.site_id), 'appt-' || a.id$q$]);

select pg_temp.patch('appt_admin_book(text,jsonb,boolean)', false, array[
  'prob text; a appt_appointments;', $q$prob text; a appt_appointments; v_site int := coalesce(nullif(p->>'site_id','')::int, 1);$q$,
  'select * into s from appt_settings where id = 1;', $q$select * into s from appt_settings where id = v_site;
  if s.id is null or not appt_site_ok(m, v_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;$q$,
  'appt_slot_problem(v_dir, v_start, null, true)', 'appt_slot_problem(v_dir, v_start, null, true, v_site)',
  'insert into appt_appointments(conf_no,', 'insert into appt_appointments(site_id, conf_no,',
  'values (appt_new_conf(),', 'values (v_site, appt_new_conf(),']);

select pg_temp.patch('appt_reschedule(text,text,timestamptz)', false, array[
  'appt_slot_problem(a.direction, p_start, a.id, false)', 'appt_slot_problem(a.direction, p_start, a.id, false, a.site_id)',
  'select * into s from appt_settings where id = 1;', 'select * into s from appt_settings where id = a.site_id;']);

select pg_temp.patch('appt_admin_update(text,bigint,jsonb,boolean)', false, array[
  'select * into s from appt_settings where id = 1;', $q$select * into s from appt_settings where id = a.site_id;
  if not appt_site_ok(m, a.site_id) then return appt_err('not_allowed','You do not have access to this location.'); end if;$q$,
  'appt_slot_problem(a.direction, v_start, a.id, true)', 'appt_slot_problem(a.direction, v_start, a.id, true, a.site_id)']);

select pg_temp.patch('appt_can_change(appt_appointments)', false, array[
  'from appt_settings where id = 1', 'from appt_settings where id = a.site_id']);

-- ---------- 8. emails ----------
select pg_temp.patch('appt_row_json(appt_appointments)', false, array[
  $q$'created_at', a.created_at)$q$, $q$'created_at', a.created_at, 'site_id', a.site_id)$q$]);

select pg_temp.patch('appt_mail_payload(appt_appointments,jsonb)', false, array[
  $q$'site_name', s.site_name,$q$, $q$'site_id', s.id, 'site_short', coalesce(s.short_name, s.site_name), 'site_name', s.site_name,$q$,
  'from appt_settings s where s.id = 1', 'from appt_settings s where s.id = a.site_id']);

select pg_temp.patch('appt_queue(text,appt_appointments,jsonb,text)', false, array[
  'select * into s from appt_settings where id = 1;', 'select * into s from appt_settings where id = p_appt.site_id;']);

select pg_temp.patch('appt_wms_payload(date)', true, array[
  'appt_wms_payload(p_date date)', 'appt_wms_payload(p_date date, p_site integer DEFAULT 1)',
  $q$'app_url', s.app_url,$q$, $q$'app_url', s.app_url, 'site_id', s.id, 'site_name', s.site_name, 'site_short', coalesce(s.short_name, s.site_name),$q$,
  'from appt_appointments a where appt_local(a.start_at)::date = p_date', 'from appt_appointments a where a.site_id = s.id and appt_local(a.start_at)::date = p_date',
  'from appt_settings s where s.id = 1', 'from appt_settings s where s.id = p_site']);

select pg_temp.patch('appt_admin_send_wms(text,date,text)', true, array[
  'p_to text DEFAULT NULL::text)', 'p_to text DEFAULT NULL::text, p_site integer DEFAULT 1)',
  '  v_to := regexp_replace(', $q$  if not appt_site_ok(m, p_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  v_to := regexp_replace($q$,
  '(select wms_emails from appt_settings where id = 1)', '(select wms_emails from appt_settings where id = p_site)',
  'appt_wms_payload(p_date)', 'appt_wms_payload(p_date, p_site)']);

-- ---------- 9. users: which locations each person sees (empty = all) ----------
select pg_temp.patch('appt_admin_users(text,text,jsonb)', false, array[
  'insert into appt_admins(name, email, pin_hash, role) values (', 'insert into appt_admins(name, email, pin_hash, role, sites) values (',
  $q$coalesce(nullif(p->>'role',''),'admin'))$q$, $q$coalesce(nullif(p->>'role',''),'admin'), case when m.sites is null then appt_int_arr(p->'sites') else m.sites end)$q$,
  'email = excluded.email, active = true;', $q$email = excluded.email, active = true, sites = excluded.sites;
  elsif p_action = 'sites' then
    if m.sites is not null then return appt_err('not_allowed','Only an all-locations admin can change locations.'); end if;
    update appt_admins set sites = appt_int_arr(p->'sites') where id = (p->>'id')::int;$q$,
  $q$'role', role, 'last_login', last_login)$q$, $q$'role', role, 'sites', sites, 'last_login', last_login)$q$]);

-- ---------- 10. add a location (starts switched OFF; copies Hwy 45's rules and hours) ----------
create or replace function public.appt_admin_site_add(p_token text, p jsonb) returns json
language plpgsql security definer set search_path to 'public' as $$
declare m appt_admins; v_id int; v_code text := lower(regexp_replace(appt_clean(p->>'code',20), '[^a-z0-9]+', '', 'gi'));
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if m.role <> 'admin' or m.sites is not null then return appt_err('not_allowed','Only an all-locations admin can add a location.'); end if;
  if appt_clean(p->>'site_name',80) = '' or v_code = '' then return appt_err('missing','Name and a short code are required.'); end if;
  if exists (select 1 from appt_settings where lower(code) = v_code) then return appt_err('duplicate','That code is already used.'); end if;
  select coalesce(max(id), 0) + 1 into v_id from appt_settings;
  insert into appt_settings(id, code, short_name, active, sort, site_name, site_address, instructions, app_url,
      interval_min, cap_in, cap_out, lead_hours, change_cutoff_hours, max_days_ahead, doors_in, doors_out,
      daily_max_in, daily_max_out, daily_max_total, breaks, wms_hour, next_day_cutoff, team_links, photo_archive_days,
      team_emails, customer_emails, wms_emails, updated_at, updated_by)
  select v_id, v_code, nullif(appt_clean(p->>'site_short',40),''), false, v_id, appt_clean(p->>'site_name',80), appt_clean(p->>'site_address',160), s.instructions, s.app_url,
      s.interval_min, s.cap_in, s.cap_out, s.lead_hours, s.change_cutoff_hours, s.max_days_ahead, '', '',
      s.daily_max_in, s.daily_max_out, s.daily_max_total, s.breaks, s.wms_hour, s.next_day_cutoff, s.team_links, s.photo_archive_days,
      '', s.customer_emails, '', now(), m.name
  from appt_settings s where s.id = 1;
  insert into appt_hours(site_id, dow, is_open, open_time, close_time) select v_id, dow, is_open, open_time, close_time from appt_hours where site_id = 1;
  return json_build_object('ok', true, 'site_id', v_id, 'sites', appt_sites_json(true));
end $$;

-- ---------- 11. 10-minute tick: daily emails per location ----------
-- Hwy 45 keeps its existing dedupe keys (cut:/wms:/daily:<date>); other locations add :s<id>.
create or replace function public.appt_tick() returns void
language plpgsql security definer set search_path to 'public' as $function$
declare a appt_appointments; lt timestamp := appt_local(now()); v_day date := appt_local(now())::date; v_items jsonb;
  s appt_settings; v_sfx text; v_next date; v_items2 jsonb; k int;
begin
  -- 24-hour email reminder
  for a in select * from appt_appointments where status = 'BOOKED' and start_at between now() + interval '20 hours' and now() + interval '26 hours' loop
    perform appt_queue('reminder', a, '{}', 'rem24:' || a.id);
  end loop;
  -- 2-hour push reminder to carrier
  for a in select * from appt_appointments where status = 'BOOKED' and email <> '' and start_at between now() + interval '100 minutes' and now() + interval '130 minutes' loop
    if push_once('appt-rem2:' || a.id) then
      perform appt_push('c:' || lower(a.email), 'Appointment in 2 hours', to_char(appt_local(a.start_at),'FMHH12:MI AM') || ' · ' || a.conf_no || ' · PO/BOL ' || a.ref_no, 'c-' || a.conf_no, '?c=' || a.conf_no);
    end if;
  end loop;
  -- late: 30+ minutes past and not checked in
  for a in select * from appt_appointments where status = 'BOOKED' and start_at between now() - interval '3 hours' and now() - interval '30 minutes' loop
    if push_once('appt-late:' || a.id) then
      perform appt_push('team', 'Late: ' || a.carrier_name, case when a.direction='IN' then 'Inbound ' else 'Outbound ' end || to_char(appt_local(a.start_at),'FMHH12:MI AM') || ' · ' || a.ref_no || ' not checked in' || appt_site_tag(a.site_id), 'appt-' || a.id, '?view=board');
    end if;
  end loop;

  for s in select * from appt_settings where active order by id loop
    v_sfx := case when s.id = 1 then '' else ':s' || s.id end;
    -- next-day cutoff: tomorrow's schedule to the team
    if s.next_day_cutoff is not null and lt::time >= s.next_day_cutoff and lt::time < s.next_day_cutoff + interval '30 minutes'
       and coalesce((select is_open from appt_hours where site_id = s.id and dow = extract(dow from v_day)::int), false) then
      v_next := v_day + 1; k := 1;
      while k < 8 and not coalesce((select is_open from appt_hours where site_id = s.id and dow = extract(dow from v_next)::int), false) loop v_next := v_next + 1; k := k + 1; end loop;
      select coalesce(jsonb_agg((appt_row_json(x))::jsonb || jsonb_build_object('actual_carrier', x.actual_carrier) || jsonb_build_object('ship', appt_ship_json(appt_norm_ref(x.ref_no))) order by x.start_at), '[]') into v_items2
        from appt_appointments x where x.site_id = s.id and appt_local(x.start_at)::date = v_next and x.status <> 'CANCELLED';
      if coalesce(s.team_emails,'') <> '' then
        insert into appt_outbox(kind, to_list, payload, dedupe_key)
        values ('daily', trim(both ',' from concat_ws(',', nullif(s.team_emails,''), nullif(s.customer_emails,''))),
          jsonb_build_object('label', case when v_next = v_day + 1 then 'Tomorrow' else to_char(v_next, 'FMDay') end, 'pretty_date', to_char(v_next, 'FMDay, FMMonth FMDD, YYYY'), 'items', v_items2, 'site_name', s.site_name, 'app_url', s.app_url),
          'cut:' || v_next || v_sfx)
        on conflict (dedupe_key) do nothing;
      end if;
    end if;
    -- WMS load list (open days, at wms_hour)
    if s.wms_emails <> '' and lt::time >= make_time(s.wms_hour, 0, 0) and lt::time < make_time(s.wms_hour, 30, 0)
       and coalesce((select is_open from appt_hours where site_id = s.id and dow = extract(dow from v_day)::int), false)
       and not exists (select 1 from appt_blocks b where b.site_id = s.id and b.block_date = v_day and b.direction = 'ALL' and b.start_time is null) then
      insert into appt_outbox(kind, to_list, payload, dedupe_key)
      values ('wms', s.wms_emails, appt_wms_payload(v_day, s.id), 'wms:' || v_day || v_sfx)
      on conflict (dedupe_key) do nothing;
    end if;
    -- 6 AM daily schedule (team)
    if lt::time >= '06:00' and lt::time < '06:30' and coalesce(s.team_emails,'') <> '' then
      select coalesce(jsonb_agg((appt_row_json(x))::jsonb || jsonb_build_object('actual_carrier', x.actual_carrier) order by x.start_at), '[]') into v_items
        from appt_appointments x where x.site_id = s.id and appt_local(x.start_at)::date = v_day and x.status <> 'CANCELLED';
      if jsonb_array_length(v_items) > 0 then
        insert into appt_outbox(kind, to_list, payload, dedupe_key)
        values ('daily', trim(both ',' from concat_ws(',', nullif(s.team_emails,''), nullif(s.customer_emails,''))),
          jsonb_build_object('pretty_date', to_char(v_day, 'FMDay, FMMonth FMDD, YYYY'), 'items', v_items, 'site_name', s.site_name, 'app_url', s.app_url),
          'daily:' || v_day || v_sfx)
        on conflict (dedupe_key) do nothing;
      end if;
    end if;
  end loop;
end $function$;

-- ---------- 12. permissions (same as before: helpers stay private) ----------
revoke all on function public.appt_day_slots(date, integer), public.appt_booking_deadline(date, integer),
  public.appt_slot_problem(text, timestamptz, bigint, boolean, integer), public.appt_admin_settings_json(integer),
  public.appt_wms_payload(date, integer), public.appt_site_ok(appt_admins, integer), public.appt_int_arr(jsonb),
  public.appt_sites_json(boolean, integer[]), public.appt_site_tag(integer), public.appt_tick()
  from public, anon, authenticated;
grant execute on function public.appt_availability(text, date, integer, text, text, integer), public.appt_public_config(integer),
  public.appt_admin_save_settings(text, jsonb, integer), public.appt_admin_board(text, date, date, integer),
  public.appt_admin_send_wms(text, date, text, integer), public.appt_admin_site_add(text, jsonb)
  to anon, authenticated;
notify pgrst, 'reload schema';
