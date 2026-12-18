-- Staff roles & permissions gate (2026-12-10).
--
-- Covers 20261210100000_staff_permissions.sql and its follow-ups: the built-in
-- roles match the base-role ceiling (parity), a custom role narrows a person
-- inside their base role (and the guarded RPCs refuse them), the ceiling
-- cannot be exceeded, people manage only roles below their own, a custom role's
-- level follows its keys (20261217100000), roles never cross tenants,
-- staff.role follows staff.role_id, the Owner role is fixed, and a manager
-- on a custom role without staff.edit cannot add or edit staff or link a
-- colleague's login (link_staff_account_by_email), role names are unique per gym regardless
-- of case, owner-only keys stay with owners, a role without money keys
-- cannot write the money tables directly, the phone / renewal-request / app
-- invite RPCs check their keys, and only an owner changes their own branches.
--
-- Seeds two orgs, drives the real RPCs as real personas, asserts, then removes
-- its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_permissions.sql

do $$
declare
  org_a uuid := 'f1f1f1f1-1111-1111-1111-111111111111';
  org_b uuid := 'f2f2f2f2-2222-2222-2222-222222222222';
  br_a1 uuid := 'f1b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'f1b00000-0000-0000-0000-000000000002';
  br_b1 uuid := 'f2b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'f1000000-0000-0000-0000-00000000000f';
  st_mgr   uuid := 'f1000000-0000-0000-0000-00000000000a';
  st_mgr2  uuid := 'f1000000-0000-0000-0000-00000000000b';
  st_desk  uuid := 'f1000000-0000-0000-0000-00000000000d';
  st_desk2 uuid := 'f1000000-0000-0000-0000-00000000000e';
  st_desk3 uuid := 'f1000000-0000-0000-0000-000000000010';
  st_tr    uuid := 'f1000000-0000-0000-0000-000000000011';
  st_desk4 uuid := 'f1000000-0000-0000-0000-000000000012';
  st_b_owner uuid := 'f2000000-0000-0000-0000-00000000000f';

  persona record;
  v_expected text[];
  v_got text[];
  v_narrow uuid;
  v_mgr_role uuid;
  v_lead_role uuid;
  v_coowner_role uuid;
  v_readonly uuid;
  plan_month uuid;
  m_ok uuid;
  v_sale jsonb;
  v_sys_owner uuid;
  v_sys_desk uuid;
  v_sys_mgr uuid;
  v_combo uuid;
  v_by_mgr uuid;
  v_role_id uuid;
  v_b_sys_desk uuid;
  v_b_sys_mgr uuid;
  v_state text;
  n integer;
  failed boolean;
