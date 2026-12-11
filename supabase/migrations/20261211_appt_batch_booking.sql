-- Applied 2026-12-11 (Supabase migration "appt_batch_booking").  v2.5.0
-- Book several loads at once from the carrier page (ArcBest schedulers / brokerage / dedicated carriers).
--   appt_book_core(p, p_batch)  the old appt_book body; p_batch = no per-load team push, history notes "batch"
--   appt_book(p)                unchanged behaviour (calls core)
--   appt_book_batch(p)          shared contact fields + rows[{ref_no, start, trailer_no, notes}]; every row goes through
--                               every single-booking check (slot cap, daily max, notice, cutoff, blocks, one truck per 801,
--                               open PO). Rows that fail are reported; the rest book. Max rows = that location's daily max
--                               for the direction (20 at Hwy 45, 30 at a building set to 30), never more than 40.
--   appt_settings.max_open_per_email  replaces the hard-coded 25 open bookings per email (brokers were hitting it). Default 200.
-- Each load still gets its own confirmation email (with its own change/cancel link) and team email; the team gets ONE push.

alter table public.appt_settings add column if not exists max_open_per_email int not null default 200;

create or replace function public.appt_book_core(p jsonb, p_batch boolean default false)
 returns json language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare s appt_settings; v_dir text := upper(coalesce(p->>'direction','')); v_start timestamptz; prob text; a appt_appointments; v_site int := coalesce(nullif(p->>'site_id','')::int, 1);
  v_email text := lower(appt_clean(p->>'email', 120)); v_ref text := appt_clean(p->>'ref_no', 60); n int;
