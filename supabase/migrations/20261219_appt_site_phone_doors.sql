-- v2.13.0 (applied 2026-12-19, migration "appt_site_phone_doors_zero_st")
-- Each location has its own dock phone; door lists get a short label; both go to the app, emails and calendar.
alter table public.appt_settings add column if not exists dock_phone text not null default '479-651-0823';

-- '34,35,...,41' -> 'Doors 34–41';  '1,2,3,7' -> 'Doors 1–3, 7'
create or replace function public.appt_doors_label(p_in text, p_out text) returns text
language sql immutable set search_path = public as $$
  with d as (select distinct trim(x) v from regexp_split_to_table(coalesce(p_in,'') || ',' || coalesce(p_out,''), ',') x where trim(x) <> ''),
  n as (select v::int i from d where v ~ '^\d{1,6}$'),
  g as (select min(i) a, max(i) b from (select i, i - row_number() over (order by i) k from n) z group by k),
  t as (select string_agg(case when a = b then a::text else a || '–' || b end, ', ' order by a) s from g),
  o as (select string_agg(v, ', ' order by v) s from d where v !~ '^\d{1,6}$')
  select case when concat_ws(', ', t.s, o.s) = '' then '' else 'Doors ' || concat_ws(', ', t.s, o.s) end from t, o
$$;
revoke all on function public.appt_doors_label(text, text) from public, anon, authenticated;

-- Existing functions patched in place; stops if the text to change is not found exactly as expected.
do $$
declare x text[]; d text; f regprocedure; n int;
begin
  foreach x slice 1 in array array[
    ['appt_sites_json', '''active'', active)', '''active'', active, ''phone'', dock_phone, ''doors'', appt_doors_label(doors_in, doors_out))', '1'],
    ['appt_public_config', '''map_q'', appt_map_q(s),', '''map_q'', appt_map_q(s), ''phone'', s.dock_phone, ''doors'', appt_doors_label(s.doors_in, s.doors_out),', '1'],
    ['appt_admin_settings_json', '''doors_out'', s.doors_out,', '''doors_out'', s.doors_out, ''dock_phone'', s.dock_phone, ''doors_label'', appt_doors_label(s.doors_in, s.doors_out),', '1'],
    ['appt_admin_save_settings', 'team_emails = coalesce(regexp_replace', 'dock_phone = coalesce(nullif(appt_clean(p->>''dock_phone'',30),''''), dock_phone),
    team_emails = coalesce(regexp_replace', '1'],
    ['appt_wms_payload', '''site_short'', coalesce(s.short_name, s.site_name),', '''site_short'', coalesce(s.short_name, s.site_name), ''site_address'', s.site_address, ''dock_phone'', s.dock_phone, ''doors_label'', appt_doors_label(s.doors_in, s.doors_out),', '1'],
    ['appt_gas_cal_pull', '''team_notes'', a.team_notes,', '''team_notes'', a.team_notes, ''site_address'', (select site_address from appt_settings s where s.id = a.site_id), ''site_short'', (select short_name from appt_settings s where s.id = a.site_id),', '1'],
    ['appt_tick', '''site_name'', s.site_name, ''app_url'', s.app_url)', '''site_name'', s.site_name, ''site_id'', s.id, ''site_short'', s.short_name, ''site_address'', s.site_address, ''app_url'', s.app_url)', '2'],
    ['appt_admin_update_core', 'Please call 479-651-0823.''', 'Please call '' || coalesce((select s9.dock_phone from appt_settings s9 join appt_appointments a9 on a9.site_id = s9.id where a9.id = p_id), ''479-651-0823'') || ''.''', '1']
  ] loop
    select oid::regprocedure into strict f from pg_proc where proname = x[1] and pronamespace = 'public'::regnamespace;
    d := pg_get_functiondef(f);
    n := (length(d) - length(replace(d, x[2], ''))) / length(x[2]);
    if n <> x[4]::int then raise exception '% : pattern found % times', x[1], n; end if;
    execute replace(d, x[2], x[3]);
  end loop;
end $$;

-- Zero St: docks 1-8 for now (5 more expected in February), New Year's Day closed, WMS warehouse code LWHZE
update public.appt_settings set doors_in = '1,2,3,4,5,6,7,8', doors_out = '1,2,3,4,5,6,7,8', updated_at = now()
  where id = 2 and coalesce(doors_in,'') = '' and coalesce(doors_out,'') = '';
insert into public.appt_blocks(site_id, block_date, direction, reason, created_by)
  select 2, '2027-01-01', 'ALL', 'New Years Day', 'Tim' where not exists (select 1 from public.appt_blocks where site_id = 2 and block_date = '2027-01-01');
insert into public.cust_app_locations(code, name, short_name, sort_order) select 'LWHZE', '4811 S Zero St', '4811 Zero', 45
  where not exists (select 1 from public.cust_app_locations where code = 'LWHZE');
notify pgrst, 'reload schema';
