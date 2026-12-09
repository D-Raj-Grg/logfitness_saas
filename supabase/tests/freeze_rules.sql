-- Freeze as a plan perk (2026-12-09).
--
-- The allowance is copied from the plan at sale and cannot change after; a
-- plan with 0 freeze days cannot be frozen; a freeze is at most
-- min(7, freeze_days); a membership freezes once (a 0-day same-day mistake
-- does not count, a pre-history frozen_days does); a renewal queued behind a
-- frozen membership moves with it on staff unfreeze and on the sweep; the
-- owner switch and member_overview.freeze_available agree; another gym cannot
-- freeze or read the allowance.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/freeze_rules.sql

do $$
declare
  org_a uuid := 'f1f1f1f1-1111-1111-1111-111111111111';
  org_b uuid := 'f2f2f2f2-2222-2222-2222-222222222222';
  br_a uuid := 'f1b00000-0000-0000-0000-000000000001';
  br_b uuid := 'f2b00000-0000-0000-0000-000000000001';
  st_desk uuid := 'f1000000-0000-0000-0000-00000000000d';
  st_owner uuid := 'f1000000-0000-0000-0000-00000000000f';
  st_b uuid := 'f2000000-0000-0000-0000-00000000000f';
  plan_none uuid;
  plan_three uuid;
  plan_q uuid;
  m1 uuid;
  m2 uuid;
  m3 uuid;
  ms_none uuid;
  ms_three uuid;
  ms_q uuid;
  ms_up uuid;
  r jsonb;
  t date;
  d1 date;
  d2 date;
  n integer;
  failed boolean;
  msg text;
