-- staff.account_link: provenance of a staff row's login
-- (migration 20261210070000_staff_account_provenance.sql).
--
-- The attack this closes ("adopt then reset"): a manager edits an UNLINKED
-- row's email to the email of an auth user nobody has linked to staff, resets
-- the password (which adopts that auth user), then resets again -- the account
-- now looks exclusive, so the password would be written and the manager signs in
-- as someone else. The Edge Function and the console refuse a password write
-- unless account_link is 'self' or 'created'; this test proves the database half:
-- the label is set by the right writers and no signed-in user can change it.
-- Asserts:
--   * the catalogue: authenticated / anon hold no INSERT or UPDATE on
--     account_link (SELECT is kept), the check constraint rejects other values,
--     the guard trigger exists and its function is not callable as an RPC
--   * as a manager and as an owner: writing account_link (update or insert) is
--     refused with insufficient_privilege and leaves the row alone
--   * the attack, step by step: a manager edits an unlinked row's email to the
--     unreferenced user's email (still allowed: invite typo fixes), then
--     link_staff_account_by_email adopts that user and labels the row 'adopted';
--     the manager cannot relabel it and cannot change its email any more
--   * the holder can still change their own email; a case-only change passes;
--     an unlinked row's email stays editable; the service role is not blocked
--   * the writers: link_staff_account -> 'self' (and an already-linked caller is
--     NOT upgraded), link_staff_account_by_email -> 'adopted', the service role
--     marks 'created' (guarded by auth_user_id + 'adopted'),
--     create_org_with_owner -> 'self'
--   * deleting the auth user (FK set null) clears the label
--   * an invitation claimed by a login that ALREADY EXISTED when the email was put
--     on the row is 'adopted', not 'self' -- even after the manager back-dates
--     invited_at / created_at (which they can write); only an account created
--     after the email was attached claims it as 'self'. The clock,
--     staff.email_attached_at, is not client-writable, starts at insert, restarts
--     when the email changes (not for a case-only change)
--   * link_staff_account_by_email refuses a member's login and any
--     @members.invalid address
--
-- The one-off backfill of existing rows is data, not logic: its result is
-- checked by hand against production (see the migration header).
--
-- Seeds one org, drives the real statements as real personas, removes its fixtures.
-- A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_account_provenance.sql

do $$
declare
  org_a uuid := 'f2f2f2f2-2222-2222-2222-222222222222';
  br_a1 uuid := 'f2b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'f2b00000-0000-0000-0000-000000000002';
  st_owner  uuid := 'f2000000-0000-0000-0000-00000000000f';
  st_mgr    uuid := 'f2000000-0000-0000-0000-00000000000a';
  st_desk   uuid := 'f2000000-0000-0000-0000-00000000000d';
  st_free   uuid := 'f2000000-0000-0000-0000-00000000000e';
  st_typo   uuid := 'f2000000-0000-0000-0000-000000000010';
  st_invite uuid := 'f2000000-0000-0000-0000-000000000011';
  st_late   uuid := 'f2000000-0000-0000-0000-000000000012';
  st_back   uuid := 'f2000000-0000-0000-0000-000000000013';
  st_memb1  uuid := 'f2000000-0000-0000-0000-000000000014';
  st_memb2  uuid := 'f2000000-0000-0000-0000-000000000015';
  u_owner   uuid := 'f2a00000-0000-0000-0000-00000000000f';
  u_mgr     uuid := 'f2a00000-0000-0000-0000-00000000000a';
  u_victim  uuid := 'f2a00000-0000-0000-0000-00000000000b';
  u_free    uuid := 'f2a00000-0000-0000-0000-00000000000e';
  u_invite  uuid := 'f2a00000-0000-0000-0000-000000000011';
  u_founder uuid := 'f2a00000-0000-0000-0000-000000000012';
  u_old     uuid := 'f2a00000-0000-0000-0000-000000000013';
  u_old2    uuid := 'f2a00000-0000-0000-0000-000000000014';
  u_member  uuid := 'f2a00000-0000-0000-0000-000000000015';
  mem_id    uuid;
  failed boolean;
  n integer;
  v uuid;
  s text;
  new_org uuid;
  owner_claims text;
  mgr_claims text;