begin
  select * into s from appt_settings where id = v_site;
  if s.id is null or not s.active then return appt_err('closed','That location is not taking appointments online.'); end if;
  if v_dir not in ('IN','OUT') then return appt_err('bad_dir','Pick inbound or outbound.'); end if;
  begin v_start := (p->>'start')::timestamptz; exception when others then return appt_err('bad_time','Pick an appointment time.'); end;
  if v_start is null then return appt_err('bad_time','Pick an appointment time.'); end if;
  if appt_clean(p->>'carrier_name',80) = '' then return appt_err('missing','Carrier name is required.'); end if;
  if appt_clean(p->>'contact_name',80) = '' then return appt_err('missing','Contact name is required.'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return appt_err('missing','A valid email is required for your confirmation.'); end if;
  if length(regexp_replace(coalesce(p->>'phone',''),'\D','','g')) < 10 then return appt_err('missing','A phone number is required.'); end if;
  if v_ref = '' then return appt_err('missing','PO / BOL number is required.'); end if;
  if v_dir = 'OUT' then
    v_ref := appt_order_no(v_ref);
    prob := appt_order_problem(v_ref, null);
    if prob is not null then return appt_err(split_part(prob, ':', 1), appt_order_msg(prob, v_ref)); end if;
  end if;
  if appt_clean(p->>'trailer_type',40) = '' then return appt_err('missing','Trailer type is required.'); end if;

  perform pg_advisory_xact_lock(hashtext('appt:' || v_dir));

  select count(*) into n from appt_appointments where lower(email) = v_email and status = 'BOOKED' and start_at > now();
  if n >= coalesce(nullif(s.max_open_per_email, 0), 200) then return appt_err('limit','Too many open appointments for this email. Please call the office.'); end if;
  if exists (select 1 from appt_appointments where lower(ref_no) = lower(v_ref) and direction = v_dir and site_id = v_site and status in ('BOOKED','ARRIVED','AT_DOOR')) then
    return appt_err('duplicate_ref','PO / BOL ' || v_ref || ' already has an open appointment. Use that confirmation to reschedule, or call the office.');
  end if;
  prob := appt_slot_problem(v_dir, v_start, null, false, v_site);
  if prob is not null then return appt_err(prob, appt_problem_text(prob)); end if;

  insert into appt_appointments(site_id, conf_no, manage_token, direction, start_at, slot_minutes, carrier_name, scac, contact_name, email, phone, ref_no, trailer_type, trailer_no, notes)
  values (v_site, appt_new_conf(), encode(gen_random_bytes(16),'hex'), v_dir, v_start, s.interval_min,
          appt_clean(p->>'carrier_name',80), upper(appt_clean(p->>'scac',8)), appt_clean(p->>'contact_name',80), v_email,
          appt_clean(p->>'phone',30), v_ref, appt_clean(p->>'trailer_type',40), appt_clean(p->>'trailer_no',30), appt_clean(p->>'notes',500))
  returning * into a;
  perform appt_hist(a.id, 'booked', 'carrier', jsonb_build_object('start', a.start_at) || case when p_batch then jsonb_build_object('batch', true) else '{}'::jsonb end);
  perform appt_queue('confirm', a);
  perform appt_queue('team_new', a);
  if not p_batch then
    perform appt_push('team', 'New ' || case when v_dir='IN' then 'inbound' else 'outbound' end || ' appointment',
      a.carrier_name || ' · ' || to_char(appt_local(a.start_at), 'Dy Mon FMDD FMHH12:MI AM') || ' · PO/BOL ' || a.ref_no || appt_site_tag(a.site_id), 'appt-' || a.id, '?view=board');
  end if;
  return json_build_object('ok', true, 'appointment', appt_row_json(a), 'token', a.manage_token);
end $function$;

create or replace function public.appt_book(p jsonb)
 returns json language sql security definer set search_path to 'public', 'extensions' as $$ select appt_book_core(p, false) $$;

create or replace function public.appt_book_batch(p jsonb)
 returns json language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare s appt_settings; v_site int := coalesce(nullif(p->>'site_id','')::int, 1); v_dir text := upper(coalesce(p->>'direction',''));
  v_max int; r jsonb; one json; res jsonb := '[]'::jsonb; ok_n int := 0; i int := 0; v_carrier text; v_first timestamptz;
  shared jsonb;
begin
  select * into s from appt_settings where id = v_site;
  if s.id is null or not s.active then return appt_err('closed','That location is not taking appointments online.'); end if;
  if v_dir not in ('IN','OUT') then return appt_err('bad_dir','Pick inbound or outbound.'); end if;
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 then return appt_err('missing','Add at least one load.'); end if;
  v_max := least(40, coalesce(nullif(case when v_dir = 'IN' then s.daily_max_in else s.daily_max_out end, 0), 20));
  if jsonb_array_length(p->'rows') > v_max then return appt_err('too_many', 'Up to ' || v_max || ' loads at a time.'); end if;
  shared := jsonb_build_object('direction', v_dir, 'site_id', v_site, 'carrier_name', p->>'carrier_name', 'scac', p->>'scac',
    'contact_name', p->>'contact_name', 'phone', p->>'phone', 'email', p->>'email', 'trailer_type', coalesce(nullif(p->>'trailer_type',''), '53'' Dry Van'));
  for r in select * from jsonb_array_elements(p->'rows') loop
    i := i + 1;
    begin
      one := appt_book_core(shared || jsonb_build_object('ref_no', r->>'ref_no', 'start', r->>'start', 'trailer_no', r->>'trailer_no', 'notes', r->>'notes'), true);
    exception when others then
      one := appt_err('error', 'Could not book this one. Please try it again.');
    end;
    if (one->>'ok')::boolean then
      ok_n := ok_n + 1;
      v_carrier := one->'appointment'->>'carrier_name';
      v_first := least(coalesce(v_first, (one->'appointment'->>'start_at')::timestamptz), (one->'appointment'->>'start_at')::timestamptz);
    end if;
    res := res || jsonb_build_array(jsonb_build_object('row', i, 'ref_no', r->>'ref_no', 'start', r->>'start') || (one)::jsonb);
  end loop;
  if ok_n > 0 then
    perform appt_push('team', ok_n || ' new ' || case when v_dir='IN' then 'inbound' else 'outbound' end || ' appointment' || case when ok_n = 1 then '' else 's' end,
      coalesce(v_carrier, '') || ' booked ' || ok_n || ' load' || case when ok_n = 1 then '' else 's' end || ' · from ' || to_char(appt_local(v_first), 'Dy Mon FMDD FMHH12:MI AM') || appt_site_tag(v_site),
      'batch-' || extract(epoch from now())::bigint, '?view=board');
  end if;
  return json_build_object('ok', true, 'booked', ok_n, 'failed', i - ok_n, 'results', res);
end $function$;

revoke all on function public.appt_book_core(jsonb, boolean) from public, anon, authenticated;
revoke all on function public.appt_book_batch(jsonb) from public;
grant execute on function public.appt_book_batch(jsonb) to anon, authenticated;

-- appt_public_config now also returns daily_max_in / daily_max_out (the batch page sizes itself to the location's limit).
-- (Applied as migration "appt_public_config_daily_max"; same body as before plus those two keys.)
