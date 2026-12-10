-- Gate every staff-row change that touches rank or placement on staff.edit.
--
-- RLS on staff still checks the base role (owner, or manager over non-owners),
-- so a manager whose custom role has no staff.edit could otherwise still
-- invite staff or change role / role_id / status / branches by writing the
-- table directly. And nobody may touch their own role_id -- not even to null,
-- which would drop them from a narrowed custom role back to the built-in one.
-- Callers without a staff JWT (service role, onboarding before the owner row
-- exists, the token hook) are left alone.
create or replace function public.a_staff_guard_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.jwt_staff_id();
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

-- "a_staff_guard_edit" sorts before "a_staff_sync_role", so it judges the
-- caller's own request before the sync trigger derives anything.
create trigger a_staff_guard_edit
  before insert or update on public.staff
  for each row execute function public.a_staff_guard_edit();
