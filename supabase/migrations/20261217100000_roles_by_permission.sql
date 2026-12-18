-- Custom roles are a free mix of permissions (2026-12-17).
--
-- Until now an owner picked a base role and could only untick inside it, so
-- "trainer and front desk in one" was impossible. A custom role is now just its
-- ticks. staff_roles.base_role stays, but for a custom role it is DERIVED: the
-- lowest access level (trainer < front_desk < manager) whose ceiling holds every
-- ticked key. staff.role, RLS, the JWT and the branch rules keep reading it.
-- Built-in roles keep a fixed level.
--
-- Who may edit a role: only someone above it. An owner edits everything but the
-- Owner role; a manager (roles.manage is now a manager key, on by default) edits
-- front desk / trainer level roles and can only add keys they hold themselves.

-- 1. Catalogue -----------------------------------------------------------------

-- With this the levels are a true ladder: each holds every key of the one below.
update public.permissions
set allowed_roles = '{owner,manager,front_desk,trainer}'
where key = 'trainer_sessions.view';

update public.permissions
set allowed_roles = '{owner,manager}', label = 'Create and edit roles below their own'
where key = 'roles.manage';

insert into public.staff_role_permissions (role_id, permission_key)
select r.id, 'roles.manage'
from public.staff_roles r
where r.is_system and r.base_role = 'manager'
on conflict do nothing;

-- New gyms: front desk may carry the trainer view but does not start with it.
create or replace function public.seed_system_staff_roles(_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.staff_roles (org_id, name, description, color, base_role, is_system)
  values
    (_org, 'Owner',          'Runs the gym. Always keeps access to the team and roles.', 'red',    'owner',      true),
    (_org, 'Branch manager', 'Runs a branch day to day.',                                 'blue',   'manager',    true),
    (_org, 'Front desk',     'Members, payments and check-in at the desk.',               'green',  'front_desk', true),
    (_org, 'Trainer',        'Classes, PT and the check-in screen.',                       'orange', 'trainer',    true)
  on conflict do nothing;

  insert into public.staff_role_permissions (role_id, permission_key)
  select r.id, p.key
  from public.staff_roles r
  join public.permissions p on r.base_role = any (p.allowed_roles)
  where r.org_id = _org and r.is_system
    and not (r.base_role = 'front_desk' and p.key = 'trainer_sessions.view')
  on conflict do nothing;
end $$;

revoke execute on function public.seed_system_staff_roles(uuid) from public, anon, authenticated;

-- 2. Level and ladder ------------------------------------------------------------

-- The lowest access level that may carry every key, or null when one of them is
-- owner-only or unknown.
create or replace function public.staff_role_level(_keys text[])
returns public.staff_role
language sql
stable
set search_path = ''
as $$
  select l.level
  from (values
    (1, 'trainer'::public.staff_role),
    (2, 'front_desk'::public.staff_role),
    (3, 'manager'::public.staff_role)
  ) as l(rank, level)
  where not exists (
    select 1
    from unnest(coalesce(_keys, '{}')) as k
    where not exists (
      select 1 from public.permissions p
      where p.key = k and l.level = any (p.allowed_roles)
    )
  )
  order by l.rank
  limit 1;
$$;

-- Whether the signed-in staff member may edit a role at this level: strictly
-- below their own. Read from their live row, not the token.
create or replace function public.can_manage_role(_base public.staff_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.has_permission('roles.manage')
      and case s.role
        when 'owner'   then _base <> 'owner'
        when 'manager' then _base in ('front_desk', 'trainer')
        else false
      end
    from public.staff s
    where s.id = public.jwt_staff_id()
      and s.org_id = public.jwt_org_id()
      and s.status = 'active'::public.staff_status
  ), false);
$$;

revoke execute on function public.staff_role_level(text[]) from public, anon;
revoke execute on function public.can_manage_role(public.staff_role) from public, anon;
grant execute on function public.staff_role_level(text[]) to authenticated;
grant execute on function public.can_manage_role(public.staff_role) to authenticated;

-- 3. Guards ------------------------------------------------------------------------

