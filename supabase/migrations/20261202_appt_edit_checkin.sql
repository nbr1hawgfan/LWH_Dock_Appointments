-- Dock appointments: team can correct booking details + driver check-in fields
-- 1) New columns: real trucking company (vs broker on the booking), driver name, driver phone
-- 2) appt_admin_update: edit PO/BOL, carrier, SCAC, contact, phone, email, trailer type, carrier notes,
--    actual carrier, driver name/phone. View-only users may edit details, door, trailer #, team notes
--    and check-in statuses (Checked in / At door / Done). Reschedule, cancel, no-show and
--    back-to-booked stay admin-only. Every detail edit is logged in history with old -> new values.
-- 3) Board / search / update return the new fields; search also matches actual carrier and driver phone.

alter table appt_appointments
  add column if not exists actual_carrier text not null default '',
  add column if not exists driver_name   text not null default '',
  add column if not exists driver_phone  text not null default '';

create or replace function appt_team_extra(a appt_appointments)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', a.id, 'team_notes', a.team_notes, 'actual_carrier', a.actual_carrier,
    'driver_name', a.driver_name, 'driver_phone', a.driver_phone)
$$;

create or replace function public.appt_admin_update(p_token text, p_id bigint, p jsonb, p_force boolean default false)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare m appt_admins; a appt_appointments; s appt_settings; v_status text := upper(coalesce(p->>'status',''));
  v_start timestamptz; v_old timestamptz; prob text; dir_label text; is_admin boolean;
  f record; v_new text; v_cur text; chg jsonb := '{}'::jsonb;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  is_admin := m.role = 'admin';
  if not is_admin and (p ? 'start' or (v_status <> '' and v_status not in ('ARRIVED','AT_DOOR','DONE'))) then
    return appt_err('not_allowed','View-only users can edit details and check trucks in, but cannot reschedule or cancel.');
  end if;
  select * into a from appt_appointments where id = p_id for update;
  if a.id is null then return appt_err('not_found','Appointment not found.'); end if;
  select * into s from appt_settings where id = 1;
  dir_label := case when a.direction = 'IN' then 'Inbound' else 'Outbound' end;
  if exists (select 1 from unnest(array['ref_no','carrier_name','trailer_type']) k where p ? k and appt_clean(p->>k, 80) = '') then
    return appt_err('missing','PO/BOL, carrier and trailer type cannot be blank.');
  end if;
  if p ? 'email' and appt_clean(p->>'email',120) <> '' and appt_clean(p->>'email',120) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return appt_err('bad_email','That email address does not look right.');
  end if;

  if p ? 'start' then
    v_start := (p->>'start')::timestamptz;
    if v_start is distinct from a.start_at then
      perform pg_advisory_xact_lock(hashtext('appt:' || a.direction));
      prob := appt_slot_problem(a.direction, v_start, a.id, true);
      if prob is not null and not (p_force and prob in ('full','blocked','too_soon','too_far','day_full','break','cutoff')) then return appt_err(prob, appt_problem_text(prob)); end if;
      v_old := a.start_at;
      update appt_appointments set start_at = v_start, slot_minutes = s.interval_min, updated_at = now(), reschedule_count = reschedule_count + 1, status = case when status = 'CANCELLED' then 'BOOKED' else status end
       where id = a.id returning * into a;
      perform appt_hist(a.id, 'rescheduled', m.name, jsonb_build_object('from', v_old, 'to', v_start, 'forced', prob));
      perform appt_queue('reschedule', a, jsonb_build_object('old_pretty', to_char(appt_local(v_old), 'FMDay, FMMonth FMDD "at" FMHH12:MI AM'), 'by_team', true));
      perform appt_push('c:' || lower(a.email), 'Appointment moved', 'LWH moved ' || a.conf_no || ' to ' || to_char(appt_local(a.start_at), 'Dy Mon FMDD FMHH12:MI AM'), 'c-' || a.conf_no, '?c=' || a.conf_no);
    end if;
  end if;

  -- booking detail corrections (quiet: no carrier email, logged in history)
  for f in select * from (values
      ('ref_no',60,'keep',true), ('carrier_name',80,'keep',true), ('trailer_type',40,'keep',true),
      ('scac',8,'upper',false), ('contact_name',80,'keep',false), ('phone',30,'keep',false),
      ('email',120,'lower',false), ('notes',500,'keep',false),
      ('actual_carrier',80,'keep',false), ('driver_name',80,'keep',false), ('driver_phone',30,'keep',false)
    ) as t(k, n, cs, req) loop
    if p ? f.k then
      v_new := appt_clean(p->>f.k, f.n);
      if f.cs = 'upper' then v_new := upper(v_new); elsif f.cs = 'lower' then v_new := lower(v_new); end if;
      if f.req and v_new = '' then return appt_err('missing','PO/BOL, carrier and trailer type cannot be blank.'); end if;
      if f.k = 'email' and v_new <> '' and v_new !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return appt_err('bad_email','That email address does not look right.'); end if;
      execute format('select coalesce(($1).%I, '''')', f.k) into v_cur using a;
      if v_new is distinct from v_cur then
        execute format('update appt_appointments set %I = $1, updated_at = now() where id = $2', f.k) using v_new, a.id;
        chg := chg || jsonb_build_object(f.k, jsonb_build_object('from', v_cur, 'to', v_new));
      end if;
    end if;
  end loop;
  if chg <> '{}'::jsonb then
    select * into a from appt_appointments where id = a.id;
    perform appt_hist(a.id, 'edited', m.name, chg);
  end if;

  if p ? 'door' then update appt_appointments set door = appt_clean(p->>'door',10), updated_at = now() where id = a.id returning * into a; end if;
  if p ? 'team_notes' then update appt_appointments set team_notes = appt_clean(p->>'team_notes',500), updated_at = now() where id = a.id returning * into a; end if;
  if p ? 'trailer_no' then update appt_appointments set trailer_no = upper(appt_clean(p->>'trailer_no',30)), updated_at = now() where id = a.id returning * into a; end if;

  if v_status <> '' and v_status <> a.status then
    if v_status not in ('BOOKED','ARRIVED','AT_DOOR','DONE','NO_SHOW','CANCELLED') then return appt_err('bad_status','Unknown status.'); end if;
    update appt_appointments set status = v_status, updated_at = now(),
      arrived_at = case when v_status in ('ARRIVED','AT_DOOR') then coalesce(arrived_at, now()) else arrived_at end,
      at_door_at = case when v_status = 'AT_DOOR' then coalesce(at_door_at, now()) else at_door_at end,
      done_at = case when v_status = 'DONE' then coalesce(done_at, now()) else done_at end,
      cancelled_at = case when v_status = 'CANCELLED' then now() else cancelled_at end,
      cancel_reason = case when v_status = 'CANCELLED' then coalesce(nullif(appt_clean(p->>'reason',200),''), 'Cancelled by LWH') else cancel_reason end
     where id = a.id returning * into a;
    perform appt_hist(a.id, lower(v_status), m.name, jsonb_build_object('door', a.door));
    if v_status = 'AT_DOOR' and a.email <> '' then
      perform appt_push('c:' || lower(a.email), 'Go to door ' || coalesce(nullif(a.door,''),'—'), dir_label || ' ' || a.conf_no || ' · PO/BOL ' || a.ref_no, 'c-' || a.conf_no, '?c=' || a.conf_no);
    elsif v_status = 'CANCELLED' then
      perform appt_queue('cancel', a, jsonb_build_object('by_team', true));
      perform appt_push('c:' || lower(a.email), 'Appointment cancelled', a.conf_no || ' on ' || to_char(appt_local(a.start_at), 'Dy Mon FMDD FMHH12:MI AM') || ' was cancelled by LWH.', 'c-' || a.conf_no, '?c=' || a.conf_no);
    end if;
  end if;
  perform appt_queue_cal(a.id);
  return json_build_object('ok', true, 'appointment', (appt_row_json(a))::jsonb || appt_team_extra(a), 'override', prob, 'changed', chg);
end $function$;

create or replace function public.appt_admin_board(p_token text, p_from date, p_to date)
returns json language plpgsql stable security definer set search_path to 'public' as $function$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if p_to < p_from or p_to - p_from > 62 then return appt_err('bad_range','Pick a shorter date range.'); end if;
  return json_build_object('ok', true, 'me', json_build_object('name', m.name, 'role', m.role),
    'settings', appt_admin_settings_json(),
    'appointments', coalesce((select json_agg((appt_row_json(a))::jsonb || appt_team_extra(a) || jsonb_build_object('booked_by', a.booked_by,
         'arrived_at', a.arrived_at, 'at_door_at', a.at_door_at, 'done_at', a.done_at, 'reschedule_count', a.reschedule_count, 'ship', appt_ship_json(appt_norm_ref(a.ref_no)), 'photos', (select count(*) from appt_photos p where p.appt_id = a.id), 'damage', exists(select 1 from appt_photos p where p.appt_id = a.id and p.kind = 'damage')) order by a.start_at)
       from appt_appointments a where appt_local(a.start_at)::date between p_from and p_to), '[]'),
    'blocks', coalesce((select json_agg(json_build_object('id', b.id, 'date', b.block_date, 'start', to_char(b.start_time,'HH24:MI'), 'end', to_char(b.end_time,'HH24:MI'),
         'direction', b.direction, 'reason', b.reason, 'created_by', b.created_by) order by b.block_date, b.start_time nulls first)
       from appt_blocks b where b.block_date between p_from and p_to), '[]'));
end $function$;

create or replace function public.appt_admin_search(p_token text, p_q text)
returns json language plpgsql stable security definer set search_path to 'public' as $function$
declare m appt_admins; q text := '%' || lower(trim(coalesce(p_q,''))) || '%';
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if length(trim(coalesce(p_q,''))) < 2 then return json_build_object('ok', true, 'items', '[]'::json); end if;
  return json_build_object('ok', true, 'items', coalesce((select json_agg((appt_row_json(a))::jsonb || appt_team_extra(a) || jsonb_build_object('booked_by', a.booked_by,
         'arrived_at', a.arrived_at, 'done_at', a.done_at, 'reschedule_count', a.reschedule_count, 'ship', appt_ship_json(appt_norm_ref(a.ref_no)), 'photos', (select count(*) from appt_photos p where p.appt_id = a.id), 'damage', exists(select 1 from appt_photos p where p.appt_id = a.id and p.kind = 'damage')) order by a.start_at desc)
    from (select * from appt_appointments where lower(conf_no) like q or lower(ref_no) like q or lower(carrier_name) like q or lower(actual_carrier) like q or lower(email) like q
          or lower(scac) like q or lower(trailer_no) like q or regexp_replace(driver_phone,'\D','','g') like '%' || nullif(regexp_replace(p_q,'\D','','g'),'') || '%'
          order by start_at desc limit 50) a), '[]'));
end $function$;