begin
  -- fixtures (as the owning role, so RLS is bypassed here on purpose) ----------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Phi Fitness', 'phi-fitness-test'),
    (org_b, 'Chi Gyms', 'chi-gyms-test');

  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Phi One'),
    (br_a2, org_a, 'Phi Two'),
    (br_b1, org_b, 'Chi One');

  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'Phi Owner',      'owner@phi.test', 'owner',      '{}',         'active'),
    (st_mgr,   org_a, 'Phi Manager',    'mgr@phi.test',   'manager',    array[br_a1], 'active'),
    (st_mgr2,  org_a, 'Phi Shift Lead', 'lead@phi.test',  'manager',    array[br_a1], 'active'),
    (st_desk,  org_a, 'Phi Desk',       'desk@phi.test',  'front_desk', array[br_a1], 'active'),
    (st_desk2, org_a, 'Phi Desk Two',   'desk2@phi.test', 'front_desk', array[br_a1], 'active'),
    (st_desk3, org_a, 'Phi Desk Three', 'desk3@phi.test', 'front_desk', array[br_a1], 'active'),
    (st_tr,    org_a, 'Phi Trainer',    'tr@phi.test',    'trainer',    array[br_a1], 'active'),
    (st_desk4, org_a, 'Phi Desk Four',  'desk4@phi.test', 'front_desk', array[br_a1], 'active'),
    (st_b_owner, org_b, 'Chi Owner',    'owner@chi.test', 'owner',      array[br_b1], 'active');

  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa)
  values (org_a, 'Monthly', 'time', 30, 250000) returning id into plan_month;
  insert into public.members (org_id, home_branch_id, full_name, phone, created_by)
  values (org_a, br_a1, 'Phi Member', '9830000099', st_owner) returning id into m_ok;

  select id into v_sys_owner from public.staff_roles where org_id = org_a and is_system and base_role = 'owner';
  select id into v_sys_mgr   from public.staff_roles where org_id = org_a and is_system and base_role = 'manager';
  select id into v_sys_desk  from public.staff_roles where org_id = org_a and is_system and base_role = 'front_desk';
  select id into v_b_sys_desk from public.staff_roles where org_id = org_b and is_system and base_role = 'front_desk';
  select id into v_b_sys_mgr  from public.staff_roles where org_id = org_b and is_system and base_role = 'manager';

  -- (a) parity -------------------------------------------------------------------

  -- Every org has its four built-in roles, and every built-in role stays inside
  -- its ceiling. (The full "built-in = ceiling" equality is checked on the
  -- freshly seeded fixture orgs below, not on live orgs: an owner may
  -- legitimately narrow a built-in role through save_staff_role.)
  select count(*) into n from public.orgs o
  where (select count(*) from public.staff_roles r where r.org_id = o.id and r.is_system) <> 4;
  assert n = 0, format('%s orgs do not have exactly four built-in roles', n);

  select count(*) into n
  from public.staff_role_permissions rp
  join public.staff_roles r on r.id = rp.role_id
  join public.permissions p on p.key = rp.permission_key
  where not (r.base_role = any (p.allowed_roles));
  assert n = 0, format('%s role permissions sit above their base role''s ceiling', n);

  select count(*) into n
  from public.staff s
  left join public.staff_roles r on r.id = s.role_id
  where r.id is null or r.org_id <> s.org_id or r.base_role <> s.role;
  assert n = 0, format('%s staff rows have a role_id that does not match staff.role', n);

  -- The seeded built-in roles carry exactly the ceiling.
  select count(*) into n
  from public.staff_roles r
  where r.org_id in (org_a, org_b) and r.is_system
    and exists (
      (select p.key from public.permissions p where r.base_role = any (p.allowed_roles)
         and not (r.base_role = 'front_desk' and p.key = 'trainer_sessions.view')
       except
       select rp.permission_key from public.staff_role_permissions rp where rp.role_id = r.id)
      union all
      (select rp.permission_key from public.staff_role_permissions rp where rp.role_id = r.id
       except
       select p.key from public.permissions p where r.base_role = any (p.allowed_roles)
         and not (r.base_role = 'front_desk' and p.key = 'trainer_sessions.view'))
    );
  assert n = 0, format('%s seeded built-in roles differ from their ceiling', n);

  -- get_my_permissions as each built-in persona equals the ceiling.
  for persona in
    select * from (values
      (st_owner, 'owner'::public.staff_role, '{}'::uuid[]),
      (st_mgr,   'manager'::public.staff_role, array[br_a1]),
      (st_desk,  'front_desk'::public.staff_role, array[br_a1]),
      (st_tr,    'trainer'::public.staff_role, array[br_a1])
    ) as t(sid, srole, sbranches)
  loop
    select coalesce(array_agg(p.key order by p.key), '{}') into v_expected
    from public.permissions p where persona.srole = any (p.allowed_roles)
      and not (persona.srole = 'front_desk' and p.key = 'trainer_sessions.view');

    perform set_config('request.jwt.claims', json_build_object(
      'sub', gen_random_uuid()::text, 'role', 'authenticated',
      'org_id', org_a::text, 'staff_id', persona.sid::text,
      'staff_role', persona.srole::text, 'branch_ids', to_json(persona.sbranches)
    )::text, true);
    execute 'set local role authenticated';

    v_got := public.get_my_permissions();

    execute 'reset role';
    assert v_got = v_expected,
      format('%s permissions %s differ from the ceiling %s', persona.srole, v_got, v_expected);
  end loop;

  -- persona: org A owner -----------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  -- (b) narrowing: a front desk role without payments.collect ----------------------
  v_narrow := public.save_staff_role(
    null, 'Desk, no cash', 'Front desk who cannot take money', 'teal', 'front_desk',
    array(select p.key from public.permissions p
          where 'front_desk' = any (p.allowed_roles) and p.key <> 'payments.collect')
  );
  select count(*) into n from public.staff_role_permissions where role_id = v_narrow and permission_key = 'payments.collect';
  assert n = 0, 'the narrowed role still carries payments.collect';

  update public.staff set role_id = v_narrow where id = st_desk2;
  select count(*) into n from public.staff
  where id = st_desk2 and role_id = v_narrow and role = 'front_desk'::public.staff_role;
  assert n = 1, 'the owner could not put a front desk on the narrowed role';

  -- (c) ceiling ----------------------------------------------------------------------
  failed := false;
  begin
    perform public.save_staff_role(v_sys_desk, 'Front desk', null, 'green', null, array['reports.view']);
  exception when check_violation then failed := true;
  end;
  assert failed, 'the built-in front desk role took reports.view';

  -- (q) a custom role's level follows its keys, and its people follow the role
  v_combo := public.save_staff_role(null, 'Desk and trainer', null, 'violet', null,
    array['members.view', 'payments.collect', 'trainer_sessions.view', 'pt.view']);
  select count(*) into n from public.staff_roles where id = v_combo and base_role = 'front_desk';
  assert n = 1, 'desk + trainer keys did not give a front desk level role';
  update public.staff set role_id = v_combo where id = st_tr;
  perform public.save_staff_role(v_combo, 'Desk and trainer', null, 'violet', null,
    array['members.view', 'reports.view']);
  select count(*) into n from public.staff where id = st_tr and role_id = v_combo and role = 'manager';
  assert n = 1, 'raising a role''s level did not take its people along';
  perform public.save_staff_role(v_combo, 'Desk and trainer', null, 'violet', null,
    array['trainer_sessions.view', 'pt.view']);
  select count(*) into n from public.staff where id = st_tr and role_id = v_combo and role = 'trainer';
  assert n = 1, 'lowering a role''s level did not take its people along';
  perform public.save_staff_role(v_combo, 'Desk and trainer', null, 'violet', null,
    array['members.view', 'payments.collect', 'trainer_sessions.view', 'pt.view']);

  failed := false;
  begin
    insert into public.staff_role_permissions (role_id, permission_key) values (v_narrow, 'reports.view');
  exception when check_violation then failed := true;
  end;
  assert failed, 'a direct insert put reports.view on a front desk role';

  -- (d) built-in roles: kept name, cannot be deleted ------------------------------------
  failed := false;
  begin
    update public.staff_roles set name = 'Receptionist' where id = v_sys_desk;
  exception when check_violation then failed := true;
  end;
  assert failed, 'a built-in role was renamed';

  delete from public.staff_roles where id = v_sys_desk;
  select count(*) into n from public.staff_roles where id = v_sys_desk;
  assert n = 1, 'the owner deleted a built-in role';

  -- (e) cross-tenant ------------------------------------------------------------------
  select count(*) into n from public.staff_roles where org_id = org_b;
  assert n = 0, format('org A owner saw %s of org B''s roles', n);

  select count(*) into n from public.staff_role_permissions where role_id = v_b_sys_desk;
  assert n = 0, 'org A owner saw org B''s role permissions';

  update public.staff_roles set description = 'hijacked' where org_id = org_b;
  delete from public.staff_role_permissions where role_id = v_b_sys_desk;

  failed := false;
  begin
    perform public.save_staff_role(v_b_sys_desk, 'Front desk', 'hijacked', 'red', 'front_desk', '{}');
  exception when no_data_found then failed := true;
  end;
  assert failed, 'save_staff_role edited org B''s role';

  failed := false;
  begin
    insert into public.staff_role_permissions (role_id, permission_key) values (v_b_sys_mgr, 'reports.view');
  exception when insufficient_privilege or check_violation then failed := true;
  end;
  assert failed, 'org A owner granted a permission on org B''s role';

  failed := false;
  begin
    update public.staff set role_id = v_b_sys_mgr where id = st_desk;
  exception when check_violation then failed := true;
  end;
  assert failed, 'org A staff was put on org B''s role';

  -- (f) sync: a manager-based custom role makes staff.role manager -----------------------
  v_mgr_role := public.save_staff_role(
    null, 'Assistant manager', null, 'blue', 'manager', array['members.view', 'reports.view']
  );
  update public.staff set role_id = v_mgr_role where id = st_desk3;
  select count(*) into n from public.staff
  where id = st_desk3 and role_id = v_mgr_role and role = 'manager'::public.staff_role;
  assert n = 1, 'putting staff on a manager-based role did not make them a manager';

  -- owner-only keys never go into a custom role, nor may one sit at owner level
  v_state := null;
  begin
    perform public.save_staff_role(null, 'Co-owner', null, 'red', null, array['settings.fees']);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '23514', format('a custom role took an owner-only key (%s)', v_state);

  v_state := null;
  begin
    insert into public.staff_roles (org_id, name, base_role) values (org_a, 'Co-owner', 'owner');
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('an owner-level custom role was created (%s)', v_state);

  -- ...but one made before that rule (service position) still has to behave:
  -- it is the fixture for the self-change, manager-ceiling and (j) cases.
  execute 'reset role';
  insert into public.staff_roles (org_id, name, base_role, is_system)
  values (org_a, 'Co-owner', 'owner', false) returning id into v_coowner_role;
  insert into public.staff_role_permissions (role_id, permission_key)
  values (v_coowner_role, 'members.view');
  execute 'set local role authenticated';

  -- nobody changes their own role
  failed := false;
  begin
    update public.staff set role_id = v_coowner_role where id = st_owner;
  exception when check_violation then failed := true;
  end;
  assert failed, 'the owner changed their own role';

  -- (h) prep: a manager role without staff.edit, for the shift lead
  v_lead_role := public.save_staff_role(
    null, 'Shift lead', null, 'amber', 'manager',
    array(select p.key from public.permissions p
          where 'manager' = any (p.allowed_roles) and p.key not in ('staff.edit', 'phone.reply', 'payments.refund'))
  );
  update public.staff set role_id = v_lead_role where id = st_mgr2;

  -- (l)/(o) prep: a front desk role with no money keys, no members.edit, no app invites
  v_readonly := public.save_staff_role(
    null, 'Desk, read only', null, 'slate', 'front_desk',
    array(select p.key from public.permissions p
          where 'front_desk' = any (p.allowed_roles)
            and p.key not in ('payments.collect', 'payments.refund', 'payments.reverse',
                              'memberships.freeze', 'memberships.cancel', 'memberships.adjust',
                              'members.edit', 'members.app_invite'))
  );
  update public.staff set role_id = v_readonly where id = st_desk4;

  -- persona: org A front desk on the narrowed role ---------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk2::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  assert not public.has_permission('payments.collect'), 'the narrowed desk still has payments.collect';
  assert public.has_permission('payments.refund'), 'the narrowed desk lost payments.refund';

  v_state := null;
  begin
    perform public.record_payment(gen_random_uuid(), 100);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('record_payment as the narrowed desk gave %s, not 42501', v_state);

  v_state := null;
  begin
    perform public.renew_membership(gen_random_uuid(), gen_random_uuid(), br_a1);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('renew_membership as the narrowed desk gave %s, not 42501', v_state);

  -- (i) a staff member cannot null their own role_id (back to the wider built-in role)
  failed := false;
  begin
    update public.staff set role_id = null where id = st_desk2;
  exception when others then failed := true;
  end;
  assert failed, 'a staff member nulled their own role_id';

  -- (d) front desk cannot manage roles
  failed := false;
  begin
    perform public.save_staff_role(null, 'Desk rogue', null, 'slate', 'front_desk', '{}');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk called save_staff_role';

  failed := false;
  begin
    insert into public.staff_roles (org_id, name, base_role) values (org_a, 'Desk rogue', 'front_desk');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk inserted a role';

  -- persona: org A front desk on the built-in role (the guard lets them through) -------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  v_state := null;
  begin
    perform public.record_payment(gen_random_uuid(), 100);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = 'P0002', format('record_payment as built-in front desk gave %s, not P0002 (invoice not found)', v_state);

  -- (l) the built-in front desk still sells and takes money through the RPCs
  v_sale := public.renew_membership(m_ok, plan_month, br_a1);
  perform public.record_payment((v_sale ->> 'invoice_id')::uuid, 100000);
  select count(*) into n from public.payments
  where invoice_id = (v_sale ->> 'invoice_id')::uuid and amount_paisa = 100000;
  assert n = 1, 'the built-in front desk could not record a payment';

  -- (o) a desk holding members.edit gets past the guard (the request does not exist)
  v_state := null;
  begin
    perform public.handle_renewal_request(gen_random_uuid(), 'done');
  exception when others then v_state := sqlstate;
  end;
  assert v_state is distinct from '42501', 'handle_renewal_request refused the built-in front desk';

  -- persona: org A front desk on "Desk, read only" -----------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk4::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  -- (l) no money key: direct writes to the money tables are refused
  v_state := null;
  begin
    insert into public.payments (org_id, branch_id, member_id, membership_id, invoice_id,
                                 kind, amount_paisa, method, collected_by)
    values (org_a, br_a1, m_ok, (v_sale ->> 'membership_id')::uuid, (v_sale ->> 'invoice_id')::uuid,
            'payment', 1000, 'cash', st_desk4);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a desk with no money keys inserted a payment (%s)', v_state);

  update public.memberships set notes = 'read only desk' where id = (v_sale ->> 'membership_id')::uuid;
  select count(*) into n from public.memberships
  where id = (v_sale ->> 'membership_id')::uuid and notes = 'read only desk';
  assert n = 0, 'a desk with no money keys updated a membership';

  -- (o) no members.edit / members.app_invite: the RPCs refuse
  v_state := null;
  begin
    perform public.handle_renewal_request(gen_random_uuid(), 'done');
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('handle_renewal_request without members.edit gave %s', v_state);

  v_state := null;
  begin
    perform public.invite_member_to_app(m_ok, 'sms', 'page', null);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('invite_member_to_app without members.app_invite gave %s', v_state);

  -- persona: org A manager (built-in) --------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  -- (d) a manager manages the roles below their own...
  perform public.save_staff_role(v_narrow, 'Desk, no cash', 'manager edit', 'teal', null,
    array['members.view', 'payments.refund']);
  select count(*) into n from public.staff_roles where id = v_narrow and description = 'manager edit';
  assert n = 1, 'a manager could not edit a front desk level role';
  v_by_mgr := public.save_staff_role(null, 'By manager', null, 'slate', null, array['checkin.view']);
  perform public.save_staff_role(v_sys_desk, 'Front desk', 'Desk', 'green', null,
    array(select permission_key from public.staff_role_permissions where role_id = v_sys_desk));
  delete from public.staff_roles where id = v_by_mgr;
  select count(*) into n from public.staff_roles where id = v_by_mgr;
  assert n = 0, 'a manager could not delete a role below their own';

  -- ...but does not delete one that still has people on it (st_desk2 is there)
  v_state := null;
  begin
    delete from public.staff_roles where id = v_narrow;
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager deleted a role in use (%s)', v_state);

  -- ...nor edit one held by someone at a branch they do not run
  execute 'reset role';
  update public.staff set branch_ids = array[br_a2] where id = st_desk2;
  execute 'set local role authenticated';
  v_state := null;
  begin
    perform public.save_staff_role(v_narrow, 'Desk, no cash', 'elsewhere', 'teal', null, array['members.view']);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager edited a role used at another branch (%s)', v_state);
  update public.staff_roles set description = 'elsewhere' where id = v_narrow;
  delete from public.staff_role_permissions where role_id = v_narrow;
  select count(*) into n from public.staff_roles r
  where r.id = v_narrow and r.description = 'manager edit'
    and exists (select 1 from public.staff_role_permissions rp where rp.role_id = r.id);
  assert n = 1, 'a manager wrote a role used at another branch';
  execute 'reset role';
  update public.staff set branch_ids = array[br_a1] where id = st_desk2;
  execute 'set local role authenticated';

  -- ...and nothing at or above it, through the RPC or the tables
  foreach v_role_id in array array[v_mgr_role, v_sys_mgr, v_sys_owner] loop
    v_state := null;
    begin
      perform public.save_staff_role(v_role_id, 'Rogue', null, 'slate', null, array['checkin.view']);
    exception when others then v_state := sqlstate;
    end;
    assert v_state = '42501', format('a manager edited a role at or above their own (%s)', v_state);

    update public.staff_roles set description = 'rogue' where id = v_role_id;
    delete from public.staff_role_permissions where role_id = v_role_id;
    delete from public.staff_roles where id = v_role_id;
    select count(*) into n from public.staff_roles r
    where r.id = v_role_id and r.description is distinct from 'rogue'
      and exists (select 1 from public.staff_role_permissions rp where rp.role_id = r.id);
    assert n = 1, 'a manager wrote a role at or above their own';
  end loop;

  v_state := null;
  begin
    perform public.save_staff_role(v_narrow, 'Desk, no cash', null, 'teal', null, array['reports.view']);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager raised a role to manager level (%s)', v_state);

  v_state := null;
  begin
    update public.staff_roles set base_role = 'manager' where id = v_narrow;
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager raised a role''s level directly (%s)', v_state);

  -- (f) a manager cannot put someone on an owner-based role
  failed := false;
  begin
    update public.staff set role_id = v_coowner_role where id = st_tr;
  exception when insufficient_privilege or check_violation then failed := true;
  end;
  select count(*) into n from public.staff where id = st_tr and role = 'front_desk'::public.staff_role;
  assert n = 1, 'a manager made a trainer an owner';

  -- (n) a manager cannot change their own branches
  v_state := null;
  begin
    update public.staff set branch_ids = '{}' where id = st_mgr;
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager changed their own branches (%s)', v_state);

  -- the built-in manager (with staff.edit) can still add staff
  insert into public.staff (org_id, full_name, email, role, branch_ids, status)
  values (org_a, 'Phi New Trainer', 'new@phi.test', 'trainer', array[br_a1], 'active');

  -- (p) ...and gets past the link guard (no login has the trainer's email, so
  -- nothing is linked)
  v_state := null;
  begin
    perform public.link_staff_account_by_email(st_tr);
  exception when others then v_state := sqlstate;
  end;
  assert v_state is null, format('link_staff_account_by_email refused the built-in manager (%s)', v_state);

  -- persona: org A shift lead (manager base, no staff.edit) ------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr2::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  assert not public.has_permission('staff.edit'), 'the shift lead has staff.edit';
  assert public.has_permission('staff.view'), 'the shift lead lost staff.view';

  -- (r) they can only add permissions they hold; ones already there survive a save
  v_state := null;
  begin
    perform public.save_staff_role(null, 'Refunder', null, 'slate', null, array['payments.refund']);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('a manager gave a permission they lack (%s)', v_state);
  perform public.save_staff_role(v_narrow, 'Desk, no cash', null, 'teal', null,
    array['members.view', 'members.edit', 'payments.refund']);

  -- (p) no staff.edit: cannot link a colleague's login either
  v_state := null;
  begin
    perform public.link_staff_account_by_email(st_tr);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('link_staff_account_by_email without staff.edit gave %s, not 42501', v_state);

  -- (m) phone.view without phone.reply: reads work, sending is refused
  perform public.phone_unread_counts();

  v_state := null;
  begin
    perform public.phone_send('9800000000', 'hello');
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('phone_send without phone.reply gave %s', v_state);

  -- (h) no staff.edit: cannot add staff or change another's status, branches or role
  failed := false;
  begin
    insert into public.staff (org_id, full_name, email, role, branch_ids, status)
    values (org_a, 'Phi Rogue', 'rogue@phi.test', 'trainer', array[br_a1], 'active');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager without staff.edit added staff';

  failed := false;
  begin
    update public.staff set status = 'inactive' where id = st_tr;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager without staff.edit deactivated staff';

  failed := false;
  begin
    update public.staff set branch_ids = array[br_a1, br_a1] where id = st_tr;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager without staff.edit changed branches';

  failed := false;
  begin
    update public.staff set role_id = v_sys_desk where id = st_tr;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager without staff.edit changed a role';

  -- (i) nor null their own role_id
  failed := false;
  begin
    update public.staff set role_id = null where id = st_mgr2;
  exception when others then failed := true;
  end;
  assert failed, 'the shift lead nulled their own role_id';

  select count(*) into n from public.staff
  where id = st_tr and status = 'active'::public.staff_status and role_id = v_combo;
  assert n = 1, 'the trainer row changed under a manager without staff.edit';

  -- (f) last-owner guard still holds (no staff JWT: service position) -----------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);

  failed := false;
  begin
    update public.staff set role_id = v_b_sys_mgr where id = st_b_owner;
  exception when check_violation then failed := true;
  end;
  assert failed, 'the last owner of org B was demoted through role_id';

  -- (d) a built-in role cannot be deleted, even with RLS out of the way
  failed := false;
  begin
    delete from public.staff_roles where id = v_b_sys_desk;
  exception when check_violation then failed := true;
  end;
  assert failed, 'a built-in role was deleted';

  -- org B roles survived org A's owner
  select count(*) into n from public.staff_roles where org_id = org_b and description = 'hijacked';
  assert n = 0, 'org A owner edited org B''s roles';
  select count(*) into n from public.staff_role_permissions where role_id = v_b_sys_desk;
  assert n > 0, 'org A owner removed org B''s role permissions';

  -- the owner-level role is only a fixture; the owner may not touch that level
  delete from public.staff_roles where id = v_coowner_role;

  -- persona: org A owner again -----------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  -- (n) an owner's own branch edit is not refused (validate_staff_branches
  -- then normalises an owner's branch_ids back to '{}': owners are org-wide)
  v_state := null;
  begin
    update public.staff set branch_ids = array[br_a1] where id = st_owner;
  exception when others then v_state := sqlstate;
  end;
  assert v_state is null, format('the owner was refused their own branch edit (%s)', v_state);

  -- (f) deleting a custom role drops its people back to the built-in role
  delete from public.staff_roles where id = v_narrow;
  select count(*) into n from public.staff_roles where id = v_narrow;
  assert n = 0, 'the owner could not delete a custom role';
  select count(*) into n from public.staff
  where id = st_desk2 and role_id = v_sys_desk and role = 'front_desk'::public.staff_role;
  assert n = 1, 'staff on a deleted role did not fall back to the built-in role';

  -- (k) role names are unique per gym regardless of case
  failed := false;
  begin
    perform public.save_staff_role(null, '  assistant MANAGER ', null, 'blue', 'manager', '{}');
  exception when unique_violation then failed := true;
  end;
  assert failed, 'a role name differing only by case was accepted';

  -- (g) the Owner role is fixed, even for an owner
  v_state := null;
  begin
    perform public.save_staff_role(v_sys_owner, 'Owner', null, 'red', null, array['members.view']);
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('the owner edited the Owner role (%s)', v_state);
  delete from public.staff_role_permissions where role_id = v_sys_owner;
  assert public.has_permission('reports.view'), 'the owner emptied the Owner role';

  execute 'reset role';

  -- persona: the narrowed desk, after the role was deleted ---------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk2::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  v_got := public.get_my_permissions();
  execute 'reset role';

  select coalesce(array_agg(p.key order by p.key), '{}') into v_expected
  from public.permissions p where 'front_desk' = any (p.allowed_roles) and p.key <> 'trainer_sessions.view';
  assert v_got = v_expected, 'after its role was deleted the desk did not get the built-in front desk set';

  -- (s) trash: soft delete first, hard delete only from the trash -------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  v_state := null;
  begin
    delete from public.staff where id = st_desk2;
  exception when others then v_state := sqlstate;
  end;
  select count(*) into n from public.staff where id = st_desk2;
  assert n = 1, format('a staff row was deleted without the trash (%s)', v_state);

  update public.staff set deleted_at = now() where id = st_desk2;
  select count(*) into n from public.staff
  where id = st_desk2 and status = 'inactive'::public.staff_status and deleted_by = st_owner;
  assert n = 1, 'trash did not force inactive and record who did it';

  v_state := null;
  begin
    update public.staff set status = 'active' where id = st_desk2;
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '23514', format('a trashed person was reactivated (%s)', v_state);

  v_state := null;
  begin
    update public.staff set deleted_at = now() where id = st_owner;
  exception when others then v_state := sqlstate;
  end;
  assert v_state = '42501', format('the owner trashed themselves (%s)', v_state);

  update public.staff set deleted_at = null where id = st_desk2;
  select count(*) into n from public.staff
  where id = st_desk2 and status = 'inactive'::public.staff_status and deleted_by is null;
  assert n = 1, 'restore did not come back as deactivated';

  execute 'reset role';

  -- a manager cannot trash a peer manager by writing deleted_at alone
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  v_state := null;
  begin
    update public.staff set deleted_at = now() where id = st_mgr2;
  exception when others then v_state := sqlstate;
  end;
  execute 'reset role';
  select count(*) into n from public.staff where id = st_mgr2 and deleted_at is null;
  assert n = 1, format('a manager trashed a peer manager (%s)', v_state);

  -- teardown -------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);

  -- (k) the same name in another gym is fine
  insert into public.staff_roles (org_id, name, base_role) values (org_b, 'Assistant Manager', 'manager');

  delete from public.orgs where id in (org_a, org_b);

  raise notice 'staff permissions: all assertions passed';
end $$;
