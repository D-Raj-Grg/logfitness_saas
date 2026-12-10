-- Fix: deleting an org failed with "Built-in roles cannot be deleted."
--
-- guard_staff_role_row (20261210100000_staff_permissions.sql) refused every
-- delete of a built-in role, including the cascade from deleting the org that
-- owns it -- so no org could be deleted any more, and every SQL gate test's
-- teardown (`delete from public.orgs where id in (...)`) failed.
--
-- A built-in role may now go when its org is already gone (the ON DELETE
-- CASCADE from orgs runs after the org row is deleted). The function becomes
-- SECURITY DEFINER so the orgs lookup is not filtered by the caller's RLS: a
-- caller who cannot see the org must not look like "the org is gone".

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
    if new.base_role is distinct from old.base_role then
      raise exception 'A role''s base role cannot change. Make a new role instead.'
        using errcode = 'check_violation';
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
