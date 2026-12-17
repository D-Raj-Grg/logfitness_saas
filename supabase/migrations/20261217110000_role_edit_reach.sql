-- Two limits on managers editing roles (review of 20261217100000).
--
-- 1. Roles are shared by the whole gym, so a manager editing one changes its
--    people at every branch. They may only edit a role when everyone on it works
--    at branches they cover. Owners are not limited.
-- 2. Deleting a role drops its people to the built-in role of that level, which
--    may carry more than the deleted one (and more than the manager holds). Only
--    an owner may delete a role that still has people on it.

create or replace function public.role_within_reach(_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select me.role = 'owner'::public.staff_role
      or not exists (
        select 1 from public.staff s
        where s.role_id = _role_id and not (s.branch_ids <@ me.branch_ids)
      )
    from public.staff me
    where me.id = public.jwt_staff_id()
      and me.org_id = public.jwt_org_id()
      and me.status = 'active'::public.staff_status
  ), false);
$$;

revoke execute on function public.role_within_reach(uuid) from public, anon;
grant execute on function public.role_within_reach(uuid) to authenticated;

alter policy "role managers edit roles" on public.staff_roles
  using (public.is_org_member(org_id) and public.can_manage_role(base_role) and public.role_within_reach(id));

alter policy "role managers grant permissions" on public.staff_role_permissions
  with check (exists (
    select 1 from public.staff_roles r
    where r.id = role_id and public.is_org_member(r.org_id)
      and public.can_manage_role(r.base_role) and public.role_within_reach(r.id)
  ));

alter policy "role managers revoke permissions" on public.staff_role_permissions
  using (exists (
    select 1 from public.staff_roles r
    where r.id = role_id and public.is_org_member(r.org_id)
      and public.can_manage_role(r.base_role) and public.role_within_reach(r.id)
  ));

create or replace function public.guard_staff_role_in_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.jwt_staff_id() is not null
     and not exists (
       select 1 from public.staff me
       where me.id = public.jwt_staff_id() and me.role = 'owner'::public.staff_role
     )
     and exists (select 1 from public.staff s where s.role_id = old.id) then
    raise exception 'People are still on this role. Move them to another role first, or ask an owner.'
      using errcode = 'insufficient_privilege';
  end if;
  return old;
end $$;

revoke execute on function public.guard_staff_role_in_use() from public, anon, authenticated;

create trigger guard_staff_role_in_use
  before delete on public.staff_roles
  for each row execute function public.guard_staff_role_in_use();

-- save_staff_role says so, rather than updating zero rows in silence.
do $$
declare
  v_def text;
  v_old constant text := 'if v_role.is_system then';
  v_new constant text := 'if v_id is not null and not public.role_within_reach(v_id) then
    raise exception ''Someone on this role works at a branch you do not run. Ask an owner to change it.'' using errcode = ''42501'';
  end if;

  if v_role.is_system then';
begin
  select pg_get_functiondef('public.save_staff_role(uuid,text,text,text,public.staff_role,text[])'::regprocedure) into v_def;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'save_staff_role does not look as expected';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
