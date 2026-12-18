-- Gate for 20261218140000_visitor_is_member.sql (2026-12-18):
--   * staff cannot log a desk visitor on a current member's number (any
--     spelling): errcode 23505, hint 'visitor_is_member', detail = member id,
--     message 'Already a member: <name> (<code>)'; nor move an open visitor
--     onto one;
--   * archived and left members do not block; another org's member does not
--     block; an app booking (public_visit_request) is not refused;
--   * a member's token learns nothing (RLS refusal, not the member's name);
--   * visitor_member_matches(p_joined_since) applies the window before the
--     one-per-visitor pick, so an older same-name member no longer hides a new
--     joiner on a shared number; without it the pick is unchanged; dismissals
--     still drop pairs.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/visitor_is_member.sql

do $$
declare
  org_a uuid := 'e9e9e9e9-1111-1111-1111-111111111111';
  org_b uuid := 'eaeaeaea-2222-2222-2222-222222222222';
  br_a1 uuid := 'e9b10000-0000-0000-0000-000000000001';
  br_b1 uuid := 'eab10000-0000-0000-0000-000000000001';

  st_a_desk  uuid := 'e9c00000-0000-0000-0000-0000000000cd';
  st_b_owner uuid := 'eac00000-0000-0000-0000-00000000000f';

  m_active uuid;
  m_old    uuid;
  m_new    uuid;
  m_left   uuid;
  m_arch   uuid;
  v_ok     uuid;
  v_shared uuid;
  picked   uuid;
  n integer;
  failed boolean;
  v_state text;
  v_msg text;
  v_detail text;
  v_hint text;
  res jsonb;
