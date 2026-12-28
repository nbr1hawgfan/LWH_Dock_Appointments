-- Ask (v4.5.0): two facts the screens did not have: when ArcBest's order list was last uploaded, and which kinds of photos each load has.
-- Reads only. Needs a signed-in team or dock user with access to the location. To undo: drop function public.appt_ask_extra(text, integer, date, date);
create or replace function public.appt_ask_extra(p_token text, p_site integer, p_from date, p_to date)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare m appt_admins;
begin
  m := appt_admin_of(p_token);
  if m.id is null then m := appt_dock_of(p_token); end if;
  if m.id is null then return appt_err('signed_out','Please sign in.'); end if;
  if not appt_site_ok(m, p_site) then return appt_err('not_allowed','You do not have access to this location.'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then return appt_err('bad_range','Pick a shorter date range.'); end if;
  return json_build_object('ok', true,
    'list_at', (select max(uploaded_at) from cust_order_uploads where customer = 'CFMOTO'),
    'kinds', coalesce((select json_object_agg(appt_id, k) from (
        select appt_id, json_object_agg(kind, n) k from (
          select p.appt_id, p.kind, count(*) n from appt_photos p join appt_appointments a on a.id = p.appt_id
           where a.site_id = p_site and appt_local(a.start_at)::date between p_from and p_to group by p.appt_id, p.kind) x
        group by appt_id) y), '{}'::json));
end $$;
revoke all on function public.appt_ask_extra(text, integer, date, date) from public;
grant execute on function public.appt_ask_extra(text, integer, date, date) to anon, authenticated;
