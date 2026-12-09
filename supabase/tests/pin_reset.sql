-- Forgot PIN / PIN reset (2026-12-09). A signed-out member asks for a new app
-- PIN through the pin-reset Edge Function (public_pin_reset_request, service
-- role). The desk sees a pending pin_reset_requests row and either texts a new
-- PIN (send_member_pin_sms) or hands one over (set_member_pin); the owner can
-- turn on auto-send (orgs.settings.pin_reset_auto_sms). The PIN never stays
-- readable: staff cannot see a pin_reset message until it is final, and the
-- final body has the PIN replaced with ******.
--
-- Seeds two orgs, drives the RPCs as the Edge Function and as staff, asserts,
-- then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/pin_reset.sql

do $$
declare
  org_a uuid := 'e1e1e1e1-1111-1111-1111-111111111111';
  org_b uuid := 'e2e2e2e2-2222-2222-2222-222222222222';
  br_a1 uuid := 'e1b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'e1b00000-0000-0000-0000-000000000002';
  br_b1 uuid := 'e2b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'e1000000-0000-0000-0000-00000000000f';
  st_mgr   uuid := 'e1000000-0000-0000-0000-00000000000e';
  st_desk  uuid := 'e1000000-0000-0000-0000-00000000000d';
  st_desk2 uuid := 'e1000000-0000-0000-0000-00000000000c';
  st_tr    uuid := 'e1000000-0000-0000-0000-000000000011';
  m1 uuid;  -- org A, branch 1, phone 9841100001
  m2 uuid;  -- org A, branch 2, phone 9841100002
  m3 uuid;  -- org A, branch 1, bad phone
  mb uuid;  -- org B
  n integer;
  failed boolean;
  r jsonb;
  r2 jsonb;
  req public.pin_reset_requests%rowtype;
  body text;
  pin text;
  msg_id uuid;
begin
  -- fixtures ------------------------------------------------------------------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Rho Fitness', 'rho-reset-test'),
    (org_b, 'Sigma Gyms',  'sigma-reset-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Rho One'), (br_a2, org_a, 'Rho Two'), (br_b1, org_b, 'Sigma One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'R Owner', 'owner@rho-reset.test', 'owner',      '{}',         'active'),
    (st_mgr,   org_a, 'R Mgr',   'mgr@rho-reset.test',   'manager',    array[br_a1], 'active'),
    (st_desk,  org_a, 'R Desk',  'desk@rho-reset.test',  'front_desk', array[br_a1], 'active'),
    (st_desk2, org_a, 'R Desk2', 'desk2@rho-reset.test', 'front_desk', array[br_a2], 'active'),
    (st_tr,    org_a, 'R Coach', 'coach@rho-reset.test', 'trainer',    array[br_a1], 'active');
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Reset One', '9841100001') returning id into m1;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a2, 'Reset Two', '9841100002') returning id into m2;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Reset Three', '12345') returning id into m3;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_b, br_b1, 'Sigma One', '9841100001') returning id into mb;

  -- Task 1: the table -----------------------------------------------------------
  insert into public.pin_reset_requests (org_id, member_id) values (org_a, m1), (org_a, m2), (org_b, mb);

  failed := false;
  begin
    insert into public.pin_reset_requests (org_id, member_id) values (org_a, m1);
  exception when unique_violation then failed := true;
  end;
  assert failed, 'two pending requests for one member';

  -- desk of branch 1 sees only the branch-1 member
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.pin_reset_requests;
  assert n = 1, format('desk of branch 1 sees %s requests', n);
  select count(*) into n from public.pin_reset_requests where member_id = m1;
  assert n = 1, 'desk of branch 1 does not see its member';
  failed := false;
  begin
    insert into public.pin_reset_requests (org_id, member_id) values (org_a, m3);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'staff could insert a request directly';
  execute 'reset role';

  -- the owner sees every branch of its own org, not the other org
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.pin_reset_requests;
  assert n = 2, format('owner sees %s requests', n);
  execute 'reset role';

  execute 'set local role anon';
  select count(*) into n from public.pin_reset_requests;
  assert n = 0, 'anon reads requests';
  execute 'reset role';

  delete from public.pin_reset_requests where org_id in (org_a, org_b);

  -- TASK2_TESTS

  -- cleanup -------------------------------------------------------------------
  delete from public.orgs where id in (org_a, org_b);
  raise notice 'pin_reset: all assertions passed';
end;
$$;
