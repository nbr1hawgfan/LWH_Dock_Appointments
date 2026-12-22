-- v2.14.0 (migration "appt_orders_replace_check"). Read-only check run before an open-orders upload in the dock app:
-- which orders that have NOT shipped are on the current list but missing from the file, so Replace would remove them.
create or replace function public.appt_orders_replace_check(p_rows jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  with f as (
    select distinct upper(trim(r->>'arcbest_ref')) ref, upper(trim(coalesce(r->>'order_no', ''))) ono, upper(trim(r->>'item_number')) item
      from jsonb_array_elements(p_rows) r
  ), cur as (
    select l->>'arcbest_ref' ref, l->>'order_no' ono, l->>'item_number' item, l->>'dealer' dealer, l->>'status' status, (l->>'open_qty')::numeric open_qty
      from jsonb_array_elements(cust3_orders('CFMOTO')->'lines') l
  ), gone as (
    select * from cur c where c.status <> 'Shipped' and not exists (select 1 from f where f.ref = c.ref and f.ono = c.ono and f.item = c.item)
  ), g as (select ref, max(dealer) dealer, sum(open_qty) units from gone group by ref)
  select jsonb_build_object('current', (select count(*) from cur),
    'new', (select count(*) from f where not exists (select 1 from cur c where f.ref = c.ref and f.ono = c.ono and f.item = c.item)),
    'drop_lines', (select count(*) from gone), 'drop_units', (select coalesce(sum(open_qty), 0) from gone), 'drop_orders', (select count(*) from g),
    'drops', coalesce((select jsonb_agg(jsonb_build_object('ref', ref, 'dealer', dealer, 'units', units) order by ref) from g), '[]'::jsonb))
$$;
revoke all on function public.appt_orders_replace_check(jsonb) from public, anon, authenticated;

create or replace function public.appt_admin_orders_check(p_token text, p_rows jsonb)
returns json language plpgsql stable security definer set search_path = public as $$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  if m.role <> 'admin' then return appt_err('not_allowed', 'View-only users cannot upload.'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 20000 then return appt_err('bad_file', 'That file could not be checked.'); end if;
  return (jsonb_build_object('ok', true) || appt_orders_replace_check(p_rows))::json;
end $$;
revoke all on function public.appt_admin_orders_check(text, jsonb) from public;
grant execute on function public.appt_admin_orders_check(text, jsonb) to anon, authenticated;
