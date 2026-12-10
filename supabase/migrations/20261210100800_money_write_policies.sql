-- Review fixes (2026-12-10).
--
-- 1. Money tables: the guarded RPCs (record/renew/refund/reverse/freeze/
--    unfreeze/cancel/adjust) run as the caller, so their has_permission check
--    covered the call but not a direct PostgREST write to the table. These
--    RESTRICTIVE policies add the permission on top of the existing base-role
--    policies: a signed-in staff member writes payments, memberships or
--    invoices only if their role carries at least one money permission. Every
--    caller-rights writer of these tables is one of the guarded RPCs, so no
--    legitimate path is narrowed; security-definer paths (sweeps, PT) and
--    callers without a staff JWT are unaffected. The app never writes these
--    tables directly.
-- 2. A custom role may not be based on Owner: an owner-based role always keeps
--    roles.manage, so its holder could widen it again -- it could not restrict
--    anything for long. Only the built-in Owner role is owner-based.
-- 3. a_staff_guard_edit: a staff INSERT into a different gym than the token's
--    (onboarding a new org with a stale staff token) is not a staff.edit
--    decision in the token's gym; RLS and create_org_with_owner judge it.

create or replace function public.has_money_permission()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.jwt_staff_id() is null
      or public.get_my_permissions() && array[
           'payments.collect', 'payments.refund', 'payments.reverse',
           'memberships.freeze', 'memberships.cancel', 'memberships.adjust'
         ];
$$;

revoke execute on function public.has_money_permission() from public, anon;
grant execute on function public.has_money_permission() to authenticated;

create policy "money writes need a money permission (insert)"
  on public.payments as restrictive for insert to authenticated
  with check ((select public.has_money_permission()));
create policy "money writes need a money permission (update)"
  on public.payments as restrictive for update to authenticated
  using ((select public.has_money_permission()));

create policy "money writes need a money permission (insert)"
  on public.memberships as restrictive for insert to authenticated
  with check ((select public.has_money_permission()));
create policy "money writes need a money permission (update)"
  on public.memberships as restrictive for update to authenticated
  using ((select public.has_money_permission()));

create policy "money writes need a money permission (insert)"
  on public.invoices as restrictive for insert to authenticated
  with check ((select public.has_money_permission()));
create policy "money writes need a money permission (update)"
  on public.invoices as restrictive for update to authenticated
  using ((select public.has_money_permission()));

alter policy "role managers add roles" on public.staff_roles
  with check (
    public.is_org_member(org_id) and not is_system
    and base_role <> 'owner'::public.staff_role
    and (select public.has_permission('roles.manage'))
  );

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
    if new.org_id is not distinct from public.jwt_org_id()
       and not public.has_permission('staff.edit') then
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

drop function if exists public.zz_test_x();
