-- v4.4.0 - Dock sign-in for the dock app (/dock/). A 'dock' login can see loads, check them in, set doors, take photos and mark
-- them Done. It can't book, move, cancel, edit the booking or open settings.
-- How that is enforced: appt_admin_of() (used by every other team function) does not recognise a dock login at all, so only the
-- appt_dock_* functions below and the dock-photos function accept it. Admins can use the dock app too.
alter table public.appt_admins drop constraint if exists appt_admins_role_check;
alter table public.appt_admins add constraint appt_admins_role_check check (role = any (array['admin','scheduler','viewer','dock']));

create or replace function public.appt_admin_of(p_token text)
returns public.appt_admins language sql stable security definer set search_path to 'public', 'extensions' as $$
  select m.* from appt_sessions x join appt_admins m on m.id = x.admin_id
   where x.token_hash = encode(digest(coalesce(p_token,''),'sha256'),'hex') and x.expires_at > now() and m.active and m.role <> 'dock' limit 1
$$;

create or replace function public.appt_dock_of(p_token text)
returns public.appt_admins language sql stable security definer set search_path to 'public', 'extensions' as $$
  select m.* from appt_sessions x join appt_admins m on m.id = x.admin_id
   where x.token_hash = encode(digest(coalesce(p_token,''),'sha256'),'hex') and x.expires_at > now() and m.active and m.role in ('dock','admin') limit 1
$$;

-- what the dock app sees of a load: no carrier email, contact or phone, and only the dealer's name and town
create or replace function public.appt_dock_row(a public.appt_appointments)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', a.id, 'conf_no', a.conf_no, 'site_id', a.site_id, 'direction', a.direction, 'status', a.status, 'ref_no', a.ref_no,
    'local_date', to_char(appt_local(a.start_at), 'YYYY-MM-DD'), 'local_time', to_char(appt_local(a.start_at), 'HH24:MI'),
    'carrier_name', a.carrier_name, 'actual_carrier', a.actual_carrier, 'trailer_type', a.trailer_type, 'trailer_no', a.trailer_no, 'seal_no', a.seal_no,
    'driver_name', a.driver_name, 'driver_phone', a.driver_phone, 'door', a.door, 'notes', a.notes, 'team_notes', a.team_notes,
    'arrived_at', a.arrived_at, 'done_at', a.done_at,
    'kinds', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) n from appt_photos where appt_id = a.id group by kind) k), '{}'::jsonb),
    'ship', case when a.direction = 'IN' then appt_ship_json(appt_norm_ref(a.ref_no)) end,
    'order', case when a.direction = 'OUT' then (select jsonb_build_object('dealer', o->>'dealer', 'city', o->>'city', 'state', o->>'state', 'ca', o->'ca',
        'lines', (select jsonb_agg(l - 'order_no') from jsonb_array_elements(o->'lines') l)) from (select appt_order_json(appt_order_no(a.ref_no))::jsonb o) x where o is not null) end)
$$;

-- loads booked from p_from to p_to, plus whatever date: every load on site now, and everything that arrived or finished today
create or replace function public.appt_dock_loads(p_token text, p_site integer, p_from date, p_to date)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare m appt_admins; v_today date := appt_local(now())::date; v_site int := p_site;
begin
  m := appt_dock_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if v_site is null or not appt_site_ok(m, v_site) or not exists (select 1 from appt_settings where id = v_site) then
    select id into v_site from appt_settings where appt_site_ok(m, id) order by active desc, sort, id limit 1;
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then return appt_err('bad_range','Pick a shorter date range.'); end if;
  return json_build_object('ok', true, 'name', m.name, 'role', m.role, 'today', v_today, 'site_id', v_site,
    'sites', (select json_agg(json_build_object('id', id, 'short', coalesce(short_name, site_name), 'phone', dock_phone, 'doors_in', doors_in, 'doors_out', doors_out) order by sort, id)
                from appt_settings where appt_site_ok(m, id)),
    'loads', coalesce((select json_agg(appt_dock_row(a) order by a.start_at, a.id) from appt_appointments a where a.site_id = v_site
       and (appt_local(a.start_at)::date between p_from and p_to or a.status in ('ARRIVED','AT_DOOR')
            or appt_local(a.arrived_at)::date = v_today or appt_local(a.done_at)::date = v_today)), '[]'));
