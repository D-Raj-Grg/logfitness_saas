-- Gate for the expired members report and the "days since the plan ended"
-- audience (2026-12-23). The report and the composer must find the same
-- people, a member who has renewed is never offered a come-back price, and an
-- old caller that knows nothing about day ranges keeps working.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/lapsed_members.sql

do $$
declare
  org_a uuid := 'f7a7a7a7-1111-1111-1111-111111111111';
  org_b uuid := 'f8b8b8b8-2222-2222-2222-222222222222';
  br_a1 uuid := 'f7b10000-0000-0000-0000-000000000001';
  br_a2 uuid := 'f7b10000-0000-0000-0000-000000000002';
  br_b1 uuid := 'f8b10000-0000-0000-0000-000000000001';

  st_a_owner   uuid := 'f7c00000-0000-0000-0000-00000000000f';
  st_a_desk    uuid := 'f7c00000-0000-0000-0000-0000000000cd';
  st_a_trainer uuid := 'f7c00000-0000-0000-0000-0000000000c0';
  st_b_owner   uuid := 'f8c00000-0000-0000-0000-00000000000f';

  m_1    uuid := 'f7d00000-0000-0000-0000-000000000001';  -- ended yesterday
  m_30   uuid := 'f7d00000-0000-0000-0000-000000000030';
  m_31   uuid := 'f7d00000-0000-0000-0000-000000000031';
  m_60   uuid := 'f7d00000-0000-0000-0000-000000000060';  -- branch two
  m_61   uuid := 'f7d00000-0000-0000-0000-000000000061';
  m_none uuid := 'f7d00000-0000-0000-0000-0000000000a0';  -- no plan at all
  m_pack uuid := 'f7d00000-0000-0000-0000-0000000000a1';  -- used-up pack, no end date
  m_new  uuid := 'f7d00000-0000-0000-0000-0000000000a2';  -- lapsed, then renewed
  m_up   uuid := 'f7d00000-0000-0000-0000-0000000000a3';  -- lapsed, renewal starts later
  m_canc uuid := 'f7d00000-0000-0000-0000-0000000000a4';  -- 45 days; a later sale cancelled
  m_arch uuid := 'f7d00000-0000-0000-0000-0000000000a5';  -- 40 days, archived
  m_used uuid := 'f7d00000-0000-0000-0000-0000000000a8';  -- used-up pack, dates still running
  m_out  uuid := 'f7d00000-0000-0000-0000-0000000000a6';  -- 40 days, opted out
  m_left uuid := 'f7d00000-0000-0000-0000-0000000000a7';  -- 40 days, has left
  m_b    uuid := 'f8d00000-0000-0000-0000-000000000001';  -- the other gym, 40 days

  plan_a uuid;
  plan_p uuid;
  plan_b uuid;

  t date;
  r record;
  ann uuid;
  ann2 uuid;
  req uuid := 'f7e00000-0000-0000-0000-000000000001';
  got uuid[];
  n integer;
  n2 integer;
  bad record;
  failed boolean;

  owner_claims text;
  desk_claims text;
