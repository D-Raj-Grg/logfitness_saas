-- Visit requests from the members' app (2026-12-07). A non-member books a visit
-- in the app; the visit-request Edge Function calls public_visit_days() and
-- public_visit_request() with the service role. The row is a `visitors` row with
-- source = 'app' that receives no SMS of any kind -- no welcome, no follow-up,
-- no announcement -- until the desk marks it Arrived (mark_visitor_arrived),
-- after which it is an ordinary visitor. That includes the desk's by-hand sends
-- (preview / send_visitor_notification, which Gym Tross calls): they are refused
-- for an un-arrived app booking inside visitor_message_target and work after Arrived.
--
-- Seeds three orgs, drives the real RPCs as the Edge Function (service_role, no
-- JWT claims) and as desk staff, asserts, then removes its fixtures. A failed
-- assertion aborts. Time-aware: the same-day cut-off is computed from the org's
-- local clock, so the gate passes at any hour.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/visit_requests.sql

do $$
declare
  org_a uuid := 'd7d7d7d7-1111-1111-1111-111111111111';  -- Saturday off, a holiday, closes_at null
  org_b uuid := 'd8d8d8d8-2222-2222-2222-222222222222';  -- open every day, SMS on
  org_c uuid := 'd9d9d9d9-3333-3333-3333-333333333333';  -- two active branches
  br_a1 uuid := 'd7b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'd7b00000-0000-0000-0000-000000000002';  -- inactive
  br_b1 uuid := 'd8b00000-0000-0000-0000-000000000001';
  br_b2 uuid := 'd8b00000-0000-0000-0000-000000000002';  -- inactive, for the cross-branch desk
  br_c1 uuid := 'd9b00000-0000-0000-0000-000000000001';
  br_c2 uuid := 'd9b00000-0000-0000-0000-000000000002';
  st_a_owner uuid := 'd7000000-0000-0000-0000-00000000000f';
  st_b_owner uuid := 'd8000000-0000-0000-0000-00000000000f';
  st_b_desk  uuid := 'd8000000-0000-0000-0000-00000000000d';
  st_b_desk2 uuid := 'd8000000-0000-0000-0000-00000000000e';
  st_b_tr    uuid := 'd8000000-0000-0000-0000-000000000011';

  today_a date;
  today_b date;
  local_a time;
  first_a date;
  hol date;
  sat date;
  good_a date;
  expected jsonb;
  result jsonb;
  stranger jsonb;
  member_r jsonb;
  v public.visitors%rowtype;
  app_b uuid;
  desk_b uuid;
  n integer;
  i integer;
  first_refusal integer;
  failed boolean;
  bad_dates date[];
  d date;
  bad_names text[];
  bad_phones text[];
  t text;
