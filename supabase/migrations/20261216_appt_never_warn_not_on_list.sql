-- Applied 2026-12-16 (migration "appt_order_check_never_warn_not_on_list"). Replaces the 24-hour rule from 20261211c.
-- An outbound order # that isn't on ArcBest's open-orders list now gets NO message anywhere, however fresh the list is:
-- the list always lags new orders, and every upload was bringing the "not on list" warning back and stopping people from booking.
-- appt_order_json -> NULL when not listed, so appt_order_check / appt_admin_order return valid=false (no message) unless the order
-- is already booked (that stop still shows). Orders on the list still show dealer / city / units.
do $$ declare d text; old text := 'when count(*) = 0 and coalesce((select max(uploaded_at) from cust_order_uploads), ''-infinity'') < now() - interval ''24 hours'' then null
    when count(*) = 0 then jsonb_build_object(''found'', false)';
begin
  d := replace(pg_get_functiondef('public.appt_order_json(text)'::regprocedure), chr(13), '');
  if position(old in d) = 0 then raise exception 'pattern not found'; end if;
  execute replace(d, old, 'when count(*) = 0 then null   -- not on the list = say nothing (the list always lags new orders)');
end $$;
