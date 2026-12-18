-- Staff trash.
--
-- "Move to trash" hides a person from the team list and stops their login,
-- without losing the payments, check-ins and sessions that name them. The row
-- stays; deleted_at marks it. A trashed person is always inactive, so the
-- token hook, the door readers and every picker that skips inactive staff
-- already leave them out.
--
-- "Delete forever" is the existing owners-only DELETE, now allowed only from
-- the trash. Most staff have history that points at them (NO ACTION foreign
-- keys), and then the delete fails and they stay in the trash.

alter table public.staff
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.staff (id) on delete set null;

alter table public.staff
  drop constraint if exists staff_trashed_inactive;
alter table public.staff
  add constraint staff_trashed_inactive
  check (deleted_at is null or status = 'inactive'::public.staff_status);

create index if not exists staff_org_deleted_idx on public.staff (org_id) where deleted_at is not null;

-- Runs after a_staff_guard_edit and a_staff_sync_role (name order) and before
-- staff_enforce_last_owner, so the last-owner check sees the forced status.
create or replace function public.a_staff_trash()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := public.jwt_staff_id();
begin
  if new.deleted_at is not distinct from old.deleted_at then
    if new.deleted_at is not null and new.status <> 'inactive'::public.staff_status then
      raise exception 'Restore them from the trash first.' using errcode = 'check_violation';
    end if;
    -- deleted_by only moves with deleted_at (clearing it is the FK's
    -- on delete set null, when whoever trashed them is deleted for good).
    if new.deleted_by is not null then
      new.deleted_by := old.deleted_by;
    end if;
    return new;
  end if;

  if v_actor is not null then
    if new.id = v_actor then
      raise exception 'You cannot move yourself to the trash.' using errcode = 'insufficient_privilege';
    end if;
    if not public.has_permission('staff.edit') then
      raise exception 'You do not have permission to edit staff.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if new.deleted_at is not null then
    new.status := 'inactive'::public.staff_status;
    new.deleted_by := v_actor;
  else
    -- Restored people come back deactivated; reactivating is a separate step.
    new.deleted_by := null;
  end if;

  return new;
end;
$$;

revoke all on function public.a_staff_trash() from public, anon, authenticated;

drop trigger if exists a_staff_trash on public.staff;
create trigger a_staff_trash
  before update on public.staff
  for each row execute function public.a_staff_trash();

create or replace function public.guard_staff_hard_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.jwt_staff_id() is not null and old.deleted_at is null then
    raise exception 'Move them to the trash first.' using errcode = 'check_violation';
  end if;
  return old;
end;
$$;

revoke all on function public.guard_staff_hard_delete() from public, anon, authenticated;

drop trigger if exists a_staff_guard_hard_delete on public.staff;
create trigger a_staff_guard_hard_delete
  before delete on public.staff
  for each row execute function public.guard_staff_hard_delete();

-- authenticated holds column-level UPDATE on staff. deleted_at is the only new
-- column a client writes; deleted_by is set by a_staff_trash.
grant update (deleted_at) on public.staff to authenticated;
