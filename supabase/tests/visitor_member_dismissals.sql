-- Gate for "Not the same person" (2026-12-18, 20261218130000_visitor_member_dismissals.sql):
-- a dismissed visitor <-> member pair leaves visitor_member_matches, per pair
-- (the same visitor still shows a second member on that number); only staff
-- with visitors.manage may dismiss; a second call is a no-op with one audit
-- entry; the table is written only through the RPC; nothing crosses tenants;
-- and deleting either side takes the dismissal with it.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/visitor_member_dismissals.sql

do $$
declare
  org_a uuid := 'e7e7e7e7-1111-1111-1111-111111111111';
  org_b uuid := 'e8e8e8e8-2222-2222-2222-222222222222';
  br_a1 uuid := 'e7b10000-0000-0000-0000-000000000001';
  br_b1 uuid := 'e8b10000-0000-0000-0000-000000000001';

  st_a_owner   uuid := 'e7c00000-0000-0000-0000-00000000000f';
  st_a_desk    uuid := 'e7c00000-0000-0000-0000-0000000000cd';
  st_a_trainer uuid := 'e7c00000-0000-0000-0000-0000000000ab';
  st_b_owner   uuid := 'e8c00000-0000-0000-0000-00000000000f';

  visitor_1 uuid;
  visitor_2 uuid;
  member_1 uuid;
  member_2 uuid;
  member_b uuid;
  res jsonb;
  n integer;
  picked uuid;
  failed boolean;
begin
  -- fixtures (as the owning role, so RLS is bypassed here on purpose) ----------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Sigma Fitness', 'sigma-fitness-test'),
    (org_b, 'Tau Fitness',   'tau-fitness-test');

  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Sigma One'),
    (br_b1, org_b, 'Tau One');

  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_a_owner,   org_a, 'Sigma Owner',   'owner@sigma.test',   'owner',      '{}',         'active'),
    (st_a_desk,    org_a, 'Sigma Desk',    'desk@sigma.test',    'front_desk', array[br_a1], 'active'),
    (st_a_trainer, org_a, 'Sigma Trainer', 'trainer@sigma.test', 'trainer',    array[br_a1], 'active'),
    (st_b_owner,   org_b, 'Tau Owner',     'owner@tau.test',     'owner',      '{}',         'active');

  -- One family number written two ways: two members, one normalised number.
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Ram Shah', '9841500001') returning id into member_1;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Sita Shah', '+9779841500001') returning id into member_2;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_b, br_b1, 'Ram Shah', '9841500001') returning id into member_b;

  insert into public.visitors (org_id, branch_id, full_name, phone, created_by)
    values (org_a, br_a1, 'Ram Shah', '9841500001', st_a_desk) returning id into visitor_1;
  insert into public.visitors (org_id, branch_id, full_name, phone, created_by)
    values (org_a, br_a1, 'Hari Shah', '9841500001', st_a_desk) returning id into visitor_2;

  -- persona: org A front desk -------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  select m.member_id into picked from public.visitor_member_matches() m where m.visitor_id = visitor_1;
  assert picked = member_1, format('visitor_1 should first match Ram (member_1), got %s', picked);

  res := public.dismiss_visitor_member_match(visitor_1, member_1);
  assert (res ->> 'dismissed')::boolean, format('first dismiss reported %s', res);

  -- a double click: no error, nothing new
  res := public.dismiss_visitor_member_match(visitor_1, member_1);
  assert not (res ->> 'dismissed')::boolean, format('second dismiss reported %s', res);

  -- per pair: the same visitor now shows the other member on that number
  select m.member_id into picked from public.visitor_member_matches() m where m.visitor_id = visitor_1;
  assert picked = member_2, format('after dismissing member_1, visitor_1 matched %s', picked);

  -- and another visitor on the same number is untouched
  select count(*) into n from public.visitor_member_matches() m where m.visitor_id = visitor_2;
  assert n = 1, format('visitor_2 lost its match: %s', n);

  res := public.dismiss_visitor_member_match(visitor_1, member_2);
  select count(*) into n from public.visitor_member_matches() m where m.visitor_id = visitor_1;
  assert n = 0, format('visitor_1 still matched after both pairs were dismissed: %s', n);

  select count(*) into n from public.visitor_member_dismissals;
  assert n = 2, format('desk should read 2 dismissals, read %s', n);

  -- dismissed_by is the caller
  select count(*) into n from public.visitor_member_dismissals
   where visitor_id = visitor_1 and dismissed_by = st_a_desk and org_id = org_a;
  assert n = 2, 'dismissed_by / org_id not recorded';

  -- writes go through the RPC only
  failed := false;
  begin
    insert into public.visitor_member_dismissals (visitor_id, member_id, org_id)
    values (visitor_2, member_1, org_a);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'the desk wrote a dismissal directly';

  failed := false;
  begin
    delete from public.visitor_member_dismissals where visitor_id = visitor_1;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'the desk deleted a dismissal directly';

  -- unknown ids
  failed := false;
  begin
    perform public.dismiss_visitor_member_match(gen_random_uuid(), member_1);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'an unknown visitor was dismissed';

  -- persona: org A trainer (visitors.view, not visitors.manage) ---------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_trainer::text,
    'staff_role', 'trainer', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    perform public.dismiss_visitor_member_match(visitor_2, member_1);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a trainer dismissed a match';

  -- persona: org A owner, pairing across tenants -------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    perform public.dismiss_visitor_member_match(visitor_2, member_b);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'an org A visitor was paired with an org B member';

  -- persona: org B owner -------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  select count(*) into n from public.visitor_member_dismissals;
  assert n = 0, format('org B owner read %s org A dismissals', n);

  failed := false;
  begin
    perform public.dismiss_visitor_member_match(visitor_2, member_1);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'org B owner dismissed an org A match';

  -- persona: a member's token (it carries org_id too) --------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'member_id', member_1::text
  )::text, true);
  execute 'set local role authenticated';

  select count(*) into n from public.visitor_member_dismissals;
  assert n = 0, format('a member read %s dismissals', n);

  failed := false;
  begin
    perform public.dismiss_visitor_member_match(visitor_2, member_1);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a member token dismissed a match';

  -- as the owning role: audit, org consistency, cascades -----------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);

  select count(*) into n from public.audit_log
   where org_id = org_a and entity = 'visitor_member_dismissals'
     and entity_id = visitor_1::text and actor_staff_id = st_a_desk;
  assert n = 2, format('expected 2 audit entries (one per pair, none for the repeat), got %s', n);

  -- even bypassing the RPC, a row cannot mix orgs
  failed := false;
  begin
    insert into public.visitor_member_dismissals (visitor_id, member_id, org_id)
    values (visitor_2, member_b, org_a);
  exception when foreign_key_violation then failed := true;
  end;
  assert failed, 'a dismissal mixed an org A visitor with an org B member';

  delete from public.members where id = member_2;
  select count(*) into n from public.visitor_member_dismissals where member_id = member_2;
  assert n = 0, 'deleting the member left its dismissal behind';

  delete from public.visitors where id = visitor_1;
  select count(*) into n from public.visitor_member_dismissals;
  assert n = 0, format('deleting the visitor left %s dismissals behind', n);

  -- teardown -------------------------------------------------------------------
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'visitor_member_dismissals: all assertions passed';
end $$;
