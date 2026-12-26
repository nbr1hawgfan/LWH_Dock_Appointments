-- v4.0.0 - fix a wrong check-in. Team only (admins and dock users; ArcBest schedulers can't).
--   door   : take the load off the door, keep it checked in
--   booked : undo the check-in completely (door, trucking company, seal, driver and the times are cleared)
--   move   : the truck belongs to another load: move the whole check-in, with its real arrival time, to p_to
-- Photos stay on the load they were taken under, because the PO is printed on each picture.
create or replace function public.appt_undo_core(p_actor text, p_id bigint, p_mode text, p_to bigint default null, p_clear_trailer boolean default true)
returns json language plpgsql security definer set search_path to 'public' as $$
declare a appt_appointments; b appt_appointments; v_photos int;
begin
  -- lock both rows in id order so two people fixing the same pair can't block each other
  perform 1 from appt_appointments where id in (p_id, p_to) order by id for update;
  select * into a from appt_appointments where id = p_id;
  if a.id is null then return appt_err('not_found','Appointment not found.'); end if;
  if p_mode not in ('door','booked','move') then return appt_err('bad_mode','Pick what to undo.'); end if;
  if a.status not in ('ARRIVED','AT_DOOR') then return appt_err('bad_status','This load is not checked in, so there is nothing to undo. Refresh the board.'); end if;
  if p_mode = 'door' and a.status <> 'AT_DOOR' then return appt_err('bad_status','This load is not at a door.'); end if;

  if p_mode = 'move' then
    select * into b from appt_appointments where id = p_to;
    if b.id is null or b.id = a.id or b.site_id <> a.site_id then return appt_err('not_found','Pick the load this truck is really here for.'); end if;
    if b.status not in ('BOOKED','NO_SHOW') then return appt_err('bad_status','That load is already checked in or closed. Pick another one.'); end if;
    update appt_appointments set status = a.status, door = a.door, actual_carrier = a.actual_carrier, seal_no = a.seal_no,
      driver_name = a.driver_name, driver_phone = a.driver_phone, arrived_at = a.arrived_at, at_door_at = a.at_door_at, updated_at = now(),
      trailer_no = case when p_clear_trailer and coalesce(a.trailer_no,'') <> '' then a.trailer_no else trailer_no end
     where id = b.id returning * into b;
    perform appt_hist(b.id, 'checkin_moved_here', p_actor, jsonb_build_object('from', a.ref_no, 'door', a.door));
    perform appt_queue_cal(b.id);
    if b.status = 'AT_DOOR' and coalesce(b.email,'') <> '' then
      perform appt_push('c:' || lower(b.email), 'Go to door ' || coalesce(nullif(b.door,''),'—'), b.conf_no || ' · PO/BOL ' || b.ref_no, 'c-' || b.conf_no, '?c=' || b.conf_no);
    end if;
  end if;

  if p_mode = 'door' then
    update appt_appointments set status = 'ARRIVED', door = '', at_door_at = null, updated_at = now() where id = a.id;
  else
    update appt_appointments set status = 'BOOKED', door = '', actual_carrier = '', seal_no = '', driver_name = '', driver_phone = '',
      trailer_no = case when p_clear_trailer then '' else trailer_no end, arrived_at = null, at_door_at = null, done_at = null, updated_at = now()
     where id = a.id;
  end if;
  perform appt_hist(a.id, case p_mode when 'door' then 'door_removed' when 'move' then 'checkin_moved_away' else 'checkin_undone' end, p_actor,
    jsonb_build_object('door', a.door, 'trailer', a.trailer_no, 'arrived_at', a.arrived_at, 'to', b.ref_no));
  -- whoever was told a door for this load needs to know it no longer stands
  if a.status = 'AT_DOOR' and coalesce(a.email,'') <> '' then
    perform appt_push('c:' || lower(a.email), 'Door assignment removed', a.conf_no || ' · PO/BOL ' || a.ref_no || '. Please wait for a new door.', 'c-' || a.conf_no, '?c=' || a.conf_no);
  end if;
  perform appt_queue_cal(a.id);
  select count(*) into v_photos from appt_photos where appt_id = a.id;
  return json_build_object('ok', true, 'photos', v_photos);
end $$;

create or replace function public.appt_admin_undo(p_token text, p_id bigint, p_mode text, p_to bigint default null, p_clear_trailer boolean default true)
returns json language plpgsql security definer set search_path to 'public' as $$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if m.role = 'scheduler' then return appt_err('not_allowed','Only the LWH dock team can do that.'); end if;
  if not appt_site_ok(m, (select site_id from appt_appointments where id = p_id)) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  return appt_undo_core(m.name, p_id, p_mode, p_to, p_clear_trailer);
end $$;
revoke all on function public.appt_undo_core(text,bigint,text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.appt_admin_undo(text,bigint,text,bigint,boolean) to anon, authenticated;
