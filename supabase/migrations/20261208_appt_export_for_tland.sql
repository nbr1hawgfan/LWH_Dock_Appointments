-- Read-only export for the TLand sync on APP02 (tland-sync/Sync-Appointments.ps1).
-- Locked by its own key (appt_settings.export_key, row 1), separate from the GAS mailer key.
-- Get the key in the Supabase SQL editor:  select export_key from appt_settings where id = 1;
alter table appt_settings add column if not exists export_key text;
update appt_settings set export_key = encode(extensions.gen_random_bytes(24), 'hex') where id = 1 and export_key is null;

create or replace function public.appt_export(p_key text, p_since timestamptz default '2000-01-01', p_hist_after bigint default 0)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare v_now timestamptz := now();
  fmt constant text := 'YYYY-MM-DD HH24:MI:SS';
begin
  if p_key is null or p_key <> (select export_key from appt_settings where id = 1) then return appt_err('forbidden','bad key'); end if;
  return json_build_object('ok', true, 'server_now', v_now,
    'sites', (select coalesce(json_agg(json_build_object('id', s.id, 'code', s.code, 'short_name', s.short_name, 'site_name', s.site_name,
        'address', s.site_address, 'active', s.active, 'doors_in', s.doors_in, 'doors_out', s.doors_out,
        'daily_max_in', s.daily_max_in, 'daily_max_out', s.daily_max_out, 'interval_min', s.interval_min) order by s.id), '[]') from appt_settings s),
    -- loads changed since the watermark (any edit, status change or new photo). No carrier contact or driver personal details.
    'appointments', (select coalesce(json_agg(json_build_object(
        'id', a.id, 'site_id', a.site_id, 'conf_no', a.conf_no, 'direction', a.direction,
        'start_local', to_char(appt_local(a.start_at), fmt), 'slot_minutes', a.slot_minutes, 'status', a.status,
        'carrier_name', a.carrier_name, 'actual_carrier', nullif(a.actual_carrier,''), 'scac', nullif(a.scac,''),
        'ref_no', a.ref_no, 'ref_norm', appt_norm_ref(a.ref_no), 'trailer_type', a.trailer_type, 'trailer_no', nullif(a.trailer_no,''), 'seal_no', nullif(a.seal_no,''),
        'door', nullif(a.door,''), 'booked_by', coalesce(nullif(a.booked_by,''), 'carrier'),
        'notes', nullif(left(a.notes, 500),''), 'team_notes', nullif(left(a.team_notes, 500),''),
        'created_local', to_char(appt_local(a.created_at), fmt), 'arrived_local', to_char(appt_local(a.arrived_at), fmt),
        'at_door_local', to_char(appt_local(a.at_door_at), fmt), 'done_local', to_char(appt_local(a.done_at), fmt),
        'cancelled_local', to_char(appt_local(a.cancelled_at), fmt), 'cancel_reason', nullif(a.cancel_reason,''),
        'reschedule_count', a.reschedule_count,
        'photo_count', (select count(*) from appt_photos p where p.appt_id = a.id),
        'damage', exists(select 1 from appt_photos p where p.appt_id = a.id and p.kind = 'damage'),
        'updated_local', to_char(appt_local(a.updated_at), fmt)) order by a.id), '[]')
      from appt_appointments a
      where a.updated_at > p_since or exists (select 1 from appt_photos p where p.appt_id = a.id and p.taken_at > p_since)),
    -- ArcBest shipment lines: small, sent whole so deletions carry over
    'shipments', (select coalesce(json_agg(json_build_object('id', x.id, 'ref_no', x.ref_no, 'ref_norm', x.ref_norm, 'ship_date', x.ship_date,
        'ext_ref', nullif(x.ext_ref,''), 'origin', nullif(x.origin,''), 'model', nullif(x.model,''), 'qty', x.qty,
        'uploaded_local', to_char(appt_local(x.uploaded_at), fmt), 'file_name', nullif(x.file_name,'')) order by x.id), '[]') from appt_shipments x),
    -- status/edit timeline, by id, 5000 at a time
    'history', (select coalesce(json_agg(json_build_object('id', h.id, 'appt_id', h.appt_id, 'action', h.action, 'actor', h.actor,
        'at_local', to_char(appt_local(h.at), fmt), 'detail', h.detail::text) order by h.id), '[]')
      from (select * from appt_history where id > coalesce(p_hist_after, 0) order by id limit 5000) h),
    'history_more', (select count(*) > 5000 from appt_history where id > coalesce(p_hist_after, 0)));
end $$;
revoke all on function public.appt_export(text, timestamptz, bigint) from public;
grant execute on function public.appt_export(text, timestamptz, bigint) to anon, authenticated;
notify pgrst, 'reload schema';
