-- staff.auth_user_id says which sign-in a staff row IS. Anything that trusts that
-- link -- current_staff(), the access-token hook, and "set this person's
-- password" (console resetStaffPassword, Edge Function staff-password-reset) --
-- is only as good as who could write it.
--
-- Until now a signed-in user could write it directly: Supabase's default grants
-- gave `authenticated` (and `anon`) INSERT and UPDATE on every column of
-- public.staff, and the row-level policies decide only *which rows*, not which
-- columns. A manager can update any non-owner row in the branches they cover
-- ("staff update permitted rows") and insert front_desk / trainer rows ("owners
-- and managers invite staff"), and guard_staff_self_update returns early for
-- owners and managers. So a manager could point a front-desk row's
-- auth_user_id at the OWNER's auth user, then reset "that front-desk person's"
-- password and take over the owner's login.
--
-- Fix: nothing signed-in writes auth_user_id any more. Every legitimate writer
-- is a SECURITY DEFINER function owned by postgres, which is unaffected by the
-- grants of `authenticated`:
--
--   link_staff_account()                 a signed-in person claims their own invitation
--   link_staff_account_by_email(uuid)    an owner / manager links a colleague by email
--   create_org_with_owner(text,..)       onboarding creates the first owner row
--
-- (supabase/seed.sql runs as postgres; the service role keeps its own grants.)
-- No client code writes the column: the console's staff inserts and updates
-- name org_id, full_name, email, phone, role, branch_ids, status and invited_by
-- only.
--
-- A column privilege cannot be taken from a role that holds the table-level
-- one, so the table-level INSERT and UPDATE are revoked (which also drops any
-- column-level ones) and every column except auth_user_id is granted back.
-- SELECT, DELETE and the rest are untouched. `anon` never writes staff (every
-- policy is `to authenticated`); it is revoked and not granted back.
--
-- WARNING: the table-level INSERT/UPDATE grant is gone, so any column added to
-- public.staff LATER must be granted explicitly in its own migration, e.g.
--   grant insert (new_col), update (new_col) on public.staff to authenticated;
-- or the console / Gym Tross will fail with "permission denied for table staff"
-- when they write it. Do NOT grant auth_user_id back.
--
-- Test: supabase/tests/staff_auth_user_id_locked.sql

revoke insert, update on public.staff from anon, authenticated;

grant insert (
  id, org_id, full_name, email, phone, role, branch_ids, status,
  invited_by, invited_at, accepted_at, created_at, updated_at
) on public.staff to authenticated;

grant update (
  id, org_id, full_name, email, phone, role, branch_ids, status,
  invited_by, invited_at, accepted_at, created_at, updated_at
) on public.staff to authenticated;

comment on column public.staff.auth_user_id is
  'The auth.users row this staff member signs in as. Written only by the SECURITY DEFINER functions link_staff_account, link_staff_account_by_email and create_org_with_owner: no client role can insert or update it, so a manager cannot point a row at someone else''s login.';
