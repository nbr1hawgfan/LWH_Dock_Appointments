-- Applied 2026-12-11 3:40 PM CT (migration "appt_admin_orders_upload").  v2.7.2
-- The dock app's Shipments upload recognizes ArcBest's open-orders list ("Orders Submitted Rolling": Arcbest Ref + Product Short Code)
-- and sends it to the same open-orders list the CFMoto inventory app uses (cust3_orders_upload, customer CFMOTO).
create or replace function public.appt_admin_orders_upload(p_token text, p_file text, p_mode text, p_rows jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m appt_admins; r jsonb;
begin
  m := appt_admin_of(p_token);
  if m.id is null then return appt_err('signed_out', 'Please sign in.'); end if;
  if m.role <> 'admin' then return appt_err('not_allowed', 'View-only users cannot upload.'); end if;
  begin
    r := cust3_orders_upload('CFMOTO', 'Dock app: ' || m.name, p_file, case when p_mode = 'add' then 'add' else 'replace' end, p_rows);
  exception when raise_exception then
    return appt_err('bad_file', sqlerrm);
  end;
  insert into cust_app_access_log(customer_code, user_name, action)
  values ('CFMOTO', m.name, left('Uploaded open orders from the dock app ' || coalesce(p_file, '') || ': ' || (r->>'lines') || ' lines, ' || (r->>'units') || ' units', 300));
  return (jsonb_build_object('ok', true) || r)::json;
end $$;
revoke all on function public.appt_admin_orders_upload(text, text, text, jsonb) from public;
grant execute on function public.appt_admin_orders_upload(text, text, text, jsonb) to anon, authenticated;