begin
  -- fixtures (as the migration role, no JWT) ------------------------------------
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  values
    (u_owner,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@psi.test',   now(), now(), now()),
    (u_mgr,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr@psi.test',     now(), now(), now()),
    -- an account nobody has linked to staff: a member-app login, a stray sign-up
    (u_victim,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'victim@psi.test',  now(), now() - interval '1 day', now()),
    (u_free,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'free@psi.test',    now(), now(), now()),
    -- signs up in answer to the invitation: created AFTER the staff row below
    -- (a transaction's now() is one instant, so "after" is spelled out)
    (u_invite,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'invitee@psi.test', now(), now() + interval '1 minute', now()),
    (u_founder, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'founder@psi.test', now(), now(), now()),
    -- logins that existed long before any invitation to their email
    (u_old,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'old@psi.test',     now(), now() - interval '1 day', now()),
    (u_old2,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'old2@psi.test',    now(), now() - interval '1 day', now()),
    (u_member,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member@psi.test',  now(), now() - interval '1 day', now());

  insert into public.orgs (id, name, slug) values (org_a, 'Psi Fitness', 'psi-fitness-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Psi One'),
    (br_a2, org_a, 'Psi Two');

  insert into public.staff (id, org_id, auth_user_id, account_link, full_name, email, role, branch_ids, status) values
    (st_owner,  org_a, u_owner, 'self', 'Psi Owner',   'owner@psi.test',   'owner',      '{}',         'active'),
    (st_mgr,    org_a, u_mgr,   'self', 'Psi Manager', 'mgr@psi.test',     'manager',    array[br_a1], 'active'),
    (st_desk,   org_a, null,    null,   'Psi Desk',    'desk@psi.test',    'front_desk', array[br_a1], 'invited'),
    (st_free,   org_a, null,    null,   'Psi Free',    'free@psi.test',    'front_desk', array[br_a1], 'invited'),
    (st_typo,   org_a, null,    null,   'Psi Typo',    'typo@psi.test',    'front_desk', array[br_a1], 'invited'),
    (st_invite, org_a, null,    null,   'Psi Invitee', 'invitee@psi.test', 'trainer',    array[br_a1], 'invited'),
    (st_late,   org_a, null,    null,   'Psi Late',    'late@psi.test',    'front_desk', array[br_a1], 'invited'),
    (st_back,   org_a, null,    null,   'Psi Back',    'old2@psi.test',    'front_desk', array[br_a1], 'invited'),
    (st_memb1,  org_a, null,    null,   'Psi Memb One','m-00000000-0000-4000-8000-000000000001@members.invalid', 'front_desk', array[br_a1], 'invited'),
    (st_memb2,  org_a, null,    null,   'Psi Memb Two','member@psi.test',  'front_desk', array[br_a1], 'invited');

  -- a member whose app login is u_member
  insert into public.members (org_id, home_branch_id, member_code, full_name, phone, joined_on)
  values (org_a, br_a1, 'M92001', 'Psi Member', '9800000099', public.org_today(org_a))
  returning id into mem_id;
  update public.members set auth_user_id = u_member where id = mem_id;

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
  assert not has_column_privilege('authenticated', 'public.staff', 'account_link', 'INSERT'),
    'authenticated can INSERT staff.account_link';
  assert not has_column_privilege('authenticated', 'public.staff', 'account_link', 'UPDATE'),
    'authenticated can UPDATE staff.account_link';
  assert not has_column_privilege('anon', 'public.staff', 'account_link', 'INSERT'),
    'anon can INSERT staff.account_link';
  assert not has_column_privilege('anon', 'public.staff', 'account_link', 'UPDATE'),
    'anon can UPDATE staff.account_link';
  assert has_column_privilege('authenticated', 'public.staff', 'account_link', 'SELECT'),
    'authenticated lost SELECT on staff.account_link';
  assert not has_column_privilege('authenticated', 'public.staff', 'email_attached_at', 'INSERT'),
    'authenticated can INSERT staff.email_attached_at';
  assert not has_column_privilege('authenticated', 'public.staff', 'email_attached_at', 'UPDATE'),
    'authenticated can UPDATE staff.email_attached_at';
  assert not has_column_privilege('anon', 'public.staff', 'email_attached_at', 'INSERT'),
    'anon can INSERT staff.email_attached_at';
  assert not has_column_privilege('anon', 'public.staff', 'email_attached_at', 'UPDATE'),
    'anon can UPDATE staff.email_attached_at';
  assert has_column_privilege('authenticated', 'public.staff', 'email_attached_at', 'SELECT'),
    'authenticated lost SELECT on staff.email_attached_at';
  assert has_column_privilege('service_role', 'public.staff', 'account_link', 'UPDATE'),
    'service_role cannot UPDATE staff.account_link (it marks created accounts)';

  assert exists (
    select 1 from pg_trigger
    where tgrelid = 'public.staff'::regclass
      and tgname = 'staff_guard_linked_identity'
      and not tgisinternal
  ), 'the staff_guard_linked_identity trigger is missing';
  assert not has_function_privilege('authenticated', 'public.guard_staff_linked_identity()', 'EXECUTE'),
    'authenticated can call guard_staff_linked_identity as an RPC';
  assert not has_function_privilege('anon', 'public.guard_staff_linked_identity()', 'EXECUTE'),
    'anon can call guard_staff_linked_identity as an RPC';
  assert not has_function_privilege('anon', 'public.link_staff_account()', 'EXECUTE'),
    'anon can call link_staff_account';
  assert not has_function_privilege('anon', 'public.link_staff_account_by_email(uuid)', 'EXECUTE'),
    'anon can call link_staff_account_by_email';
  assert not has_function_privilege('anon', 'public.create_org_with_owner(text, text, text)', 'EXECUTE'),
    'anon can call create_org_with_owner';
  assert has_function_privilege('authenticated', 'public.link_staff_account()', 'EXECUTE'),
    'authenticated lost link_staff_account';
  assert has_function_privilege('authenticated', 'public.link_staff_account_by_email(uuid)', 'EXECUTE'),
    'authenticated lost link_staff_account_by_email';
  assert has_function_privilege('authenticated', 'public.create_org_with_owner(text, text, text)', 'EXECUTE'),
    'authenticated lost create_org_with_owner';

  failed := false;
  begin
    update public.staff set account_link = 'bogus' where id = st_owner;
  exception when check_violation then failed := true;
  end;
  assert failed, 'the check constraint accepted account_link = ''bogus''';

  -- 2. as the manager: the label is not theirs to write ----------------------------
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    update public.staff set account_link = 'self' where id = st_typo;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager wrote account_link on an update';

  failed := false;
  begin
    update public.staff set account_link = null where id = st_mgr;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager cleared account_link on an update';

  failed := false;
  begin
    insert into public.staff (org_id, account_link, full_name, email, role, branch_ids, status)
    values (org_a, 'self', 'Psi Imposter', 'imposter@psi.test', 'front_desk', array[br_a1], 'invited');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager invited a staff row with account_link set';

  -- 3. the attack, step by step -----------------------------------------------------
  -- step 1: the row is not linked yet, so its email is still editable (invite
  -- typos). The manager aims it at the unreferenced user.
  update public.staff set email = 'victim@psi.test' where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer fix the email of an unlinked row';

  -- step 2: "reset password" adopts that user
  v := public.link_staff_account_by_email(st_desk);
  assert v = u_victim, 'link_staff_account_by_email did not adopt the matching account';

  execute 'reset role';
  select account_link into s from public.staff where id = st_desk and auth_user_id = u_victim;
  assert s = 'adopted', 'an adopted pre-existing account was not labelled adopted (got ' || coalesce(s, 'null') || ')';

  -- step 3: the manager cannot talk the row into looking like a self-link ...
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    update public.staff set account_link = 'self' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager relabelled an adopted row as self';

  failed := false;
  begin
    update public.staff set account_link = 'created' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager relabelled an adopted row as created';

  -- ... nor re-aim a linked row's email at yet another account
  failed := false;
  begin
    update public.staff set email = 'someone-else@psi.test' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager changed the email of a linked row';

  failed := false;
  begin
    update public.staff set email = '  Someone-Else@psi.test ' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager changed the email of a linked row (padded / mixed case)';

  execute 'reset role';
  select count(*) into n from public.staff
  where id = st_desk and email = 'victim@psi.test' and account_link = 'adopted' and auth_user_id = u_victim;
  assert n = 1, 'a refused write still changed the adopted row';

  -- legitimate work still works on the linked row and elsewhere
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  update public.staff set full_name = 'Psi Desk Renamed', phone = '9811111111' where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer rename a linked front-desk row';

  update public.staff set email = upper(email) where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'a case-only email change on a linked row was refused (it is not a change)';

  update public.staff set email = 'typo-fixed@psi.test' where id = st_typo;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer fix the email of an unlinked row';

  -- the holder can change their own email (the login is unchanged)
  update public.staff set email = 'mgr-new@psi.test' where id = st_mgr;
  get diagnostics n = row_count;
  assert n = 1, 'the account holder could not change their own staff email';

  -- 4. the SECURITY DEFINER writers and the service role -----------------------------
  v := public.link_staff_account_by_email(st_free);
  assert v = u_free, 'link_staff_account_by_email did not return the matching account (st_free)';
  execute 'reset role';
  select account_link into s from public.staff where id = st_free and auth_user_id = u_free;
  assert s = 'adopted', 'link_staff_account_by_email did not label st_free adopted';

  -- the service role marks the account it created, guarded by id + user + label
  execute 'set local role service_role';
  update public.staff set account_link = 'created'
  where id = st_free and auth_user_id = u_victim and account_link = 'adopted';
  get diagnostics n = row_count;
  assert n = 0, 'the guarded created-update matched a different auth user';
  update public.staff set account_link = 'created'
  where id = st_free and auth_user_id = u_free and account_link = 'adopted';
  get diagnostics n = row_count;
  assert n = 1, 'the service role could not mark an account created';
  -- and it is not blocked from edits a signed-in client could not make
  update public.staff set email = 'free2@psi.test' where id = st_free;
  get diagnostics n = row_count;
  assert n = 1, 'the service role was blocked from changing a linked row''s email';
  execute 'reset role';
  select account_link into s from public.staff where id = st_free;
  assert s = 'created', 'st_free is not labelled created after the service role marked it';

  -- the invited person claims their own invitation: self
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_invite::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  v := public.link_staff_account();
  assert v = st_invite, 'link_staff_account did not return the invited row';
  execute 'reset role';
  select account_link into s from public.staff where id = st_invite and auth_user_id = u_invite;
  assert s = 'self', 'link_staff_account did not label the claimed invitation self';

  -- an already-linked caller is returned their row and NOT upgraded
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_victim::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  v := public.link_staff_account();
  assert v = st_desk, 'link_staff_account did not return the adopted row for its holder';
  execute 'reset role';
  select account_link into s from public.staff where id = st_desk;
  assert s = 'adopted', 'link_staff_account upgraded an adopted row to ' || coalesce(s, 'null');

  -- onboarding: the founder owns the new org, self
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_founder::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  new_org := public.create_org_with_owner('Psi Onboarding Test', 'Main', 'Founder');
  execute 'reset role';
  select account_link into s from public.staff
  where org_id = new_org and auth_user_id = u_founder and role = 'owner';
  assert s = 'self', 'create_org_with_owner did not label the founder self';

  -- 4b. an invitation claimed by a login that already existed is not 'self' -------------
  -- The manager retargets an unlinked row to the old account's email after
  -- back-dating every timestamp they ARE allowed to write.
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  update public.staff
  set invited_at = '2000-01-01', created_at = '2000-01-01', email = 'old@psi.test'
  where id = st_late;
  get diagnostics n = row_count;
  assert n = 1, 'a manager could no longer retarget an unlinked row''s email';

  -- ...but the clock that decides is not theirs to write
  failed := false;
  begin
    update public.staff set email_attached_at = '2000-01-01' where id = st_late;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager wrote email_attached_at on an update';

  failed := false;
  begin
    insert into public.staff (org_id, email_attached_at, full_name, email, role, branch_ids, status)
    values (org_a, '2000-01-01', 'Psi Backdated', 'backdated@psi.test', 'front_desk', array[br_a1], 'invited');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager inserted a row with email_attached_at set';

  -- the old account opens the console: /auth/link -> link_staff_account()
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_old::text, 'role', 'authenticated'
  )::text, true);
  v := public.link_staff_account();
  assert v = st_late, 'link_staff_account did not claim the row retargeted to the old login';
  execute 'reset role';
  select account_link into s from public.staff where id = st_late and auth_user_id = u_old;
  assert s = 'adopted',
    'a claim by a login older than the email was labelled ' || coalesce(s, 'null') || ', not adopted';

  -- same when the email was on the row from the start (the insert default)
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u_old2::text, 'role', 'authenticated'
  )::text, true);
  execute 'set local role authenticated';
  v := public.link_staff_account();
  assert v = st_back, 'link_staff_account did not claim the row invited at insert';
  execute 'reset role';
  select account_link into s from public.staff where id = st_back and auth_user_id = u_old2;
  assert s = 'adopted',
    'an invitation claimed by an older login was labelled ' || coalesce(s, 'null') || ', not adopted';

  -- the clock: restarts when the email changes, not for case or padding
  update public.staff set email_attached_at = '2000-01-01' where id = st_typo;
  update public.staff set email = '  ' || upper(email) || ' ' where id = st_typo;
  select count(*) into n from public.staff
  where id = st_typo and email_attached_at = '2000-01-01';
  assert n = 1, 'a case / padding change of the email restarted email_attached_at';
  update public.staff set email = 'typo-final@psi.test' where id = st_typo;
  select count(*) into n from public.staff
  where id = st_typo and email_attached_at > now() - interval '1 minute';
  assert n = 1, 'changing the email did not restart email_attached_at';

  -- 4c. member logins are never adopted as staff -------------------------------------
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    perform public.link_staff_account_by_email(st_memb1);
  exception when check_violation then failed := true;
  end;
  assert failed, 'an @members.invalid email was accepted for a staff account';

  failed := false;
  begin
    perform public.link_staff_account_by_email(st_memb2);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a member''s login was adopted as a staff login';

  execute 'reset role';
  select count(*) into n from public.staff
  where id in (st_memb1, st_memb2) and auth_user_id is not null;
  assert n = 0, 'a refused adoption still linked a member login';

  -- 5. as the owner: same lock ---------------------------------------------------------
  perform set_config('request.jwt.claims', owner_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    update public.staff set account_link = 'self' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'an owner wrote account_link';

  failed := false;
  begin
    update public.staff set email = 'owner-moved-it@psi.test' where id = st_desk;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'an owner changed the email of a linked row';

  failed := false;
  begin
    update public.staff set email = 'owner-moved-it@psi.test' where id = st_mgr;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'an owner changed the email of a linked manager';

  update public.staff set email = 'owner-new@psi.test' where id = st_owner;
  get diagnostics n = row_count;
  assert n = 1, 'an owner could not change their own staff email';

  -- 6. the auth user goes away: the link and its label go with it -----------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  delete from auth.users where id = u_victim;
  select count(*) into n from public.staff
  where id = st_desk and auth_user_id is null and account_link is null;
  assert n = 1, 'deleting the auth user left a stale account_link on the row';

  -- and the unlinked row's email is editable again
  perform set_config('request.jwt.claims', mgr_claims, true);
  execute 'set local role authenticated';
  update public.staff set email = 'desk-back@psi.test' where id = st_desk;
  get diagnostics n = row_count;
  assert n = 1, 'the email of a row that lost its link could not be edited';

  -- teardown -------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, new_org);
  delete from auth.users
  where id in (u_owner, u_mgr, u_victim, u_free, u_invite, u_founder, u_old, u_old2, u_member);

  raise notice 'staff account provenance: all assertions passed';
end $$;
