-- 1. Deleting a custom role sets its holders' role_id to null (ON DELETE SET
--    NULL), and a_staff_sync_role moves them to the built-in role for their
--    base role. When the owner deleting it holds that role themselves,
--    a_staff_guard_edit used to refuse it as "changing your own role". Let
--    that one case through: role_id cleared, base role unchanged, and the old
--    role row is already gone.
-- 2. Role names are unique per gym regardless of case.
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

  if (new.role_id is distinct from old.role_id or new.role is distinct from old.role)
     and new.id = v_actor then
    raise exception 'You cannot change your own role.' using errcode = 'check_violation';
  end if;

  if new.id <> v_actor
     and (new.role_id is distinct from old.role_id
          or new.role is distinct from old.role
          or new.status is distinct from old.status
          or new.branch_ids is distinct from old.branch_ids)
     and not public.has_permission('staff.edit') then
    raise exception 'You do not have permission to edit staff.' using errcode = 'insufficient_privilege';
  end if;

  return new;
end $$;

revoke execute on function public.a_staff_guard_edit() from public, anon, authenticated;

create unique index staff_roles_org_name_ci on public.staff_roles (org_id, lower(btrim(name)));