create or replace function public.guard_staff_role_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system
       and current_setting('app.allow_system_role_delete', true) is distinct from 'on'
       and exists (select 1 from public.orgs o where o.id = old.org_id) then
      raise exception 'Built-in roles cannot be deleted.' using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if old.is_system and new.base_role is distinct from old.base_role then
      raise exception 'A built-in role keeps its access level.' using errcode = 'check_violation';
    end if;
    if new.org_id is distinct from old.org_id or new.is_system is distinct from old.is_system then
      raise exception 'A role cannot move between gyms or change kind.' using errcode = 'check_violation';
    end if;
    if old.is_system and new.name is distinct from old.name then
      raise exception 'Built-in roles keep their name.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

revoke execute on function public.guard_staff_role_row() from public, anon, authenticated;

create or replace function public.guard_staff_role_permission()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_base public.staff_role;
  v_label text;
begin
  select r.base_role into v_base from public.staff_roles r where r.id = new.role_id;
  select p.label into v_label from public.permissions p where p.key = new.permission_key;

  if not exists (
    select 1 from public.permissions p
    where p.key = new.permission_key and v_base = any (p.allowed_roles)
  ) then
    raise exception 'This role cannot carry "%".', coalesce(v_label, new.permission_key)
      using errcode = 'check_violation';
  end if;

  -- Nobody below an owner hands out what they do not have.
  if public.jwt_staff_id() is not null
     and public.jwt_staff_role() is distinct from 'owner'::public.staff_role
     and not public.has_permission(new.permission_key) then
    raise exception 'You can only give permissions you have yourself ("%").', coalesce(v_label, new.permission_key)
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end $$;

-- A direct change of staff.role used to drop the person to the built-in role.
-- When their own role has just moved to that level, they stay on it.
create or replace function public.a_staff_sync_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.staff_roles%rowtype;
begin
  if tg_op = 'UPDATE' and new.role_id is distinct from old.role_id and new.role_id is not null then
    if public.jwt_staff_id() is not null then
      if new.id = public.jwt_staff_id() then
        raise exception 'You cannot change your own role.' using errcode = 'check_violation';
      end if;
      if not public.has_permission('staff.edit') then
        raise exception 'You do not have permission to assign roles.' using errcode = 'insufficient_privilege';
      end if;
    end if;
  end if;

  if new.role_id is not null
     and (tg_op = 'INSERT' or new.role_id is distinct from old.role_id) then
    select * into v_role from public.staff_roles r where r.id = new.role_id;
    if v_role.org_id is distinct from new.org_id then
      raise exception 'That role belongs to another gym.' using errcode = 'check_violation';
    end if;
    new.role := v_role.base_role;
  elsif new.role_id is null
     or (tg_op = 'UPDATE' and new.role is distinct from old.role
         and not exists (
           select 1 from public.staff_roles r
           where r.id = new.role_id and r.base_role = new.role
         )) then
    select r.id into new.role_id
    from public.staff_roles r
    where r.org_id = new.org_id and r.base_role = new.role and r.is_system;
  end if;

  return new;
end $$;

revoke execute on function public.a_staff_sync_role() from public, anon, authenticated;

-- A custom role that changed level takes its people along.
create or replace function public.staff_roles_level_to_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.base_role in ('front_desk', 'trainer') and exists (
    select 1 from public.staff s
    where s.role_id = new.id and coalesce(array_length(s.branch_ids, 1), 0) > 1
  ) then
    raise exception 'Someone on this role works at several branches, which needs a manager-level permission. Give them one branch first.'
      using errcode = 'check_violation';
  end if;

  update public.staff s
  set role = new.base_role
  where s.role_id = new.id and s.role is distinct from new.base_role;
  return null;
end $$;

revoke execute on function public.staff_roles_level_to_staff() from public, anon, authenticated;

create trigger staff_roles_level_to_staff
  after update of base_role on public.staff_roles
  for each row when (new.base_role is distinct from old.base_role)
  execute function public.staff_roles_level_to_staff();

-- 4. RLS: only roles below your own ---------------------------------------------------

drop policy "role managers add roles" on public.staff_roles;
create policy "role managers add roles"
  on public.staff_roles for insert to authenticated
  with check (public.is_org_member(org_id) and not is_system and public.can_manage_role(base_role));

drop policy "role managers edit roles" on public.staff_roles;
create policy "role managers edit roles"
  on public.staff_roles for update to authenticated
  using (public.is_org_member(org_id) and public.can_manage_role(base_role))
  with check (public.is_org_member(org_id) and public.can_manage_role(base_role));

