-- staff.auth_user_id is not writable by a signed-in user
-- (migration 20261210060000_staff_auth_user_id_not_client_writable.sql).
--
-- The attack this closes: a manager points a front-desk row's auth_user_id at the
-- OWNER's auth user, then "resets that front-desk person's password" and takes
-- over the owner's login. Asserts:
--   * the catalogue: authenticated and anon hold no INSERT/UPDATE on auth_user_id,
--     authenticated still holds both on every other column, SELECT is untouched
--   * as a manager and as an owner: inserting or updating auth_user_id is refused
--     (insufficient_privilege) and leaves the row alone
--   * as a manager and as an owner: inviting (insert without auth_user_id) and
--     editing the allowed columns still work
--   * the three SECURITY DEFINER writers still write it: link_staff_account,
--     link_staff_account_by_email, create_org_with_owner
--
-- Seeds one org, drives the real statements as real personas, removes its fixtures.
-- A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_auth_user_id_locked.sql

do $$
declare
  org_a uuid := 'f1f1f1f1-1111-1111-1111-111111111111';
  br_a1 uuid := 'f1b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'f1b00000-0000-0000-0000-000000000002';
  st_owner uuid := 'f1000000-0000-0000-0000-00000000000f';
  st_mgr   uuid := 'f1000000-0000-0000-0000-00000000000a';
  st_desk  uuid := 'f1000000-0000-0000-0000-00000000000d';
  st_free  uuid := 'f1000000-0000-0000-0000-00000000000e';
  st_invite uuid := 'f1000000-0000-0000-0000-000000000011';
  u_owner  uuid := 'f1a00000-0000-0000-0000-00000000000f';
  u_mgr    uuid := 'f1a00000-0000-0000-0000-00000000000a';
  u_free   uuid := 'f1a00000-0000-0000-0000-00000000000e';
  u_invite uuid := 'f1a00000-0000-0000-0000-000000000011';
  u_founder uuid := 'f1a00000-0000-0000-0000-000000000012';
  col text;
  failed boolean;
  n integer;
  v uuid;
  new_org uuid;
  owner_claims text;
  mgr_claims text;
