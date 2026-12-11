-- Applied 2026-12-10 (Supabase migration "appt_open_order_check").  v2.4.0
-- Outbound bookings are checked against ArcBest's open-orders list (cust_open_orders, uploaded in the CFMoto inventory app).
--   appt_order_json(ref)          full order: dealer, ship-to address, receiving notes, units, lines (item / model / qty / ship-to)
--   appt_order_check(ref)         PUBLIC (carriers): found?, unit count, city/state only, plus the existing one-truck-per-order check.
--                                 No dealer name or items, so the public page can't be used to list ArcBest's dealers.
--   appt_admin_order(token, ref)  team: the full order (team Book form)
--   appt_team_extra(a)            now carries 'order' on outbound loads, so the board, search and load window get it
-- A number that is not on the list is a warning, not a block: the list can lag behind a new order.

create or replace function public.appt_order_json(p_ref text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then jsonb_build_object('found', false) else jsonb_build_object(
      'found', true, 'customer', max(o.customer), 'dealer', max(o.dealer), 'address', max(o.address), 'city', max(o.city),
      'state', max(o.state), 'zip', max(o.zip), 'phone', max(nullif(o.phone, '0')), 'comments', max(o.comments),
      'load_id', max(o.load_id), 'units', sum(o.qty),
      'ca', bool_or(coalesce(im.ship_to, '') ilike 'california%'),
      'lines', jsonb_agg(jsonb_build_object('item', o.item_number, 'model', coalesce(im.model_description, nullif(o.unit_desc, ''), ''),
                 'qty', o.qty, 'ship_to', coalesce(im.ship_to, ''), 'order_no', o.order_no) order by o.item_number, o.order_no),
      'list_at', (select max(u.uploaded_at) from cust_order_uploads u where u.customer = max(o.customer))) end
    from cust_open_orders o
    left join cust_item_master im on im.customer = o.customer and im.item_number = o.item_number
   where o.arcbest_ref = p_ref and coalesce(p_ref, '') ~ '^8\d{8}$'
$$;

create or replace function public.appt_order_check(p_ref text)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_ref text := appt_order_no(p_ref); v_prob text; o jsonb;
begin
  v_prob := appt_order_problem(v_ref, null);
  if v_prob = 'bad_order' then return json_build_object('ok', true, 'valid', false); end if;
  o := appt_order_json(v_ref);
  return json_build_object('ok', true, 'valid', true, 'ref', v_ref,
    'dup', v_prob is not null, 'dup_message', case when v_prob is not null then appt_order_msg(v_prob, v_ref) end,
    'found', (o->>'found')::boolean, 'units', o->'units', 'city', o->>'city', 'state', o->>'state');
end $$;

create or replace function public.appt_admin_order(p_token text, p_ref text)
returns json language plpgsql stable security definer set search_path = public as $$
declare m appt_admins; v_ref text := appt_order_no(p_ref); v_prob text;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  v_prob := appt_order_problem(v_ref, null);
  return json_build_object('ok', true, 'valid', v_prob is distinct from 'bad_order', 'ref', v_ref,
    'dup', v_prob like 'dup_order:%', 'dup_message', case when v_prob like 'dup_order:%' then appt_order_msg(v_prob, v_ref) end,
    'order', case when v_prob is distinct from 'bad_order' then appt_order_json(v_ref) end);
end $$;

create or replace function public.appt_team_extra(a appt_appointments)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'team_notes', a.team_notes, 'actual_carrier', a.actual_carrier,
    'driver_name', a.driver_name, 'driver_phone', a.driver_phone, 'seal_no', a.seal_no,
    'order', case when a.direction = 'OUT' then appt_order_json(appt_order_no(a.ref_no)) end)
$$;

revoke all on function public.appt_order_json(text) from public, anon, authenticated;
grant execute on function public.appt_order_check(text) to anon, authenticated;
grant execute on function public.appt_admin_order(text, text) to anon, authenticated;
-- appt_team_extra is only called inside the team functions (which run as owner), so close it to direct calls now that it carries order detail
revoke all on function public.appt_team_extra(appt_appointments) from public, anon, authenticated;