end $$;

create or replace function public.appt_dock_search(p_token text, p_site integer, p_q text)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare m appt_admins; v text := lower(trim(coalesce(p_q,'')));
begin
  m := appt_dock_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if length(v) < 3 or not appt_site_ok(m, p_site) then return json_build_object('ok', true, 'loads', '[]'::json); end if;
  return json_build_object('ok', true, 'loads', coalesce((select json_agg(appt_dock_row(a) order by a.start_at desc) from (
    select * from appt_appointments where site_id = p_site and (strpos(lower(ref_no), v) > 0 or strpos(lower(conf_no), v) > 0 or strpos(lower(carrier_name), v) > 0
      or strpos(lower(coalesce(actual_carrier,'')), v) > 0 or strpos(lower(coalesce(trailer_no,'')), v) > 0 or strpos(lower(coalesce(seal_no,'')), v) > 0)
    order by abs(extract(epoch from start_at - now())) limit 30) a), '[]'));
end $$;

create or replace function public.appt_dock_update(p_token text, p_id bigint, p jsonb)
returns json language plpgsql security definer set search_path to 'public' as $$
declare m appt_admins; a appt_appointments; s appt_settings; f record; v_new text; v_cur text; chg jsonb := '{}'::jsonb;
  v_status text := upper(coalesce(p->>'status','')); v_door text := appt_clean(p->>'door',10); v_moved boolean := false;