begin
  -- fixtures (as the migration role, no JWT) ------------------------------------
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  values
    (u_owner,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@phi.test',   now(), now(), now()),
    (u_mgr,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr@phi.test',     now(), now(), now()),
    (u_free,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'free@phi.test',    now(), now(), now()),
    (u_invite,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'invitee@phi.test', now(), now(), now()),
    (u_founder, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'founder@phi.test', now(), now(), now());

  insert into public.orgs (id, name, slug) values (org_a, 'Phi Fitness', 'phi-fitness-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Phi One'),
    (br_a2, org_a, 'Phi Two');

  insert into public.staff (id, org_id, auth_user_id, full_name, email, role, branch_ids, status) values
    (st_owner,  org_a, u_owner, 'Phi Owner',   'owner@phi.test',   'owner',      '{}',         'active'),
    (st_mgr,    org_a, u_mgr,   'Phi Manager', 'mgr@phi.test',     'manager',    array[br_a1], 'active'),
    (st_desk,   org_a, null,    'Phi Desk',    'desk@phi.test',    'front_desk', array[br_a1], 'invited'),
    (st_free,   org_a, null,    'Phi Free',    'free@phi.test',    'front_desk', array[br_a1], 'invited'),
    (st_invite, org_a, null,    'Phi Invitee', 'invitee@phi.test', 'trainer',    array[br_a1], 'invited');

  owner_claims := json_build_object(
    'sub', u_owner::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text;
  mgr_claims := json_build_object(
    'sub', u_mgr::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1::text)
  )::text;

  -- 1. the catalogue --------------------------------------------------------------
  assert not has_column_privilege('authenticated', 'public.staff', 'auth_user_id', 'INSERT'),
    'authenticated can still INSERT staff.auth_user_id';
  assert not has_column_privilege('authenticated', 'public.staff', 'auth_user_id', 'UPDATE'),
    'authenticated can still UPDATE staff.auth_user_id';
  assert not has_column_privilege('anon', 'public.staff', 'auth_user_id', 'INSERT'),
    'anon can still INSERT staff.auth_user_id';
  assert not has_column_privilege('anon', 'public.staff', 'auth_user_id', 'UPDATE'),
    'anon can still UPDATE staff.auth_user_id';
  assert not has_table_privilege('authenticated', 'public.staff', 'INSERT'),
    'authenticated still holds table-level INSERT on staff';
  assert not has_table_privilege('authenticated', 'public.staff', 'UPDATE'),
    'authenticated still holds table-level UPDATE on staff';
  assert not has_table_privilege('anon', 'public.staff', 'INSERT'),
    'anon still holds table-level INSERT on staff';
  assert not has_table_privilege('anon', 'public.staff', 'UPDATE'),
    'anon still holds table-level UPDATE on staff';
  assert has_column_privilege('authenticated', 'public.staff', 'auth_user_id', 'SELECT'),
    'authenticated lost SELECT on staff.auth_user_id (the console reads it)';
  assert has_table_privilege('authenticated', 'public.staff', 'SELECT'),
    'authenticated lost SELECT on staff';
  assert has_table_privilege('authenticated', 'public.staff', 'DELETE'),
    'authenticated lost DELETE on staff (the owners-delete policy needs it)';

  foreach col in array array[
    'id', 'org_id', 'full_name', 'email', 'phone', 'role', 'branch_ids', 'status',
    'invited_by', 'invited_at', 'accepted_at', 'created_at', 'updated_at'
  ] loop
    assert has_column_privilege('authenticated', 'public.staff', col, 'INSERT'),
      'authenticated lost INSERT on staff.' || col;
    assert has_column_privilege('authenticated', 'public.staff', col, 'UPDATE'),
      'authenticated lost UPDATE on staff.' || col;
  end loop;

  -- 2. as the manager: the attack, then the legitimate work -----------------------
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  -- point a front-desk row at the owner's login
  failed := false;
  begin
    update public.staff set auth_user_id = u_owner where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager pointed a staff row at the owner''s auth user';

  -- and the same through a brand-new row
  failed := false;
  begin
    insert into public.staff (org_id, auth_user_id, full_name, email, role, branch_ids, status)
    values (org_a, u_owner, 'Phi Imposter', 'imposter@phi.test', 'front_desk', array[br_a1], 'active');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager invited a staff row already linked to the owner''s auth user';

  -- not even to null, nor to the value it already has
  failed := false;
  begin
    update public.staff set auth_user_id = null where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager could write auth_user_id (null)';

  -- legitimate: invite (insert without auth_user_id)
  insert into public.staff (org_id, full_name, email, phone, role, branch_ids, status, invited_by)
  values (org_a, 'Phi New Desk', 'newdesk@phi.test', '9800000000', 'front_desk', array[br_a1], 'invited', st_mgr);
  select count(*) into n from public.staff where email = 'newdesk@phi.test' and auth_user_id is null;
  assert n = 1, 'a manager could no longer invite a front-desk person';

  -- legitimate: edit the allowed columns of a covered row
  update public.staff
  set full_name = 'Phi Desk Renamed', phone = '9811111111', status = 'active'
  where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer edit a front-desk row';

  update public.staff set role = 'trainer', branch_ids = array[br_a1] where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer reassign a front-desk row';

  -- the new column rules did not weaken what RLS already refuses
  update public.staff set full_name = 'x' where id = st_owner;
  get diagnostics n = row_count;
  assert n = 0, 'a manager updated an owner row';

  -- 3. the SECURITY DEFINER writers still write it --------------------------------
  -- a manager links a colleague by email (the account u_free already exists)
  v := public.link_staff_account_by_email(st_free);
  assert v = u_free, 'link_staff_account_by_email did not return the matching account';

  execute 'reset role';
  select count(*) into n from public.staff where id = st_free and auth_user_id = u_free;
  assert n = 1, 'link_staff_account_by_email did not link the row';
  select count(*) into n from public.staff where id = st_desk and auth_user_id is not null;
  assert n = 0, 'a refused write still changed st_desk';

  -- the invited person claims their own invitation
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_invite::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  v := public.link_staff_account();
  assert v = st_invite, 'link_staff_account did not return the invited row';
  execute 'reset role';
  select count(*) into n from public.staff
  where id = st_invite and auth_user_id = u_invite and accepted_at is not null;
  assert n = 1, 'link_staff_account did not link the invited row';

  -- onboarding creates the first owner row with its auth_user_id
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_founder::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  new_org := public.create_org_with_owner('Phi Onboarding Test', 'Main', 'Founder');
  execute 'reset role';
  select count(*) into n from public.staff
  where org_id = new_org and auth_user_id = u_founder and role = 'owner';
  assert n = 1, 'create_org_with_owner did not create the owner row with its auth user';

  -- 4. as the owner: same lock, same legitimate work -------------------------------
  perform set_config('request.jwt.claims', owner_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    update public.staff set auth_user_id = u_owner where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'an owner could write auth_user_id on an update';

  failed := false;
  begin
    insert into public.staff (org_id, auth_user_id, full_name, email, role, branch_ids, status)
    values (org_a, u_mgr, 'Phi Dup', 'dup@phi.test', 'front_desk', array[br_a1], 'active');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'an owner could write auth_user_id on an insert';

  insert into public.staff (org_id, full_name, email, role, branch_ids, status, invited_by)
  values (org_a, 'Phi Owner Invite', 'ownerinvite@phi.test', 'manager', array[br_a2], 'invited', st_owner);
  update public.staff set phone = '9822222222' where id = st_mgr;
  get diagnostics n = row_count;
  assert n = 1, 'an owner could no longer edit a manager row';

  -- teardown -------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, new_org);
  delete from auth.users where id in (u_owner, u_mgr, u_free, u_invite, u_founder);

  raise notice 'staff auth_user_id lock: all assertions passed';
end $$;
