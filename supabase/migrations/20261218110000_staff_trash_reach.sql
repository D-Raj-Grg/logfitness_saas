-- Staff trash: the same reach as every other staff edit.
--
-- guard_staff_assignment and the last-owner trigger fire only for updates that
-- name role / status / branch_ids. A client that sets only deleted_at skipped
-- them, so a manager could trash (and so deactivate) a peer manager, and the
-- last active owner could be trashed. a_staff_trash now repeats those checks
-- whenever deleted_at changes, for trash and restore alike.

create or replace function public.a_staff_trash()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := public.jwt_staff_id();
  v_remaining integer;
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
    -- Below an owner: front desk and trainer level only, at your own branches.
    if not public.jwt_is_owner() then
      if old.role <> all (array['front_desk', 'trainer']::public.staff_role[]) then
        raise exception 'You can only move front desk and trainer staff to the trash.'
          using errcode = 'insufficient_privilege';
      end if;
      if not (old.branch_ids <@ public.jwt_branch_ids()) then
        raise exception 'They work at a branch you do not run.' using errcode = 'insufficient_privilege';
      end if;
    end if;
  end if;

  if new.deleted_at is not null then
    if old.role = 'owner'::public.staff_role and old.status = 'active'::public.staff_status then
      select count(*) into v_remaining
      from public.staff s
      where s.org_id = old.org_id
        and s.role = 'owner'::public.staff_role
        and s.status = 'active'::public.staff_status
        and s.deleted_at is null
        and s.id <> old.id;
      if v_remaining = 0 then
        raise exception 'This is the last owner. Appoint another owner first.'
          using errcode = 'check_violation';
      end if;
    end if;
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