begin
  -- fixtures (owning role: RLS and the trigger's staff check are bypassed) ----
  insert into public.orgs (id, name, slug) values
    (org_a, 'Upsilon Fitness', 'upsilon-fitness-test'),
    (org_b, 'Phi Fitness',     'phi-fitness-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Upsilon One'),
    (br_b1, org_b, 'Phi One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_a_desk,  org_a, 'Upsilon Desk', 'desk@upsilon.test', 'front_desk', array[br_a1], 'active'),
    (st_b_owner, org_b, 'Phi Owner',    'owner@phi.test',    'owner',      '{}',         'active');

  insert into public.members (org_id, home_branch_id, full_name, phone, member_code)
    values (org_a, br_a1, 'Gita Rai', '9841600001', 'UPS-1') returning id into m_active;

  -- a shared family number: an old member and a new joiner of another name
  insert into public.members (org_id, home_branch_id, full_name, phone, member_code, joined_on)
    values (org_a, br_a1, 'Bikash Rai', '9841600002', 'UPS-2', current_date - 200)
    returning id into m_old;
  insert into public.members (org_id, home_branch_id, full_name, phone, member_code, joined_on)
    values (org_a, br_a1, 'Anil Rai', '+977 9841600002', 'UPS-3', current_date - 2)
    returning id into m_new;

  insert into public.members (org_id, home_branch_id, full_name, phone, member_code, left_on)
    values (org_a, br_a1, 'Left Rai', '9841600003', 'UPS-4', current_date - 30)
    returning id into m_left;
  insert into public.members (org_id, home_branch_id, full_name, phone, member_code, archived_at)
    values (org_a, br_a1, 'Archived Rai', '9841600004', 'UPS-5', now())
    returning id into m_arch;

  -- org B's member on org A's free number
  insert into public.members (org_id, home_branch_id, full_name, phone, member_code)
    values (org_b, br_b1, 'Other Gym', '9841600005', 'PHI-1');

  -- the old same-name visitor on the shared number (owning role: no trigger)
  insert into public.visitors (org_id, branch_id, full_name, phone)
    values (org_a, br_a1, 'Bikash Rai', '9841600002') returning id into v_shared;

  -- persona: org A front desk -------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';

  -- refused, however the number is written
  failed := false;
  begin
    insert into public.visitors (org_id, branch_id, full_name, phone)
      values (org_a, br_a1, 'Someone', '+977-98416-00001');
  exception when unique_violation then
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail,
                            v_hint = pg_exception_hint;
    failed := true;
  end;
  assert failed, 'a desk visitor on a member''s number was logged';
  assert v_hint = 'visitor_is_member', format('hint was %s', v_hint);
  assert v_detail = m_active::text, format('detail was %s', v_detail);
  assert v_msg = 'Already a member: Gita Rai (UPS-1)', format('message was %s', v_msg);

  -- a shared number: still refused, the same-name member named first
  failed := false;
  begin
    insert into public.visitors (org_id, branch_id, full_name, phone)
      values (org_a, br_a1, 'Anil Rai', '9841600002');
  exception when unique_violation then
    get stacked diagnostics v_detail = pg_exception_detail;
    failed := true;
  end;
  assert failed and v_detail = m_new::text, format('shared number: %s / %s', failed, v_detail);

  -- left and archived members do not block
  insert into public.visitors (org_id, branch_id, full_name, phone)
    values (org_a, br_a1, 'Left Rai', '9841600003');
  insert into public.visitors (org_id, branch_id, full_name, phone)
    values (org_a, br_a1, 'Archived Rai', '9841600004');

  -- another org's member does not block
  insert into public.visitors (org_id, branch_id, full_name, phone)
    values (org_a, br_a1, 'Walk In', '9841600005') returning id into v_ok;

  -- moving an open visitor onto a member's number is refused ...
  failed := false;
  begin
    update public.visitors set phone = '9841600001' where id = v_ok;
  exception when unique_violation then failed := true;
  end;
  assert failed, 'a visitor was moved onto a member''s number';

  -- ... but editing a visitor already on one (same number, respelt) is not
  update public.visitors set phone = '984 160 0002', note = 'edited' where id = v_shared;

  -- matches: no window = the same-name pick, as before (the badge)
  select m.member_id into picked from public.visitor_member_matches() m where m.visitor_id = v_shared;
  assert picked = m_old, format('no window should pick the same-name member, got %s', picked);

  -- a 14-day window: the new joiner shows instead of vanishing
  select m.member_id into picked
    from public.visitor_member_matches(null, current_date - 14) m where m.visitor_id = v_shared;
  assert picked = m_new, format('windowed pick should be the new joiner, got %s', picked);

  select m.member_id into picked
    from public.visitor_member_matches(p_joined_since => current_date - 14) m
   where m.visitor_id = v_shared;
  assert picked = m_new, 'named-argument call differs';

  -- a dismissed pair still drops out under the window
  res := public.dismiss_visitor_member_match(v_shared, m_new);
  select count(*) into n
    from public.visitor_member_matches(null, current_date - 14) m where m.visitor_id = v_shared;
  assert n = 0, format('dismissed pair still matched under the window: %s', n);

  -- an app booking is never refused (it answers a member and a stranger alike)
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  res := public.public_visit_request('upsilon-fitness-test', 'Gita Rai', '9841600001',
    (public.public_visit_days('upsilon-fitness-test') -> 'days' ->> 0)::date);
  assert res ->> 'result' = 'ok', format('app booking on a member number: %s', res);

  -- persona: org A member token: RLS refusal, never the member's name ----------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'member_id', m_active::text
  )::text, true);
  execute 'set local role authenticated';

  v_state := null;
  begin
    insert into public.visitors (org_id, branch_id, full_name, phone)
      values (org_a, br_a1, 'Probe', '9841600001');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '42501', format('member token got %s: %s', v_state, v_msg);

  -- persona: org B owner probing org A's numbers ------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  v_state := null;
  begin
    insert into public.visitors (org_id, branch_id, full_name, phone)
      values (org_a, br_a1, 'Probe', '9841600001');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  assert v_state = '42501', format('org B owner got %s: %s', v_state, v_msg);

  -- teardown -------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'visitor_is_member: all assertions passed';
end $$;