begin
  ------------------------------------------------------------------ fixtures
  insert into public.orgs (id, name, slug) values
    (org_a, 'Romeo Fitness',  'romeo-fitness-lapsed-test'),
    (org_b, 'Sierra Fitness', 'sierra-fitness-lapsed-test');

  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Romeo One'),
    (br_a2, org_a, 'Romeo Two'),
    (br_b1, org_b, 'Sierra One');

  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_a_owner,   org_a, 'Romeo Owner',  'owner@romeo.test',  'owner',      '{}',         'active'),
    (st_a_desk,    org_a, 'Romeo Desk',   'desk@romeo.test',   'front_desk', array[br_a1], 'active'),
    (st_a_trainer, org_a, 'Romeo Coach',  'coach@romeo.test',  'trainer',    array[br_a1], 'active'),
    (st_b_owner,   org_b, 'Sierra Owner', 'owner@sierra.test', 'owner',      '{}',         'active');

  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'Romeo');

  t := public.org_today(org_a);

  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa)
  values (org_a, 'Lapsed Monthly', 'time', 30, 200000) returning id into plan_a;
  insert into public.membership_plans (org_id, name, plan_type, session_count, price_paisa)
  values (org_a, 'Lapsed Pack', 'session_pack', 10, 300000) returning id into plan_p;
  insert into public.membership_plans (org_id, name, plan_type, duration_days, price_paisa)
  values (org_b, 'Sierra Monthly', 'time', 30, 200000) returning id into plan_b;

  insert into public.members (id, org_id, home_branch_id, member_code, full_name, phone, joined_on)
  values
    (m_1,    org_a, br_a1, 'L-0001', 'Ended Yesterday',  '9800000401', t - 200),
    (m_30,   org_a, br_a1, 'L-0030', 'Ended Thirty',     '9800000430', t - 200),
    (m_31,   org_a, br_a1, 'L-0031', 'Ended Thirty One', '9800000431', t - 200),
    (m_60,   org_a, br_a2, 'L-0060', 'Ended Sixty',      '9800000460', t - 200),
    (m_61,   org_a, br_a1, 'L-0061', 'Ended Sixty One',  '9800000461', t - 200),
    (m_none, org_a, br_a1, 'L-0100', 'Never Bought',     '9800000410', t - 200),
    (m_pack, org_a, br_a1, 'L-0101', 'Used Up Pack',     '9800000411', t - 200),
    (m_used, org_a, br_a1, 'L-0108', 'Used Up Early',    '9800000419', t - 200),
    (m_new,  org_a, br_a1, 'L-0102', 'Renewed Already',  '9800000412', t - 200),
    (m_up,   org_a, br_a1, 'L-0103', 'Starts Next Week', '9800000413', t - 200),
    (m_canc, org_a, br_a1, 'L-0104', 'Cancelled Sale',   '9800000414', t - 200),
    (m_arch, org_a, br_a1, 'L-0105', 'Archived Test',    '9800000415', t - 200),
    (m_out,  org_a, br_a1, 'L-0106', 'Opted Out',        '9800000416', t - 200),
    (m_left, org_a, br_a1, 'L-0107', 'Left Test',        '9800000417', t - 200),
    (m_b,    org_b, br_b1, 'S-0001', 'Other Gym',        '9800000418', t - 200);

  insert into public.memberships
    (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date,
     price_paisa, discount_paisa, discount_reason, status, cancelled_at)
  values
    (org_a, br_a1, m_1,    plan_a, 'Lapsed Monthly', 'time', t - 30, t - 1,  200000, 0, null, 'expired', null),
    (org_a, br_a1, m_30,   plan_a, 'Lapsed Monthly', 'time', t - 59, t - 30, 200000, 50000, 'festival', 'expired', null),
    (org_a, br_a1, m_31,   plan_a, 'Lapsed Monthly', 'time', t - 60, t - 31, 200000, 0, null, 'expired', null),
    (org_a, br_a2, m_60,   plan_a, 'Lapsed Monthly', 'time', t - 89, t - 60, 200000, 0, null, 'expired', null),
    -- An older plan too: the furthest-reaching one is the answer.
    (org_a, br_a1, m_61,   plan_a, 'Lapsed Monthly', 'time', t - 150, t - 121, 100000, 0, null, 'expired', null),
    (org_a, br_a1, m_61,   plan_a, 'Lapsed Monthly', 'time', t - 90, t - 61, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_new,  plan_a, 'Lapsed Monthly', 'time', t - 79, t - 50, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_new,  plan_a, 'Lapsed Monthly', 'time', t - 2, t + 27,  200000, 0, null, 'active', null),
    (org_a, br_a1, m_up,   plan_a, 'Lapsed Monthly', 'time', t - 79, t - 50, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_up,   plan_a, 'Lapsed Monthly', 'time', t + 7, t + 36,  200000, 0, null, 'upcoming', null),
    (org_a, br_a1, m_canc, plan_a, 'Lapsed Monthly', 'time', t - 74, t - 45, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_canc, plan_a, 'Lapsed Monthly', 'time', t - 10, t + 19, 200000, 0, null, 'cancelled', now()),
    (org_a, br_a1, m_arch, plan_a, 'Lapsed Monthly', 'time', t - 69, t - 40, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_out,  plan_a, 'Lapsed Monthly', 'time', t - 69, t - 40, 200000, 0, null, 'expired', null),
    (org_a, br_a1, m_left, plan_a, 'Lapsed Monthly', 'time', t - 69, t - 40, 200000, 0, null, 'expired', null),
    (org_b, br_b1, m_b,    plan_b, 'Sierra Monthly', 'time', t - 69, t - 40, 200000, 0, null, 'expired', null);

  insert into public.memberships
    (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date,
     sessions_total, sessions_remaining, price_paisa)
  values
    (org_a, br_a1, m_pack, plan_p, 'Lapsed Pack', 'session_pack', t - 100, null, 10, 0, 300000),
    (org_a, br_a1, m_used, plan_p, 'Lapsed Pack', 'session_pack', t - 20, t + 40, 10, 0, 300000);

  insert into public.attendance (org_id, branch_id, member_id, method, checked_in_at)
  values (org_a, br_a1, m_31, 'manual', now() - interval '35 days');

  update public.members set notifications_opt_out = true where id = m_out;
  update public.members set archived_at = now(), archived_reason = 'test' where id = m_arch;
  update public.members set left_on = t - 5, left_reason = 'moved away' where id = m_left;

  -- The fixtures only mean something if the triggers agree on who is expired.
  for r in
    select m.member_code, m.status from public.members m
    where m.org_id = org_a and m.id not in (m_new, m_left)
  loop
    assert r.status = 'expired', format('fixture %s derived to %s', r.member_code, r.status);
  end loop;

  owner_claims := json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text;
  desk_claims := json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text))::text;

  ---------------------------------------------------------------- the report
  perform set_config('request.jwt.claims', owner_claims, true);
  execute 'set local role authenticated';

  select array_agg(l.member_id) into got from public.lapsed_members() l;
  assert got @> array[m_1, m_30, m_31, m_60, m_61, m_none, m_pack, m_used, m_canc, m_out, m_left]
     and cardinality(got) = 11,
    format('the report returned the wrong people: %s', got);
  assert not got && array[m_new, m_up, m_arch, m_b],
    'a renewed (started or not), archived or other gym''s member is on the report';

  -- Most recent end first; no end date goes last, by name.
  assert got = array[m_used, m_1, m_30, m_31, m_left, m_out, m_canc, m_60, m_61, m_none, m_pack],
    format('the report is in the wrong order: %s', got);

  select * into r from public.lapsed_members() l where l.member_id = m_30;
  assert r.days_since_end = 30 and r.last_end_date = t - 30, 'wrong end for the 30-day member';
  assert r.last_price_paisa = 150000, format('price less discount came out %s', r.last_price_paisa);
  assert r.last_plan_name = 'Lapsed Monthly' and r.home_branch_name = 'Romeo One',
    'the plan or branch name is wrong';
  assert r.last_seen_on is null and r.due_paisa = 0 and not r.opted_out,
    'the 30-day member carries somebody else''s details';

  select * into r from public.lapsed_members() l where l.member_id = m_31;
  assert r.last_seen_on is not null, 'the last visit is missing';

  select * into r from public.lapsed_members() l where l.member_id = m_61;
  assert r.days_since_end = 61, format('an older plan won: %s days', r.days_since_end);

  select * into r from public.lapsed_members() l where l.member_id = m_canc;
  assert r.days_since_end = 45, 'a cancelled membership counted as the last plan';

  select * into r from public.lapsed_members() l where l.member_id = m_none;
  assert r.last_plan_name is null and r.last_end_date is null and r.days_since_end is null,
    'a member with no plan was given an end date';

  select * into r from public.lapsed_members() l where l.member_id = m_pack;
  assert r.last_plan_name = 'Lapsed Pack' and r.last_end_date is null,
    'the used-up pack should show with no end date';

  select * into r from public.lapsed_members() l where l.member_id = m_used;
  assert r.status = 'expired' and r.days_since_end = -40,
    'a used-up pack inside its dates should still count as expired';

  select * into r from public.lapsed_members() l where l.member_id = m_out;
  assert r.opted_out, 'the opt-out is not shown';

  select * into r from public.lapsed_members() l where l.member_id = m_left;
  assert r.status = 'left' and r.left_on = t - 5 and r.left_reason = 'moved away',
    'the leaving details are missing';

  select array_agg(l.member_id) into got from public.lapsed_members(array[br_a2]) l;
  assert got = array[m_60], 'the branch filter returned the wrong people';

  ---------------------------------------------------------------- the ranges
  select total into n from public.announcement_audience_count(
    'members', p_expired_max_days => 30);
  assert n = 2, format('up to 30 days found %s, expected 2', n);

  -- An open lower end still starts at day 1: `m_used` is at minus 40.
  select total into n from public.announcement_audience_count(
    'members', p_expired_min_days => 1, p_expired_max_days => 30);
  assert n = 2, format('1-30 found %s, expected 2', n);

  -- 31, 45 and 60 days. Not 30, 61, the opted-out, archived, left, renewed or
  -- upcoming members, nor the two with no end date.
  select total into n from public.announcement_audience_count(
    'members', p_member_statuses => array['expired']::public.member_status[],
    p_expired_min_days => 31, p_expired_max_days => 60);
  assert n = 3, format('31-60 found %s, expected 3', n);

  select total into n from public.announcement_audience_count(
    'members', p_expired_min_days => 61);
  assert n = 1, format('61+ found %s, expected 1', n);

  select total into n from public.announcement_audience_count(
    'members', p_branch_id => br_a2, p_expired_min_days => 31, p_expired_max_days => 60);
  assert n = 1, format('31-60 at branch two found %s, expected 1', n);

  -- The composer agrees with the report, band by band, once opt-outs are out.
  for bad in
    select * from (values (1, 30), (31, 60), (61, 90), (91, null), (1, null)) as v(lo, hi)
  loop
    select count(*) into n2 from public.lapsed_members() l
     where l.status = 'expired' and not l.opted_out
       and l.days_since_end >= bad.lo and (bad.hi is null or l.days_since_end <= bad.hi);
    select total into n from public.announcement_audience_count(
      'members', p_expired_min_days => bad.lo, p_expired_max_days => bad.hi);
    assert n = n2, format('%s-%s: the composer found %s, the report %s', bad.lo, bad.hi, n, n2);
  end loop;

  -- The dashboard's own "lapsed in the last 30 days" is the same people.
  select (public.reports_overview() -> 'lapsed' ->> 'count')::integer into n;
  assert n = 2, format('the reports dashboard counts %s lapsed, the report 2', n);

  --------------------------------------------------------- the send and the log
  ann := public.send_announcement(
    'Come back', 'Hi {{name}}, come back.', 'members',
    p_expired_min_days => 31, p_expired_max_days => 60);

  select array_agg(nm.member_id order by nm.member_id) into got
  from public.notification_messages nm where nm.announcement_id = ann;
  assert got = array[m_31, m_60, m_canc], format('the offer went to %s', got);

  select * into r from public.announcement_overview ao where ao.id = ann;
  assert r.expired_min_days = 31 and r.expired_max_days = 60, 'the log lost the range';
  assert r.member_statuses = array['expired']::public.member_status[],
    'the log does not say the offer was for expired members';

  ---------------------------------------------------------------- old callers
  -- No new names: everyone expired, with or without an end date, less the one
  -- who has already bought a renewal.
  select total into n from public.announcement_audience_count(
    'members', null, array['expired']::public.member_status[], null, 'sms');
  assert n = 9, format('an old-style expired count found %s, expected 9', n);

  ann := public.send_announcement(
    p_title => 'Notice', p_body => 'We shut at 6.', p_audience => 'members',
    p_channel => 'sms', p_member_statuses => array['expired']::public.member_status[]);
  select count(*) into n from public.notification_messages where announcement_id = ann;
  assert n = 9, format('an old-style send reached %s, expected 9', n);
  select * into r from public.announcement_overview ao where ao.id = ann;
  assert r.expired_min_days is null and r.expired_max_days is null, 'a range appeared from nowhere';

  assert not exists (
    select 1 from public.notification_messages
    where announcement_id = ann and member_id = m_up
  ), 'a member who already renewed was sent to as expired';
  assert exists (
    select 1 from public.notification_messages
    where announcement_id = ann and member_id = m_used
  ), 'a member with a used-up pack was left out';

  -- The composer's plain "expired" finds the report's "All expired".
  select count(*) into n2 from public.lapsed_members() l
   where l.status = 'expired' and not l.opted_out;
  assert n2 = 9, format('the report offers to %s, the composer to 9', n2);

  -- Any other choice still reaches the member who renewed: a notice is not an
  -- offer. Active is m_new alone, so the pair is the 9, m_up and m_new.
  select total into n from public.announcement_audience_count(
    'members', p_member_statuses => array['expired','active']::public.member_status[]);
  assert n = 11, format('expired and active found %s, expected 11', n);
  select total into n from public.announcement_audience_count('members');
  assert n = 11, format('every member found %s, expected 11', n);

  ------------------------------------------------------------- the same request
  ann := public.send_announcement(
    'Once', 'Only once.', 'members', p_scheduled_for => now() + interval '1 hour',
    p_expired_min_days => 31, p_expired_max_days => 60, p_request_id => req);
  -- The repeat would fail three checks on its own: blank, past, bad range.
  ann2 := public.send_announcement(
    'Once', '', 'members', p_scheduled_for => now() - interval '1 day',
    p_expired_min_days => 0, p_request_id => req);
  assert ann2 = ann, 'a repeated request made a second announcement';

  select count(*) into n from public.announcements a where a.request_id = req;
  assert n = 1, format('%s announcements for one request', n);
  select count(*) into n from public.notification_messages where announcement_id = ann;
  assert n = 3, format('a repeated request wrote %s messages, expected 3', n);

  ann2 := public.send_announcement(
    'Once', 'Only once.', 'members', p_expired_min_days => 31, p_expired_max_days => 60,
    p_request_id => gen_random_uuid());
  assert ann2 <> ann, 'a new request was taken for a repeat';

  -- A send that reached nobody leaves the id free for the corrected one.
  failed := false;
  begin
    perform public.send_announcement(
      'Nobody', 'Nobody.', 'members', p_expired_min_days => 3000,
      p_request_id => 'f7e00000-0000-0000-0000-000000000002');
  exception when no_data_found then failed := true;
  end;
  assert failed, 'an empty audience was sent to';
  ann2 := public.send_announcement(
    'Somebody', 'Somebody.', 'members', p_expired_min_days => 31,
    p_request_id => 'f7e00000-0000-0000-0000-000000000002');
  assert ann2 is not null, 'a failed send used up its request id';

  ----------------------------------------------------------------- bad ranges
  for bad in
    select * from (values
      ('members',  null::public.member_status[],                    0,          null::integer, 'min below 1'),
      ('members',  null::public.member_status[],                    null,       0,             'max below 1'),
      ('members',  null::public.member_status[],                    60,         31,            'max below min'),
      ('visitors', null::public.member_status[],                    31,         60,            'visitors'),
      ('members',  array['active']::public.member_status[],         31,         60,            'active members'),
      ('members',  array['expired','left']::public.member_status[], 31,         60,            'expired and left'),
      ('members',  array[]::public.member_status[],                 31,         60,            'no status')
    ) as v(audience, statuses, lo, hi, what)
  loop
    failed := false;
    begin
      perform public.announcement_audience_count(
        bad.audience::public.announcement_audience, p_member_statuses => bad.statuses,
        p_expired_min_days => bad.lo, p_expired_max_days => bad.hi);
    exception when check_violation then failed := true;
    end;
    assert failed, format('the count accepted a bad range: %s', bad.what);

    failed := false;
    begin
      perform public.send_announcement(
        'Bad', 'Bad range.', bad.audience::public.announcement_audience,
        p_member_statuses => bad.statuses,
        p_expired_min_days => bad.lo, p_expired_max_days => bad.hi);
    exception when check_violation then failed := true;
    end;
    assert failed, format('the send accepted a bad range: %s', bad.what);
  end loop;

  execute 'reset role';

  -- Visitors are untouched by the range when both are picked.
  insert into public.visitors (org_id, branch_id, full_name, phone, visited_on, status)
  values (org_a, br_a1, 'Walk In', '9800000499', t, 'new');

  execute 'set local role authenticated';
  select members, visitors into n, n2 from public.announcement_audience_count(
    'both', p_expired_min_days => 31, p_expired_max_days => 60);
  assert n = 3 and n2 = 1, format('both: %s members and %s visitors, expected 3 and 1', n, n2);
  execute 'reset role';

  ------------------------------------------------------------------ the desk
  -- Its own branch only, range or no range.
  perform set_config('request.jwt.claims', desk_claims, true);
  execute 'set local role authenticated';
  select total into n from public.announcement_audience_count(
    'members', p_expired_min_days => 31, p_expired_max_days => 60);
  assert n = 2, format('the desk priced %s, expected its branch''s 2', n);
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_trainer::text,
    'staff_role', 'trainer', 'branch_ids', json_build_array(br_a1::text))::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.announcement_audience_count('members', p_expired_min_days => 31);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a trainer could price an offer';
  failed := false;
  begin
    perform public.send_announcement('Once', 'Only once.', 'members', p_request_id => req);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a trainer learned an announcement by repeating its request';
  execute 'reset role';

  ------------------------------------------------------------- the other gym
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';

  select array_agg(l.member_id) into got from public.lapsed_members() l;
  assert got = array[m_b], format('org B''s report returned %s', got);

  select count(*) into n from public.lapsed_members(array[br_a1, br_a2]);
  assert n = 0, 'org B read org A''s expired members by naming its branches';

  select count(*) into n from public.member_last_plan(m_31);
  assert n = 0, 'org B read an org A member''s last plan';

  select total into n from public.announcement_audience_count(
    'members', p_expired_min_days => 31, p_expired_max_days => 60);
  assert n = 1, format('org B''s range found %s, expected its own 1', n);

  -- The same id in another gym is another request.
  ann2 := public.send_announcement(
    'Ours', 'Come back.', 'members', p_expired_min_days => 31, p_request_id => req);
  assert ann2 <> ann, 'org B was handed org A''s announcement';

  execute 'reset role';

  ---------------------------------------------- a desk without the permission
  -- Front desk level, but the role does not carry "Send announcements".
  delete from public.staff_role_permissions rp
  using public.staff s
  where s.id = st_a_desk and rp.role_id = s.role_id
    and rp.permission_key = 'announcements.send';
  get diagnostics n = row_count;
  assert n = 1, 'the desk role did not carry announcements.send to begin with';

  perform set_config('request.jwt.claims', desk_claims, true);
  execute 'set local role authenticated';

  failed := false;
  begin
    perform public.send_announcement('No', 'Come back.', 'members');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a role without announcements.send sent one';

  failed := false;
  begin
    perform * from public.announcement_audience_count('members');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a role without announcements.send counted an audience';

  failed := false;
  begin
    perform public.send_announcement_test('Come back.', '9800000499');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a role without announcements.send sent a test';

  failed := false;
  begin
    perform public.cancel_announcement(ann);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a role without announcements.send cancelled one';

  execute 'reset role';

  ----------------------------------------------------------------- the grants
  assert not has_function_privilege('anon', 'public.lapsed_members(uuid[])', 'execute'),
    'a signed-out caller can read the expired members';
  assert has_function_privilege('authenticated', 'public.lapsed_members(uuid[])', 'execute'),
    'the console cannot read the report';
  assert not has_function_privilege('anon', 'public.member_has_renewed(uuid)', 'execute'),
    'a signed-out caller can ask who renewed';
  assert not has_function_privilege('anon', 'public.member_last_plan(uuid)', 'execute'),
    'a signed-out caller can read a last plan';
  assert not has_function_privilege('anon',
    'public.announcement_audience_count(public.announcement_audience, uuid,'
    || ' public.member_status[], integer, public.notification_channel, integer, integer)',
    'execute'),
    'a signed-out caller can price a broadcast';

  -- One of each: a second overload would make the old-style call ambiguous.
  select count(*) into n from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('announcement_audience', 'announcement_audience_count', 'send_announcement');
  assert n = 3, format('%s announcement functions, expected 3', n);

  ------------------------------------------------------------------ teardown
  perform set_config('request.jwt.claims', null, true);
  delete from public.visitors where org_id in (org_a, org_b);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'lapsed_members.sql: all assertions passed';
end $$;
