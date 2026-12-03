-- Admin "change date / time" for loads worked early (or late): appt_admin_update key 'actual_start'.
-- Admin only. Skips slot / capacity / past-time checks (the truck is already here). No carrier email or push.
-- Logs history 'date_changed' {from, to, reason}; pushes a team notification; doesn't count as a carrier reschedule.
-- Applied as a text patch on the live appt_admin_update definition.
do $$
declare d text := pg_get_functiondef('public.appt_admin_update'::regproc);
  a1 text := $q$if not is_admin and (p ? 'start' or$q$;
  a2 text := $q$  if p ? 'start' then$q$;
  blk text := $q$  if p ? 'actual_start' then
    declare v_new timestamptz; v_prev timestamptz := a.start_at; v_why text := coalesce(nullif(appt_clean(p->>'move_reason',60),''), 'Date corrected');
    begin
      begin v_new := (p->>'actual_start')::timestamptz; exception when others then return appt_err('bad_time','Pick a date and time.'); end;
      if v_new is null then return appt_err('bad_time','Pick a date and time.'); end if;
      if v_new < now() - interval '60 days' or v_new > now() + interval '120 days' then return appt_err('bad_time','That date is too far out.'); end if;
      v_new := date_trunc('minute', v_new);
      if v_new is distinct from a.start_at then
        update appt_appointments set start_at = v_new, updated_at = now(), status = case when status = 'CANCELLED' then 'BOOKED' else status end
         where id = a.id returning * into a;
        perform appt_hist(a.id, 'date_changed', m.name, jsonb_build_object('from', v_prev, 'to', v_new, 'reason', v_why));
        perform appt_push('team', v_why || ': ' || a.ref_no,
          dir_label || ' ' || carrier_label || ' moved from ' || to_char(appt_local(v_prev), 'Dy Mon FMDD FMHH12:MI AM') || ' to ' || to_char(appt_local(v_new), 'Dy Mon FMDD FMHH12:MI AM') || ' by ' || m.name,
          'appt-' || a.id, '?view=board');
      end if;
    end;
  end if;

$q$;
begin
  if position(a1 in d) = 0 or position(a2 in d) = 0 then raise exception 'appt_admin_update anchors not found'; end if;
  d := replace(d, a1, $q$if not is_admin and (p ? 'start' or p ? 'actual_start' or$q$);
  blk := replace(blk, 'carrier_label', $q$coalesce(nullif(a.actual_carrier,''), a.carrier_name)$q$);
  d := replace(d, a2, blk || a2);
  execute d;
end $$;