begin
  -- fixtures ------------------------------------------------------------------
  insert into public.orgs (id, name, slug, settings) values
    (org_a, 'Alpha Visits',   'visit-alpha-test',   '{"weekly_off":[6]}'),
    (org_b, 'Bravo Visits',   'visit-bravo-test',   '{"weekly_off":[]}'),
    (org_c, 'Charlie Visits', 'visit-charlie-test', '{}');

  insert into public.branches (id, org_id, name, status, opens_at, closes_at) values
    (br_a1, org_a, 'Alpha One', 'active',   null,    null),
    (br_a2, org_a, 'Alpha Two', 'inactive', null,    null),
    (br_b1, org_b, 'Bravo One', 'active',   '05:00', '23:59:59'),
    (br_b2, org_b, 'Bravo Two', 'inactive', null,    null),
    (br_c1, org_c, 'Charlie One', 'active', null,    null),
    (br_c2, org_c, 'Charlie Two', 'active', null,    null);

  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_a_owner, org_a, 'Alpha Owner',  'owner@alpha-visits.test', 'owner',      '{}',         'active'),
    (st_b_owner, org_b, 'Bravo Owner',  'owner@bravo-visits.test', 'owner',      '{}',         'active'),
    (st_b_desk,  org_b, 'Bravo Desk',   'desk@bravo-visits.test',  'front_desk', array[br_b1], 'active'),
    (st_b_desk2, org_b, 'Bravo Desk 2', 'desk2@bravo-visits.test', 'front_desk', array[br_b2], 'active'),
    (st_b_tr,    org_b, 'Bravo Coach',  'coach@bravo-visits.test', 'trainer',    array[br_b1], 'active');

  today_a := public.org_today(org_a);
  today_b := public.org_today(org_b);
  local_a := (now() at time zone 'Asia/Kathmandu')::time;
  first_a := today_a + case when local_a >= time '21:15' then 1 else 0 end;

  -- a holiday on a weekday inside the window, past the first bookable day
  select x0::date into hol from generate_series(first_a + 1, today_a + 14, interval '1 day') g(x0)
   where extract(isodow from x0) <> 6 order by x0 limit 1;
  insert into public.org_holidays (org_id, on_date, name) values (org_a, hol, 'Test holiday');
  select x0::date into sat from generate_series(today_a + 1, today_a + 7, interval '1 day') g(x0)
   where extract(isodow from x0) = 6;

  -- org B: welcome + follow-up on, a gateway that sends nothing real
  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_b, 'sms', 'log_only', 'Bravo');
  update public.notification_rules set enabled = true
   where org_id = org_b
     and event in ('visitor_welcome'::public.notification_event,
                   'visitor_follow_up'::public.notification_event);

  -- an existing member of org A
  insert into public.members (org_id, home_branch_id, full_name, phone, created_by)
  values (org_a, br_a1, 'Ramesh Thapa', '9830000001', st_a_owner);

  -- grants ----------------------------------------------------------------------
  t := 'public.public_visit_request(text, text, text, date, text, text)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can book a visit directly';
  assert not has_function_privilege('authenticated', t, 'execute'), 'authenticated can book a visit directly';
  assert has_function_privilege('service_role', t, 'execute'), 'service_role cannot book a visit';
  t := 'public.public_visit_days(text)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can read visit days directly';
  assert not has_function_privilege('authenticated', t, 'execute'), 'authenticated can read visit days directly';
  assert has_function_privilege('service_role', t, 'execute'), 'service_role cannot read visit days';
  t := 'public.mark_visitor_arrived(uuid)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can mark a visitor arrived';
  assert has_function_privilege('authenticated', t, 'execute'), 'staff cannot mark a visitor arrived';
  t := 'public.send_visitor_welcome(public.visitors)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can send a welcome';
  assert not has_function_privilege('authenticated', t, 'execute'), 'authenticated can send a welcome';
  t := 'public.visitor_message_target(uuid, public.notification_channel)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can call the visitor message guard';
  assert not has_function_privilege('authenticated', t, 'execute'), 'authenticated can call the visitor message guard';
  t := 'public.visit_booking_context(text)';
  assert not has_function_privilege('anon', t, 'execute'), 'anon can read the booking context';
  assert not has_function_privilege('authenticated', t, 'execute'), 'authenticated can read the booking context';

  -- as the Edge Function ----------------------------------------------------------
  execute 'set local role service_role';

  -- bookable days: today (or tomorrow after closing) .. today + 14, no Saturday, no holiday
  result := public.public_visit_days('visit-alpha-test');
  select coalesce(jsonb_agg(to_jsonb(x0::date) order by x0), '[]'::jsonb) into expected
    from generate_series(first_a, today_a + 14, interval '1 day') g(x0)
   where extract(isodow from x0) <> 6 and x0::date <> hol;
  assert result ->> 'result' = 'ok', format('days: %s', result);
  assert result -> 'days' = expected, format('days %s, expected %s', result -> 'days', expected);
  assert result ->> 'branch' = 'Alpha One', format('branch: %s', result);
  assert jsonb_array_length(result -> 'days') <= 15, 'more than a 15-day window';
  assert not (result -> 'days') @> jsonb_build_array(to_jsonb(sat)), 'a Saturday was offered';
  assert not (result -> 'days') @> jsonb_build_array(to_jsonb(hol)), 'a holiday was offered';
  good_a := (result -> 'days' ->> (jsonb_array_length(result -> 'days') - 1))::date;
  first_a := (result -> 'days' ->> 0)::date;  -- now the first bookable day

  result := public.public_visit_days('no-such-gym');
  assert result = '{"result":"invalid"}'::jsonb, format('unknown slug: %s', result);
  result := public.public_visit_days('visit-charlie-test');
  assert result = '{"result":"invalid"}'::jsonb, format('two active branches: %s', result);
  result := public.public_visit_request('visit-charlie-test', 'Two Branches', '9840000001', today_a + 1);
  assert result = '{"result":"invalid"}'::jsonb, format('two active branches, booking: %s', result);

  -- the same-day cut-off follows the branch's closing time
  execute 'reset role';
  update public.branches set closes_at = '00:00' where id = br_b1;
  execute 'set local role service_role';
  result := public.public_visit_days('visit-bravo-test');
  assert (result -> 'days' ->> 0)::date = today_b + 1, format('after closing, today was offered: %s', result);
  assert jsonb_array_length(result -> 'days') = 14, format('window after closing: %s', result);
  result := public.public_visit_request('visit-bravo-test', 'Too Late', '9840000002', today_b);
  assert result = '{"result":"invalid"}'::jsonb, format('same day after closing was accepted: %s', result);
  execute 'reset role';
  update public.branches set closes_at = '23:59:59' where id = br_b1;
  execute 'set local role service_role';
  result := public.public_visit_days('visit-bravo-test');
  assert (result -> 'days' ->> 0)::date = today_b, format('before closing, today missing: %s', result);
  assert jsonb_array_length(result -> 'days') = 15, format('window before closing: %s', result);

  -- a good booking --------------------------------------------------------------------
  result := public.public_visit_request('visit-alpha-test', '  Sita Rai ', '+977 98-4111 1111',
                                        good_a, '12 months', 'Morning, please');
  assert result = jsonb_build_object('result', 'ok', 'visit_on', good_a::text), format('book: %s', result);
  select * into v from public.visitors where org_id = org_a and phone = '9841111111';
  assert found, 'no visitor row';
  assert v.kind = 'enquiry'::public.visitor_kind and v.source = 'app' and v.status = 'new'::public.visitor_status,
    format('row shape: %s %s %s', v.kind, v.source, v.status);
  assert v.visited_on = good_a and v.created_by is null and v.arrived_at is null, 'row dates / creator';
  assert v.full_name = 'Sita Rai', format('name: %s', v.full_name);
  assert v.branch_id = br_a1, 'not the single active branch';
  assert v.note like '%12 months%' and v.note like '%Morning, please%', format('note: %s', v.note);

  -- a repeat within 24 h: the stranger's answer for the asked day, nothing written,
  -- the open booking untouched (a phone number alone cannot move someone's visit)
  t := v.note;
  result := public.public_visit_request('visit-alpha-test', 'Someone Else', '9841111111', first_a,
                                        '1 month', 'Move it please');
  assert result = jsonb_build_object('result', 'ok', 'visit_on', first_a::text), format('repeat: %s', result);
  select count(*) into n from public.visitors where org_id = org_a and phone = '9841111111';
  assert n = 1, format('a repeat made %s rows', n);
  result := public.public_visit_request('visit-alpha-test', 'Sita Rai', '+9779841111111', good_a);
  assert result = jsonb_build_object('result', 'ok', 'visit_on', good_a::text), format('second repeat: %s', result);
  select count(*) into n from public.visitors where org_id = org_a and phone = '9841111111';
  assert n = 1, format('a second repeat made %s rows', n);
  select * into v from public.visitors where org_id = org_a and phone = '9841111111';
  assert v.visited_on = good_a, format('a repeat moved the day to %s', v.visited_on);
  assert v.note = t, format('a repeat rewrote the note: %s', v.note);
  assert v.full_name = 'Sita Rai', format('a repeat rewrote the name: %s', v.full_name);

  -- refusals: nothing is written ---------------------------------------------------------
  select count(*) into n from public.visitors where org_id = org_a;
  bad_dates := array[sat, hol, today_a - 1, today_a + 15, null];
  foreach d in array bad_dates loop
    result := public.public_visit_request('visit-alpha-test', 'Hari Khadka', '9842222222', d);
    assert result = '{"result":"invalid"}'::jsonb, format('date %s accepted: %s', d, result);
  end loop;
  bad_names := array['', '   ', repeat('x', 121), null];
  foreach t in array bad_names loop
    result := public.public_visit_request('visit-alpha-test', t, '9842222222', good_a);
    assert result = '{"result":"invalid"}'::jsonb, format('name %s accepted: %s', t, result);
  end loop;
  bad_phones := array['98123', '8812345678', '98123456789', '', 'abcdefghij', null];
  foreach t in array bad_phones loop
    result := public.public_visit_request('visit-alpha-test', 'Hari Khadka', t, good_a);
    assert result = '{"result":"invalid"}'::jsonb, format('phone %s accepted: %s', t, result);
  end loop;
  result := public.public_visit_request('no-such-gym', 'Hari Khadka', '9842222222', good_a);
  assert result = '{"result":"invalid"}'::jsonb, format('unknown slug booked: %s', result);
  select count(*) - n into n from public.visitors where org_id = org_a;
  assert n = 0, format('refusals wrote %s rows', n);

  -- a 120-character name is fine
  result := public.public_visit_request('visit-alpha-test', repeat('y', 120), '9843333333', good_a);
  assert result ->> 'result' = 'ok', format('120-char name refused: %s', result);

  -- a member's phone answers exactly like a stranger's ------------------------------------
  stranger := public.public_visit_request('visit-alpha-test', 'New Person', '9844444444', good_a);
  member_r := public.public_visit_request('visit-alpha-test', 'Ramesh Thapa', '9830000001', good_a);
  assert stranger = member_r, format('member %s vs stranger %s', member_r, stranger);
  select count(*) into n from public.visitors where org_id = org_a and phone = '9830000001' and source = 'app';
  assert n = 1, 'a member''s booking was not stored';

  -- cross-org: org B's slug writes into org B only ------------------------------------------
  select count(*) into n from public.visitors where org_id = org_a;
  result := public.public_visit_request('visit-bravo-test', 'Gita Lama', '9845555555', today_b);
  assert result = jsonb_build_object('result', 'ok', 'visit_on', today_b::text), format('bravo book: %s', result);
  select count(*) - n into n from public.visitors where org_id = org_a;
  assert n = 0, 'org B''s slug wrote into org A';
  select id into app_b from public.visitors where org_id = org_b and phone = '9845555555';
  assert app_b is not null, 'org B row missing';

  -- no SMS for an app booking, even today with the welcome on --------------------------------
  select count(*) into n from public.notification_messages where visitor_id = app_b;
  assert n = 0, format('an app booking queued %s messages', n);

  -- not in a visitors announcement
  execute 'reset role';
  select count(*) into n from public.announcement_audience(
    org_b, null, 'visitors'::public.announcement_audience, null, null, 'sms'::public.notification_channel) a
   where a.recipient_id = app_b;
  assert n = 0, 'an un-arrived app booking is in the announcement audience';

  -- not in the daily follow-up
  update public.notification_rules set offset_days = 0
   where org_id = org_b and event = 'visitor_follow_up'::public.notification_event;
  perform public.enqueue_visitor_follow_ups();
  select count(*) into n from public.notification_messages where visitor_id = app_b;
  assert n = 0, 'an un-arrived app booking got a follow-up';

  -- a desk visitor today still gets its welcome (regression) ---------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  insert into public.visitors (org_id, branch_id, full_name, phone)
  values (org_b, br_b1, 'Desk Walk-in', '9846666666') returning id into desk_b;
  execute 'reset role';
  select count(*) into n from public.notification_messages
   where visitor_id = desk_b and event = 'visitor_welcome'::public.notification_event;
  assert n = 1, format('a desk visitor got %s welcomes', n);
  select source into t from public.visitors where id = desk_b;
  assert t = 'desk', format('desk default source: %s', t);

  -- Arrived is only for an app booking: a desk visitor is refused, no second welcome
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.mark_visitor_arrived(desk_b);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a desk visitor was marked arrived';
  execute 'reset role';
  select count(*) into n from public.notification_messages where visitor_id = desk_b;
  assert n = 1, format('refusing a desk visitor left %s messages', n);
  select arrived_at is null into failed from public.visitors where id = desk_b;
  assert failed, 'the refused desk visitor got an arrived_at';

  -- the desk marks the app booking arrived ----------------------------------------------------
  -- a trainer may not
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_tr::text,
    'staff_role', 'trainer', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.mark_visitor_arrived(app_b);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a trainer marked a visitor arrived';
  execute 'reset role';

  -- desk at another branch may not
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk2::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b2::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.mark_visitor_arrived(app_b);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'desk at another branch marked a visitor arrived';
  execute 'reset role';

  -- another org's owner cannot even see it
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_a_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.mark_visitor_arrived(app_b);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'another org marked a visitor arrived';
  execute 'reset role';

  -- by-hand SMS to an un-arrived app booking is refused in the database (the staff
  -- Flutter app cannot hide a button): preview, every send, and the guard itself
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform * from public.visitor_notification_preview(app_b, 'visitor_welcome'::public.notification_event);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a welcome preview was built for an un-arrived app booking';
  failed := false;
  begin
    perform public.send_visitor_notification(app_b, 'visitor_welcome'::public.notification_event);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a welcome was sent to an un-arrived app booking';
  failed := false;
  begin
    perform public.send_visitor_notification(app_b, 'visitor_follow_up'::public.notification_event);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a follow-up was sent to an un-arrived app booking';
  failed := false;
  begin
    perform public.send_visitor_notification(app_b, 'custom_message'::public.notification_event,
                                             'sms'::public.notification_channel, 'Hello before arriving');
  exception when check_violation then failed := true;
  end;
  assert failed, 'a custom message was sent to an un-arrived app booking';
  execute 'reset role';
  -- the guard itself, as the definer sees it (still the desk's claims)
  failed := false;
  begin
    perform * from public.visitor_message_target(app_b);
  exception when check_violation then failed := true;
  end;
  assert failed, 'visitor_message_target answered for an un-arrived app booking';
  select count(*) into n from public.notification_messages where visitor_id = app_b;
  assert n = 0, format('a refused by-hand send left %s messages', n);

  -- a desk visitor is unaffected by the rule
  execute 'set local role authenticated';
  perform public.send_visitor_notification(desk_b, 'custom_message'::public.notification_event,
                                           'sms'::public.notification_channel, 'Hello desk visitor');
  execute 'reset role';
  select count(*) into n from public.notification_messages where visitor_id = desk_b;
  assert n = 2, format('a by-hand send to a desk visitor left %s messages', n);

  -- the branch's desk can
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  perform public.mark_visitor_arrived(app_b);
  -- a second tap is refused and sends nothing more
  failed := false;
  begin
    perform public.mark_visitor_arrived(app_b);
  exception when check_violation then failed := true;
  end;
  assert failed, 'an already-arrived booking was marked arrived again';
  execute 'reset role';

  select * into v from public.visitors where id = app_b;
  assert v.arrived_at is not null, 'arrived_at not set';
  assert v.visited_on = today_b, 'visited_on not moved to today';
  assert v.status = 'contacted'::public.visitor_status, format('status after arrival: %s', v.status);
  assert v.source = 'app', 'arrival rewrote the source';
  select count(*) into n from public.notification_messages
   where visitor_id = app_b and event = 'visitor_welcome'::public.notification_event;
  assert n = 1, format('arrival queued %s welcomes', n);
  select count(*) into n from public.notification_messages where visitor_id = app_b;
  assert n = 1, format('arrival queued %s messages in all', n);

  -- now an ordinary visitor: in the audience
  select count(*) into n from public.announcement_audience(
    org_b, null, 'visitors'::public.announcement_audience, null, null, 'sms'::public.notification_channel) a
   where a.recipient_id = app_b;
  assert n = 1, 'an arrived app booking is missing from the announcement audience';

  -- ... and by-hand sends work again, through the same functions Gym Tross calls
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_b1::text)
  )::text, true);
  execute 'set local role authenticated';
  perform * from public.visitor_notification_preview(app_b, 'visitor_follow_up'::public.notification_event);
  perform public.send_visitor_notification(app_b, 'custom_message'::public.notification_event,
                                           'sms'::public.notification_channel, 'Hello after arriving');
  execute 'reset role';
  select count(*) into n from public.notification_messages where visitor_id = app_b;
  assert n = 2, format('a by-hand send after arrival left %s messages in all', n);

  -- the org-wide hourly cap: the 31st app booking in an hour is refused ---------------------
  execute 'set local role service_role';
  first_refusal := null;
  for i in 1..35 loop
    result := public.public_visit_request('visit-bravo-test', 'Cap ' || i,
                                          '97000' || lpad(i::text, 5, '0'), today_b + 1);
    if result ->> 'result' <> 'ok' then
      assert result = '{"result":"rate_limited"}'::jsonb, format('cap answer: %s', result);
      if first_refusal is null then first_refusal := i; end if;
    end if;
  end loop;
  execute 'reset role';
  select count(*) into n from public.visitors
   where org_id = org_b and source = 'app' and created_at > now() - interval '1 hour';
  assert n = 30, format('cap let %s app bookings in', n);
  -- org B already had one app booking (app_b), so the cap bites on the 30th loop call
  assert first_refusal = 30, format('first refusal at call %s', first_refusal);

  -- teardown -------------------------------------------------------------------------
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b, org_c);

  raise notice 'visit requests: all assertions passed';
end $$;
