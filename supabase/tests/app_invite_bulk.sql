-- Bulk app invite. Run through the Supabase MCP inside a transaction that is
-- rolled back (see the memory note "MCP test-loop trick").
do $$
declare
  org_a uuid := 'f3f3f3f3-1111-1111-1111-111111111111';
  org_b uuid := 'f4f4f4f4-2222-2222-2222-222222222222';
  b1 uuid := 'f3b00000-0000-0000-0000-000000000001'; b2 uuid := 'f3b00000-0000-0000-0000-000000000002';
  bb uuid := 'f4b00000-0000-0000-0000-000000000001';
  own uuid := 'f3000000-0000-0000-0000-00000000000f'; mgr uuid := 'f3000000-0000-0000-0000-00000000000e';
  dsk uuid := 'f3000000-0000-0000-0000-00000000000d';
  m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid; mb uuid; pa uuid; pb uuid; r jsonb; n int; failed boolean; t date := current_date;
begin
  insert into public.orgs (id, name, slug, settings) values
    (org_a, 'Phi Fit', 'phi-bulk-test', '{"app_download_url":"https://phi.test/app"}'), (org_b, 'Chi', 'chi-bulk-test', '{}');
  insert into public.branches (id, org_id, name) values (b1, org_a, 'P1'), (b2, org_a, 'P2'), (bb, org_b, 'C1');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (own, org_a, 'O', 'o@phi.test', 'owner', '{}', 'active'),
    (mgr, org_a, 'M', 'm@phi.test', 'manager', array[b1], 'active'),
    (dsk, org_a, 'D', 'd@phi.test', 'front_desk', array[b1], 'active');
  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, branch_ids)
    values (org_a, 'Mo', 'time', 30, 100000, array[b1, b2]) returning id into pa;
  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa, branch_ids)
    values (org_b, 'Mo', 'time', 30, 100000, array[bb]) returning id into pb;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, b1, 'A One', '9841500001') returning id into m1;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, b2, 'B Two', '9841500002') returning id into m2;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, b1, 'C NoMobile', '12345') returning id into m3;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, b1, 'D OnApp', '9841500004') returning id into m4;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, b1, 'E Recent', '9841500005') returning id into m5;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_b, bb, 'Other Gym', '9841500009') returning id into mb;
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date, price_paisa, status)
  select org_a, mm.home_branch_id, mm.id, pa, 'Mo', 'time', t - 1, t + 29, 100000, 'active' from public.members mm where mm.org_id = org_a;
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date, price_paisa, status)
  values (org_b, bb, mb, pb, 'Mo', 'time', t - 1, t + 29, 100000, 'active');
  update public.members set app_first_login_at = now() where id = m4;
  update public.members set app_invited_at = now() - interval '2 days' where id = m5;
  insert into public.notification_providers (org_id, channel, provider, sender_id) values (org_a, 'sms', 'log_only', 'Phi');

  -- front desk cannot count or send in bulk
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', dsk::text, 'staff_role', 'front_desk', 'branch_ids', json_build_array(b1::text))::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.app_invite_bulk_count('not_on_app'); exception when insufficient_privilege then failed := true; end;
  assert failed, 'desk counted bulk';
  failed := false;
  begin perform public.invite_members_to_app_bulk('not_on_app'); exception when insufficient_privilege then failed := true; end;
  assert failed, 'desk sent bulk';
  execute 'reset role';

  -- a manager sees only their branch
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', mgr::text, 'staff_role', 'manager', 'branch_ids', json_build_array(b1::text))::text, true);
  execute 'set local role authenticated';
  r := public.app_invite_bulk_count('not_on_app');
  assert (r->>'eligible')::int = 1 and (r->>'no_contact')::int = 1 and (r->>'recently_invited')::int = 1 and (r->>'on_app')::int = 1
     and (r->>'sample_member_id')::uuid = m1, format('mgr count %s', r);
  r := public.app_invite_bulk_count('all_active');
  assert (r->>'eligible')::int = 2, format('mgr all_active %s', r);
  execute 'reset role';

  -- the owner sends; a second press reaches nobody; a missing link fails loudly
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', own::text, 'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';
  r := public.invite_members_to_app_bulk('not_on_app', 'sms', 'page');
  assert r->>'sent' = '2' and r->>'skipped' = '1' and r->>'failed' = '0', format('owner bulk %s', r);
  r := public.invite_members_to_app_bulk('not_on_app', 'sms', 'page');
  assert r->>'sent' = '0', format('second press %s', r);
  failed := false;
  begin perform public.invite_members_to_app_bulk('all_active', 'sms', 'android'); exception when check_violation then failed := true; end;
  assert failed, 'android format with no link did not fail';
  execute 'reset role';
  assert not exists (select 1 from public.member_pins where member_id in (m4, m5, mb)), 'bulk touched on-app/recent/other-gym member';
  select count(*) into n from public.notification_messages where member_id in (m1, m2) and notification_messages.body ~ 'PIN [0-9]{6}\.';
  assert n = 2, format('queued invites %s', n);

  delete from public.orgs where id in (org_a, org_b);
  raise notice 'app_invite_bulk: all assertions passed';
end $$;