begin
  m := appt_dock_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  select * into a from appt_appointments where id = p_id for update;
  if a.id is null then return appt_err('not_found','That load was not found. Refresh the list.'); end if;
  if not appt_site_ok(m, a.site_id) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  select * into s from appt_settings where id = a.site_id;
  if a.status = 'CANCELLED' then return appt_err('cancelled','This load was cancelled, so it can''t be checked in here. Ask a supervisor.'); end if;
  if v_status not in ('','ARRIVED','AT_DOOR','DONE') then return appt_err('not_allowed','Ask a supervisor to do that.'); end if;
  if v_status in ('ARRIVED','AT_DOOR') and a.status = 'DONE' then return appt_err('done','This load is already done.'); end if;
  if v_status = 'DONE' and a.status not in ('ARRIVED','AT_DOOR','DONE') then return appt_err('not_in','Check this load in first.'); end if;
  if coalesce(v_door,'') <> '' and not (v_door = any(regexp_split_to_array(case when a.direction = 'IN' then s.doors_in else s.doors_out end, '\s*,\s*'))) then
    return appt_err('bad_door','That door is not on the list for this building.'); end if;
  if v_status = 'AT_DOOR' and coalesce(nullif(v_door,''), a.door, '') = '' then return appt_err('no_door','Pick a door.'); end if;
  if v_status = 'DONE' and coalesce(nullif(appt_clean(p->>'actual_carrier',80),''), a.actual_carrier, '') = '' then return appt_err('no_carrier','Enter the trucking company first.'); end if;

  for f in select * from (values ('actual_carrier',80,false), ('trailer_no',30,true), ('seal_no',40,true), ('driver_name',80,false), ('driver_phone',30,false), ('team_notes',500,false)) t(k, n, up) loop
    if p ? f.k then
      v_new := coalesce(appt_clean(p->>f.k, f.n), ''); if f.up then v_new := upper(v_new); end if;
      execute format('select coalesce(($1).%I, '''')', f.k) into v_cur using a;
      if v_new is distinct from v_cur then
        execute format('update appt_appointments set %I = $1, updated_at = now() where id = $2', f.k) using v_new, a.id;
        chg := chg || jsonb_build_object(f.k, jsonb_build_object('from', v_cur, 'to', v_new));
      end if;
    end if;
  end loop;
  if chg <> '{}'::jsonb then perform appt_hist(a.id, 'edited', m.name, chg); end if;

  if coalesce(v_door,'') <> '' and v_door is distinct from a.door and (a.status <> 'DONE') then
    update appt_appointments set door = v_door, updated_at = now() where id = a.id; v_moved := true;
  end if;
  if v_status = 'ARRIVED' and a.status in ('ARRIVED','AT_DOOR') then v_status := ''; end if;   -- someone else was quicker
  if v_status <> '' and v_status <> a.status then
    update appt_appointments set status = v_status, updated_at = now(),
      arrived_at = case when v_status in ('ARRIVED','AT_DOOR') then coalesce(arrived_at, now()) else arrived_at end,
      at_door_at = case when v_status = 'AT_DOOR' then coalesce(at_door_at, now()) else at_door_at end,
      done_at = case when v_status = 'DONE' then coalesce(done_at, now()) else done_at end
     where id = a.id;
    perform appt_hist(a.id, lower(v_status), m.name, jsonb_build_object('door', coalesce(nullif(v_door,''), a.door)));
  end if;
  if (v_status = 'AT_DOOR' and a.status <> 'AT_DOOR') or (v_moved and a.status = 'AT_DOOR') then
    if v_status is distinct from 'AT_DOOR' or a.status = 'AT_DOOR' then perform appt_hist(a.id, 'at_door', m.name, jsonb_build_object('door', v_door, 'from', a.door)); end if;
    if coalesce(a.email,'') <> '' then
      perform appt_push('c:' || lower(a.email), 'Go to door ' || coalesce(nullif(v_door,''), a.door), (case when a.direction = 'IN' then 'Inbound ' else 'Outbound ' end) || a.conf_no || ' · PO/BOL ' || a.ref_no, 'c-' || a.conf_no, '?c=' || a.conf_no);
    end if;
  end if;
  perform appt_queue_cal(a.id);
  select * into a from appt_appointments where id = p_id;
  return json_build_object('ok', true, 'load', appt_dock_row(a));
end $$;

-- take a load off a door, or undo a check-in made by mistake (moving a check-in to another load stays in the full app)
create or replace function public.appt_dock_undo(p_token text, p_id bigint, p_mode text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare m appt_admins; a appt_appointments; r json;
begin
  m := appt_dock_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if p_mode not in ('door','booked') then return appt_err('bad_mode','Pick what to undo.'); end if;
  if not appt_site_ok(m, (select site_id from appt_appointments where id = p_id)) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  r := appt_undo_core(m.name, p_id, p_mode, null, true);
  if not (r->>'ok')::boolean then return r; end if;
  select * into a from appt_appointments where id = p_id;
  return json_build_object('ok', true, 'load', appt_dock_row(a));
end $$;

revoke all on function public.appt_admin_of(text) from public, anon, authenticated;
revoke all on function public.appt_dock_of(text) from public, anon, authenticated;
revoke all on function public.appt_dock_row(public.appt_appointments) from public, anon, authenticated;
grant execute on function public.appt_admin_of(text), public.appt_dock_of(text), public.appt_dock_row(public.appt_appointments) to service_role;
revoke all on function public.appt_dock_loads(text,integer,date,date), public.appt_dock_search(text,integer,text), public.appt_dock_update(text,bigint,jsonb), public.appt_dock_undo(text,bigint,text) from public;
grant execute on function public.appt_dock_loads(text,integer,date,date), public.appt_dock_search(text,integer,text), public.appt_dock_update(text,bigint,jsonb), public.appt_dock_undo(text,bigint,text) to anon, authenticated, service_role;