drop policy "role managers delete custom roles" on public.staff_roles;
create policy "role managers delete custom roles"
  on public.staff_roles for delete to authenticated
  using (public.is_org_member(org_id) and not is_system and public.can_manage_role(base_role));

drop policy "role managers grant permissions" on public.staff_role_permissions;
create policy "role managers grant permissions"
  on public.staff_role_permissions for insert to authenticated
  with check (exists (
    select 1 from public.staff_roles r
    where r.id = role_id and public.is_org_member(r.org_id) and public.can_manage_role(r.base_role)
  ));

drop policy "role managers revoke permissions" on public.staff_role_permissions;
create policy "role managers revoke permissions"
  on public.staff_role_permissions for delete to authenticated
  using (exists (
    select 1 from public.staff_roles r
    where r.id = role_id and public.is_org_member(r.org_id) and public.can_manage_role(r.base_role)
  ));

-- 5. Saving a role ----------------------------------------------------------------------

-- _base_role is ignored (older consoles still send it): a custom role's level
-- comes from its keys, a built-in role's is fixed. Keys are diffed, not
-- replaced, so a manager can save a role that carries a key they lack.
create or replace function public.save_staff_role(
  _id uuid,
  _name text,
  _description text,
  _color text,
  _base_role public.staff_role default null,
  _permission_keys text[] default '{}'
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := _id;
  v_org uuid := public.jwt_org_id();
  v_keys text[] := coalesce(_permission_keys, '{}');
  v_role public.staff_roles%rowtype;
  v_level public.staff_role;
begin
  if not public.has_permission('roles.manage') then
    raise exception 'You do not have permission to manage roles.' using errcode = '42501';
  end if;

  if v_id is not null then
    select * into v_role from public.staff_roles r where r.id = v_id and r.org_id = v_org;
    if not found then
      raise exception 'Role not found.' using errcode = 'no_data_found';
    end if;
    if not public.can_manage_role(v_role.base_role) then
      raise exception 'You can only change roles below your own.' using errcode = '42501';
    end if;
  end if;

  if v_role.is_system then
    v_level := v_role.base_role;
  else
    v_level := public.staff_role_level(v_keys);
    if v_level is null then
      raise exception 'Some of those permissions are for owners only.' using errcode = 'check_violation';
    end if;
    if not public.can_manage_role(v_level) then
      raise exception 'Only an owner can give a role those permissions.' using errcode = '42501';
    end if;
  end if;

  if v_id is null then
    insert into public.staff_roles (org_id, name, description, color, base_role)
    values (v_org, btrim(_name), nullif(btrim(coalesce(_description, '')), ''), _color, v_level)
    returning id into v_id;
  else
    update public.staff_roles r
    set name = case when r.is_system then r.name else btrim(_name) end,
        description = nullif(btrim(coalesce(_description, '')), ''),
        color = _color,
        base_role = v_level
    where r.id = v_id;

    delete from public.staff_role_permissions rp
    where rp.role_id = v_id and rp.permission_key <> all (v_keys);
  end if;

  insert into public.staff_role_permissions (role_id, permission_key)
  select distinct v_id, k
  from unnest(v_keys) as k
  where not exists (
    select 1 from public.staff_role_permissions rp
    where rp.role_id = v_id and rp.permission_key = k
  );

  return v_id;
end $$;

revoke execute on function public.save_staff_role(uuid, text, text, text, public.staff_role, text[]) from public, anon;
grant execute on function public.save_staff_role(uuid, text, text, text, public.staff_role, text[]) to authenticated;

-- 6. Anyone with the trainer view works their own sessions --------------------------------

do $$
declare
  v_name text;
  v_def text;
  v_old constant text := 'public.jwt_staff_role() = ''trainer''::public.staff_role';
  v_new constant text := '(public.jwt_staff_role() = ''trainer''::public.staff_role or public.has_permission(''trainer_sessions.view''))';
begin
  foreach v_name in array array['complete_pt_session', 'mark_session_attendance'] loop
    select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = v_name;
    if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
      raise exception '% does not have exactly one trainer check', v_name;
    end if;
    execute replace(v_def, v_old, v_new);
  end loop;
end $$;