begin
  insert into public.orgs (id, name, slug) values
    (org_a, 'Freeze Gym A', 'freeze-gym-a-test'),
    (org_b, 'Freeze Gym B', 'freeze-gym-b-test');
  insert into public.branches (id, org_id, name) values
    (br_a, org_a, 'A Main'),
    (br_b, org_b, 'B Main');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_desk,  org_a, 'A Desk',  'desk@freeze-a.test',  'front_desk', array[br_a], 'active'),
    (st_owner, org_a, 'A Owner', 'owner@freeze-a.test', 'owner',      '{}',        'active'),
    (st_b,     org_b, 'B Owner', 'owner@freeze-b.test', 'owner',      '{}',        'active');

  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, freeze_days)
  values (org_a, 'Monthly', 'time', 30, 100000, 0) returning id into plan_none;
  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, freeze_days)
  values (org_a, 'Six weeks', 'time', 42, 150000, 3) returning id into plan_three;
  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, freeze_days)
  values (org_a, 'Quarterly', 'time', 90, 300000, 7) returning id into plan_q;

  failed := false;
  begin
    insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, freeze_days)
    values (org_a, 'Too much', 'time', 90, 1, 31);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a plan with 31 freeze days was accepted';

  insert into public.members (org_id, home_branch_id, full_name, phone)
  values (org_a, br_a, 'No Freeze', '9840000001') returning id into m1;
  insert into public.members (org_id, home_branch_id, full_name, phone)
  values (org_a, br_a, 'Three Days', '9840000002') returning id into m2;
  insert into public.members (org_id, home_branch_id, full_name, phone)
  values (org_a, br_a, 'Quarterly', '9840000003') returning id into m3;

  t := public.org_today(org_a);

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a::text)
  )::text, true);
  execute 'set local role authenticated';

  ms_none := (public.renew_membership(p_member_id := m1, p_plan_id := plan_none,
    p_branch_id := br_a, p_amount_paid_paisa := 100000) ->> 'membership_id')::uuid;
  ms_three := (public.renew_membership(p_member_id := m2, p_plan_id := plan_three,
    p_branch_id := br_a, p_amount_paid_paisa := 150000) ->> 'membership_id')::uuid;
  ms_q := (public.renew_membership(p_member_id := m3, p_plan_id := plan_q,
    p_branch_id := br_a, p_amount_paid_paisa := 300000) ->> 'membership_id')::uuid;

  -- copied at sale --------------------------------------------------------------
  select count(*) into n from public.memberships
   where (id = ms_none and freeze_days = 0)
      or (id = ms_three and freeze_days = 3)
      or (id = ms_q and freeze_days = 7);
  assert n = 3, 'freeze_days was not copied from the plan at sale';

  select count(*) into n from public.member_overview
   where (id = m1 and freeze_available = 0)
      or (id = m2 and freeze_available = 3)
      or (id = m3 and freeze_available = 7);
  assert n = 3, 'member_overview.freeze_available disagrees with the plans';

  -- 0 refuses, 3 caps --------------------------------------------------------------
  failed := false;
  begin
    perform public.freeze_membership(ms_none);
  exception when check_violation then
    failed := true;
    get stacked diagnostics msg = message_text;
  end;
  assert failed and msg like '%does not include freezing%',
    format('a plan with 0 freeze days was frozen (%s)', msg);

  failed := false;
  begin
    perform public.freeze_membership(ms_three, null, t + 4);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a 4-day freeze was accepted on a 3-day plan';

  r := public.freeze_membership(ms_three);
  assert (r ->> 'days') = '3', format('the default freeze was %s days, expected 3', r ->> 'days');
  perform public.unfreeze_membership(ms_three);

  -- the plan changes, the sale does not ----------------------------------------
  execute 'reset role';
  update public.membership_plans set freeze_days = 0 where id = plan_q;
  assert public.membership_freeze_allowance(ms_q) = 7,
    'editing the plan changed a sold membership''s allowance';

  failed := false;
  begin
    update public.memberships set freeze_days = 30 where id = ms_none;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'memberships.freeze_days was edited after sale';
  update public.membership_plans set freeze_days = 7 where id = plan_q;
  execute 'set local role authenticated';

  -- a same-day mistake does not use it ------------------------------------------
  perform public.freeze_membership(ms_q);
  select freeze_available into n from public.member_overview where id = m3;
  assert n = 0, 'a frozen membership still offers a freeze';
  perform public.unfreeze_membership(ms_q);
  assert public.membership_freeze_allowance(ms_q) = 7, 'a 0-day freeze used up the allowance';

  -- a queued renewal moves with a staff unfreeze ---------------------------------
  ms_up := (public.renew_membership(p_member_id := m3, p_plan_id := plan_q,
    p_branch_id := br_a, p_amount_paid_paisa := 300000) ->> 'membership_id')::uuid;
  select start_date into d1 from public.memberships where id = ms_up;

  perform public.freeze_membership(ms_q, null, t + 5);
  execute 'reset role';
  update public.memberships set frozen_on = t - 3 where id = ms_q;
  execute 'set local role authenticated';
  perform public.unfreeze_membership(ms_q);

  select start_date into d2 from public.memberships where id = ms_up;
  assert d2 = d1 + 3, format('the queued renewal stayed at %s, expected %s', d2, d1 + 3);
  select count(*) into n from public.memberships where id = ms_q and end_date = d2 - 1;
  assert n = 1, 'the frozen membership and its renewal overlap after unfreeze';

  -- once per membership ----------------------------------------------------------
  failed := false;
  begin
    perform public.freeze_membership(ms_q, null, t + 1);
  exception when check_violation then
    failed := true;
    get stacked diagnostics msg = message_text;
  end;
  assert failed and msg like '%already been frozen once%',
    format('a second freeze was accepted (%s)', msg);

  -- a freeze from before the history table still counts --------------------------
  execute 'reset role';
  delete from public.membership_freezes where membership_id = ms_q;
  assert public.membership_already_frozen(ms_q),
    'frozen_days > 0 with no history row did not count as frozen';

  -- a queued renewal moves with the sweep ----------------------------------------
  update public.memberships set frozen_days = 0 where id = ms_q;
  execute 'set local role authenticated';
  perform public.freeze_membership(ms_q, null, t + 7);
  execute 'reset role';
  select start_date into d1 from public.memberships where id = ms_up;
  update public.memberships set frozen_on = t - 7, frozen_until = t where id = ms_q;
  perform public.sweep_membership_expiry();

  select start_date into d2 from public.memberships where id = ms_up;
  assert d2 = d1 + 7, format('the sweep left the queued renewal at %s, expected %s', d2, d1 + 7);
  select count(*) into n from public.memberships where id = ms_q and end_date = d2 - 1;
  assert n = 1, 'the frozen membership and its renewal overlap after the sweep';

  -- the owner switch -----------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.set_org_setting('freeze_enabled', 'false');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk changed freeze_enabled';

  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.set_org_setting('freeze_enabled', '"no"');
  exception when sqlstate '22023' then failed := true;
  end;
  assert failed, 'freeze_enabled accepted a non-boolean';

  perform public.set_org_setting('freeze_enabled', 'false');
  select freeze_available into n from public.member_overview where id = m2;
  assert n = 0, 'member_overview offered a freeze with freezing turned off';
  failed := false;
  begin
    perform public.freeze_membership(ms_three);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a freeze was accepted with freezing turned off';
  perform public.set_org_setting('freeze_enabled', 'true');

  -- cross-tenant ---------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    perform public.freeze_membership(ms_three);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'org B froze an org A membership';
  assert public.membership_freeze_allowance(ms_three) is null,
    'org B read an org A membership''s freeze allowance';

  -- teardown -------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'freeze rules: all assertions passed';
end $$;
