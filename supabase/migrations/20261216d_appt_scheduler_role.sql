-- v2.12.0 (applied 2026-12-16, migration "appt_scheduler_role")
-- New team role "scheduler" (ArcBest): sees the board, calendar, shipments, search and Dock TV; books (one or several), moves and cancels loads that are
-- still Booked, and edits load details. Not allowed: Override, check-in / door / done / no-show, photos, uploads, block time, settings, users, WMS email.
-- Enforced here; the app just hides the buttons.
alter table public.appt_admins drop constraint if exists appt_admins_role_check;
alter table public.appt_admins add constraint appt_admins_role_check check (role in ('admin', 'scheduler', 'viewer'));

do $$
declare x text[]; d text; f regprocedure; n int;
begin
  foreach x slice 1 in array array[
    ['public.appt_admin_book_core(text,jsonb,boolean)', 'if m.role <> ''admin'' then return', 'if m.role <> ''admin'' then p_force := false; end if;   -- only LWH admins can override
  if m.role not in (''admin'', ''scheduler'') then return'],
    ['public.appt_admin_book_batch_core(text,jsonb,boolean)', 'if m.role <> ''admin'' then return', 'if m.role <> ''admin'' then p_force := false; end if;
  if m.role not in (''admin'', ''scheduler'') then return'],
    ['public.appt_admin_update_core(text,bigint,jsonb,boolean)', 'if not is_admin and (p ? ''start''', 'if m.role = ''scheduler'' then
    p_force := false;
    p := p - ''door'' - ''seal_no'';   -- the dock team''s fields
    if p ? ''actual_start'' or v_status not in ('''', ''CANCELLED'') then
      return appt_err(''not_allowed'', ''Only the LWH dock team can do that.'');
    end if;
    if (p ? ''start'' or v_status = ''CANCELLED'') and (select status from appt_appointments where id = p_id) is distinct from ''BOOKED'' then
      return appt_err(''locked'', ''This load is already checked in or closed, so it can''''t be moved or cancelled here. Please call 479-651-0823.'');
    end if;
  elsif not is_admin and (p ? ''start'''],
    ['public.appt_admin_users(text,text,jsonb)', 'if p_action = ''pin'' then', 'if p_action = ''pin'' then
    if m.shared then return appt_err(''not_allowed'', ''This login is shared. Ask LWH to change its PIN.''); end if;'],
    ['public.appt_admin_send_wms(text,date,text,integer)', 'if not appt_site_ok(m, p_site)', 'if m.role = ''scheduler'' then return appt_err(''not_allowed'', ''Only the LWH team can send this.''); end if;
  if not appt_site_ok(m, p_site)'],
    ['public.appt_admin_people(text,integer)', 'if m.shared then', 'if m.shared or m.role = ''scheduler'' then'],
    ['public.appt_admin_refusals(text,integer)', 'm := appt_admin_of(p_token);', 'm := appt_admin_of(p_token); m.shared := m.shared or m.role = ''scheduler'';'],
    -- "role" stays admin here so ArcBest screens opened before v2.12.0 keep their Book buttons until refreshed; v2.12.0+ reads "level"
    ['BOARD', '''role'', m.role, ''sites'', m.sites, ''shared'', m.shared)', '''role'', case when m.role = ''scheduler'' then ''admin'' else m.role end, ''level'', m.role, ''sites'', m.sites, ''shared'', m.shared or m.role = ''scheduler'')']
  ] loop
    f := case when x[1] = 'BOARD' then (select oid::regprocedure from pg_proc where proname = 'appt_admin_board' and pronamespace = 'public'::regnamespace) else x[1]::regprocedure end;
    d := pg_get_functiondef(f);
    n := (length(d) - length(replace(d, x[2], ''))) / length(x[2]);
    if n <> 1 then raise exception '% : pattern found % times', x[1], n; end if;
    execute replace(d, x[2], x[3]);
  end loop;
end $$;

update public.appt_admins set role = 'scheduler' where name = 'ArcBest';
update public.appt_admins set email = 'dharbottle@logistics-warehouse.com' where name = 'Dylon' and email = 'dharbottle@logistics0warehouse.com';
notify pgrst, 'reload schema';
