-- 1. Permission guards on the gym-phone RPCs, the same in-place patch as
--    20261210100100_permission_rpc_guards.sql: one block added as the first
--    statement, everything else as live. Callers without a staff JWT pass.
--      phone_conversations, phone_thread, phone_mark_read,
--      phone_mark_calls_seen, phone_unread_counts      phone.view
--      phone_send                                       phone.reply
--      phone_set_opt_out, set_call_forwarding,
--      set_sms_delivery_reports                         phone.send
--      invite_member_to_app                             members.app_invite
--      handle_renewal_request                           members.edit
-- 2. Only an owner may change their own branches or status. Managers were
--    let through by guard_staff_self_update and could widen their own
--    branch_ids (and so their RLS branch scope).

do $guards$
declare
  r record;
  v_def text;
  v_hits integer;
begin
  for r in
    select p.oid, p.proname, t.key
    from (values
      ('phone_conversations', 'phone.view'),
      ('phone_thread', 'phone.view'),
      ('phone_mark_read', 'phone.view'),
      ('phone_mark_calls_seen', 'phone.view'),
      ('phone_unread_counts', 'phone.view'),
      ('phone_send', 'phone.reply'),
      ('phone_set_opt_out', 'phone.send'),
      ('set_call_forwarding', 'phone.send'),
      ('set_sms_delivery_reports', 'phone.send'),
      ('invite_member_to_app', 'members.app_invite'),
      ('handle_renewal_request', 'members.edit')
    ) as t(fn, key)
    join pg_proc p on p.proname = t.fn
    join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  loop
    if not exists (select 1 from public.permissions where key = r.key) then
      raise exception 'Unknown permission key %', r.key;
    end if;

    v_def := pg_get_functiondef(r.oid);

    if position('public.has_permission(' in v_def) > 0 then
      raise exception '% already checks a permission', r.proname;
    end if;

    select count(*) into v_hits from regexp_matches(v_def, E'\nbegin\n', 'g');
    if v_hits <> 1 then
      raise exception '% has % top-level begin lines; expected exactly 1', r.proname, v_hits;
    end if;

    execute regexp_replace(
      v_def,
      E'\nbegin\n',
      E'\nbegin\n'
        || E'  if public.jwt_staff_id() is not null and not public.has_permission(''' || r.key || E''') then\n'
        || E'    raise exception ''You do not have permission to do this.'' using errcode = ''42501'';\n'
        || E'  end if;\n\n'
    );
  end loop;
end
$guards$;

create or replace function public.a_staff_guard_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.jwt_staff_id();
  v_role_deleted boolean;
begin
  if v_actor is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not public.has_permission('staff.edit') then
      raise exception 'You do not have permission to add staff.' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  v_role_deleted := new.role_id is null
    and old.role_id is not null
    and new.role = old.role
    and not exists (select 1 from public.staff_roles r where r.id = old.role_id);

  if v_role_deleted then
    return new;
  end if;

  if new.id = v_actor then
    if new.role_id is distinct from old.role_id or new.role is distinct from old.role then
      raise exception 'You cannot change your own role.' using errcode = 'check_violation';
    end if;
    if (new.branch_ids is distinct from old.branch_ids or new.status is distinct from old.status)
       and old.role <> 'owner'::public.staff_role then
      raise exception 'You cannot change your own branches or status.' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if (new.role_id is distinct from old.role_id
      or new.role is distinct from old.role
      or new.status is distinct from old.status
      or new.branch_ids is distinct from old.branch_ids)
     and not public.has_permission('staff.edit') then
    raise exception 'You do not have permission to edit staff.' using errcode = 'insufficient_privilege';
  end if;

  return new;
end $$;

revoke execute on function public.a_staff_guard_edit() from public, anon, authenticated;

-- 3. Evaluate has_permission() once per statement in the role policies, not
--    once per row: wrapped in a scalar subquery it becomes an initplan.
alter policy "role managers add roles" on public.staff_roles
  with check (public.is_org_member(org_id) and not is_system and (select public.has_permission('roles.manage')));
alter policy "role managers edit roles" on public.staff_roles
  using (public.is_org_member(org_id) and (select public.has_permission('roles.manage')))
  with check (public.is_org_member(org_id) and (select public.has_permission('roles.manage')));
alter policy "role managers delete custom roles" on public.staff_roles
  using (public.is_org_member(org_id) and not is_system and (select public.has_permission('roles.manage')));
alter policy "role managers grant permissions" on public.staff_role_permissions
  with check ((select public.has_permission('roles.manage')) and exists (
    select 1 from public.staff_roles r where r.id = role_id and public.is_org_member(r.org_id)
  ));
alter policy "role managers revoke permissions" on public.staff_role_permissions
  using ((select public.has_permission('roles.manage')) and exists (
    select 1 from public.staff_roles r where r.id = role_id and public.is_org_member(r.org_id)
  ));
