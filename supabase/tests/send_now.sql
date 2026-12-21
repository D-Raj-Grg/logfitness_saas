-- "Send now" (migration 20261208150000_send_now): who each hand-sent message
-- goes to, the preview's counts and rendered sample, the "recent" guard
-- (skip / include people already sent the same message in the last 3 days)
-- and that only an owner can use it.
--
--   renewal_reminder   active plan ending within the offset (7 with no rule),
--                      not already renewed; archived / left / opted out never
--   dues_reminder      any invoice still owing
--   birthday_greeting  date of birth today (org time zone)
--   visitor_follow_up  new / contacted visitor seen in the last 30 days; an app
--                      booking that never arrived is left out
--
-- Seeds one org with an enabled SIM modem (no paid gateway) so it can send,
-- asserts, then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/send_now.sql

do $$
declare
  org_a uuid := 'd8d8d8d8-4444-4444-4444-444444444444';
  br_a1 uuid := 'd8b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'd8000000-0000-0000-0000-00000000000f';
  st_desk uuid := 'd8000000-0000-0000-0000-00000000000d';
  plan_a uuid := 'd8c00000-0000-0000-0000-000000000001';
  -- renewal
  m_renew uuid := 'd8a00000-0000-0000-0000-000000000001';  -- ends in 3 days: in
  m_far uuid := 'd8a00000-0000-0000-0000-000000000002';    -- ends in 20 days: out
  m_renewed uuid := 'd8a00000-0000-0000-0000-000000000003';-- already renewed: out
  m_archived uuid := 'd8a00000-0000-0000-0000-000000000004';
  m_left uuid := 'd8a00000-0000-0000-0000-000000000005';
  m_optout uuid := 'd8a00000-0000-0000-0000-000000000006';
  -- dues
  m_owes uuid := 'd8a00000-0000-0000-0000-000000000011';
  m_paid uuid := 'd8a00000-0000-0000-0000-000000000012';
  m_nonum uuid := 'd8a00000-0000-0000-0000-000000000013'; -- owes, landline only
  -- birthday
  m_bday uuid := 'd8a00000-0000-0000-0000-000000000021';
  m_not_bday uuid := 'd8a00000-0000-0000-0000-000000000022';
  -- visitors
  v_recent uuid := 'd8e00000-0000-0000-0000-000000000001';
  v_old uuid := 'd8e00000-0000-0000-0000-000000000002';
  v_lost uuid := 'd8e00000-0000-0000-0000-000000000003';
  v_app uuid := 'd8e00000-0000-0000-0000-000000000004';
  dev uuid;
  v_key text := 'lgd_sendnowtestkey_00000000000000000000000';
  today_a date;
  result jsonb;
  failed boolean;
  n integer;
begin
  insert into public.orgs (id, name, slug) values (org_a, 'Send Now Gym', 'send-now-test');
  insert into public.branches (id, org_id, name) values (br_a1, org_a, 'Send Now One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'SN Owner', 'owner@sendnow.test', 'owner', '{}', 'active'),
    (st_desk,  org_a, 'SN Desk',  'desk@sendnow.test',  'front_desk', array[br_a1], 'active');
  today_a := public.org_today(org_a);

  -- an enabled SIM modem, no paid gateway: the org can send SMS
  insert into public.devices (org_id, branch_id, name, key_hash, key_prefix, created_by, sms_modem, key_owner_only)
  values (org_a, br_a1, 'Send now gate', encode(extensions.digest(v_key, 'sha256'), 'hex'),
          left(v_key, 8), st_owner, true, true)
  returning id into dev;
  insert into public.sms_modems (device_id, org_id) values (dev, org_a);
  assert public.org_can_send(org_a, 'sms'), 'precondition: the modem org cannot send SMS';

  -- no renewal rule: the window falls back to 7 days. No dues minimum.
  delete from public.notification_rules where org_id = org_a and event = 'renewal_reminder';
  update public.notification_rules set min_amount_paisa = 0
   where org_id = org_a and event = 'dues_reminder';

  insert into public.membership_plans (id, org_id, name, plan_type, price_paisa, duration_days, branch_ids)
  values (plan_a, org_a, 'SN Monthly', 'time', 200000, 30, array[br_a1]);

  insert into public.members (id, org_id, home_branch_id, full_name, phone, archived_at, left_on,
                              notifications_opt_out, date_of_birth) values
    (m_renew,    org_a, br_a1, 'Rita Renew',    '9841100001', null,  null,          false, null),
    (m_far,      org_a, br_a1, 'Farah Far',     '9841100002', null,  null,          false, null),
    (m_renewed,  org_a, br_a1, 'Ravi Renewed',  '9841100003', null,  null,          false, null),
    (m_archived, org_a, br_a1, 'Arun Archived', '9841100004', now(), null,          false, null),
    (m_left,     org_a, br_a1, 'Lila Left',     '9841100005', null,  today_a - 1,   false, null),
    (m_optout,   org_a, br_a1, 'Omar Optout',   '9841100006', null,  null,          true,  null),
    (m_owes,     org_a, br_a1, 'Dipa Owes',     '9841100011', null,  null,          false, null),
    (m_paid,     org_a, br_a1, 'Pema Paid',     '9841100012', null,  null,          false, null),
    (m_nonum,    org_a, br_a1, 'Lal Landline',  '01-5550000', null,  null,          false, null),
    -- 28 years back keeps a 29 February birthday on a real date
    (m_bday,     org_a, br_a1, 'Bina Birthday', '9841100021', null,  null,          false,
                 (today_a - interval '28 years')::date),
    (m_not_bday, org_a, br_a1, 'Nima Notyet',   '9841100022', null,  null,          false,
                 (today_a + 1 - interval '28 years')::date);
  assert (select status from public.members where id = m_left) = 'left', 'precondition: left_on did not make the member left';

  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type,
                                  start_date, end_date, price_paisa, status) values
    (org_a, br_a1, m_renew,    plan_a, 'SN Monthly', 'time', today_a - 27, today_a + 3,  200000, 'active'),
    (org_a, br_a1, m_far,      plan_a, 'SN Monthly', 'time', today_a - 10, today_a + 20, 200000, 'active'),
    (org_a, br_a1, m_renewed,  plan_a, 'SN Monthly', 'time', today_a - 27, today_a + 3,  200000, 'active'),
    (org_a, br_a1, m_renewed,  plan_a, 'SN Monthly', 'time', today_a + 4,  today_a + 33, 200000, 'upcoming'),
    (org_a, br_a1, m_archived, plan_a, 'SN Monthly', 'time', today_a - 27, today_a + 3,  200000, 'active'),
    (org_a, br_a1, m_left,     plan_a, 'SN Monthly', 'time', today_a - 27, today_a + 3,  200000, 'active'),
    (org_a, br_a1, m_optout,   plan_a, 'SN Monthly', 'time', today_a - 27, today_a + 3,  200000, 'active');

  insert into public.invoices (org_id, branch_id, member_id, invoice_no, subtotal_paisa,
                               discount_paisa, total_paisa, paid_paisa, issued_on) values
    (org_a, br_a1, m_owes, 'SN-INV-1', 200000, 0, 200000, 50000,  today_a - 5),
    (org_a, br_a1, m_paid, 'SN-INV-2', 200000, 0, 200000, 200000, today_a - 5),
    (org_a, br_a1, m_nonum, 'SN-INV-3', 200000, 0, 200000, 0,     today_a - 5);

  insert into public.visitors (id, org_id, branch_id, full_name, phone, visited_on, status, source, arrived_at) values
    (v_recent, org_a, br_a1, 'Vera Visitor', '9841100031', today_a - 5,  'new',       'desk', null),
    (v_old,    org_a, br_a1, 'Olga Old',     '9841100032', today_a - 40, 'contacted', 'desk', null),
    (v_lost,   org_a, br_a1, 'Lata Lost',    '9841100033', today_a - 5,  'lost',      'desk', null),
    (v_app,    org_a, br_a1, 'Apu Noshow',   '9841100034', today_a - 5,  'new',       'app',  null);

  -- renewal
  assert exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_renew),
    'renewal: a plan ending in 3 days was left out';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_far),
    'renewal: a plan ending in 20 days was included (default window is 7)';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_renewed),
    'renewal: a member who already renewed was included';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_archived),
    'renewal: an archived member was included';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_left),
    'renewal: a member who left was included';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'renewal_reminder') where member_id = m_optout),
    'renewal: an opted-out member was included';
  select count(*) into n from public.send_now_candidates(org_a, 'renewal_reminder');
  assert n = 1, format('renewal: expected 1 candidate, got %s', n);
  assert (select vars ->> 'days_left' from public.send_now_candidates(org_a, 'renewal_reminder')
          where member_id = m_renew) = '3', 'renewal: days_left is not 3';

  -- dues
  assert exists (select 1 from public.send_now_candidates(org_a, 'dues_reminder') where member_id = m_owes),
    'dues: a member owing money was left out';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'dues_reminder') where member_id = m_paid),
    'dues: a member with nothing due was included';

  -- birthday
  assert exists (select 1 from public.send_now_candidates(org_a, 'birthday_greeting') where member_id = m_bday),
    'birthday: a birthday today was left out';
  select count(*) into n from public.send_now_candidates(org_a, 'birthday_greeting');
  assert n = 1, format('birthday: expected 1 candidate, got %s', n);

  -- visitor follow-up
  assert exists (select 1 from public.send_now_candidates(org_a, 'visitor_follow_up') where visitor_id = v_recent),
    'visitor: an open visitor from 5 days ago was left out';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'visitor_follow_up') where visitor_id = v_old),
    'visitor: a visitor from 40 days ago was included';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'visitor_follow_up') where visitor_id = v_lost),
    'visitor: a lost visitor was included';
  assert not exists (select 1 from public.send_now_candidates(org_a, 'visitor_follow_up') where visitor_id = v_app),
    'visitor: an app booking that never arrived was included';

  -- the front desk can use neither RPC
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.send_now_preview('renewal_reminder');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk could preview a hand send';
  failed := false;
  begin
    perform public.send_notification_now('renewal_reminder', true);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk could send by hand';
  execute 'reset role';

  -- the owner: preview, send, then the recent guard
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  result := public.send_now_preview('renewal_reminder');
  assert (result ->> 'total')::int = 1 and (result ->> 'recent')::int = 0
     and (result ->> 'no_number')::int = 0 and (result ->> 'can_send')::boolean,
    format('preview before sending: %s', result);
  assert result ->> 'sample_name' = 'Rita Renew', format('preview sample is not Rita: %s', result);
  assert result ->> 'sample_body' like '%Rita Renew%' and result ->> 'sample_body' not like '%{{%',
    format('preview body not rendered with the name: %s', result);

  result := public.send_notification_now('renewal_reminder', false);
  assert (result ->> 'queued')::int = 1 and (result ->> 'no_number')::int = 0,
    format('first send: %s', result);
  assert (result ->> 'skipped_recent')::int = 0,
    format('first send reported the people it just queued as skipped_recent: %s', result);

  execute 'reset role';
  select count(*) into n from public.notification_messages
   where org_id = org_a and event = 'renewal_reminder' and member_id = m_renew
     and status = 'queued' and channel = 'sms' and created_by = st_owner
     and to_address = public.normalise_msisdn('9841100001')
     and body like '%Rita Renew%' and body not like '%{{%';
  assert n = 1, 'first send: no rendered, queued SMS row for Rita';
  execute 'set local role authenticated';

  result := public.send_now_preview('renewal_reminder');
  assert (result ->> 'total')::int = 1 and (result ->> 'recent')::int = 1,
    format('preview after sending does not show Rita as recent: %s', result);

  result := public.send_notification_now('renewal_reminder', false);
  assert (result ->> 'queued')::int = 0 and (result ->> 'skipped_recent')::int = 1,
    format('second send without recent: %s', result);

  -- a minute later (the dedupe key is per minute), include the recent ones
  execute 'reset role';
  update public.notification_messages
     set dedupe_key = dedupe_key || ':earlier', created_at = now() - interval '1 hour'
   where org_id = org_a and event = 'renewal_reminder';
  execute 'set local role authenticated';
  result := public.send_notification_now('renewal_reminder', true);
  assert (result ->> 'queued')::int = 1 and (result ->> 'skipped_recent')::int = 0,
    format('send including recent: %s', result);
  execute 'reset role';
  select count(*) into n from public.notification_messages
   where org_id = org_a and event = 'renewal_reminder' and member_id = m_renew and status = 'queued';
  assert n = 2, format('including recent: expected 2 queued rows for Rita, got %s', n);

  -- the other three events render the person's name too
  execute 'set local role authenticated';
  result := public.send_now_preview('dues_reminder');
  assert (result ->> 'total')::int = 2 and (result ->> 'no_number')::int = 1
     and result ->> 'sample_name' = 'Dipa Owes' and result ->> 'sample_body' like '%Dipa Owes%',
    format('dues preview: %s', result);
  -- no usable number: reported in no_number, not inserted as a row
  result := public.send_notification_now('dues_reminder', false);
  assert (result ->> 'queued')::int = 1 and (result ->> 'no_number')::int = 1
     and (result ->> 'skipped_recent')::int = 0, format('dues send: %s', result);
  execute 'reset role';
  assert not exists (select 1 from public.notification_messages
                      where org_id = org_a and event = 'dues_reminder' and member_id = m_nonum),
    'dues send: a member with no usable number got a message row';
  assert exists (select 1 from public.notification_messages
                  where org_id = org_a and event = 'dues_reminder' and member_id = m_owes
                    and status = 'queued' and body like '%Dipa Owes%'),
    'dues send: no queued row for Dipa';
  execute 'set local role authenticated';
  result := public.send_now_preview('birthday_greeting');
  assert result ->> 'sample_body' like '%Bina Birthday%', format('birthday preview: %s', result);
  result := public.send_now_preview('visitor_follow_up');
  assert (result ->> 'total')::int = 1 and result ->> 'sample_body' like '%Vera Visitor%',
    format('visitor preview: %s', result);
  result := public.send_notification_now('visitor_follow_up', false);
  assert (result ->> 'queued')::int = 1, format('visitor send: %s', result);
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  assert exists (select 1 from public.notification_messages
                  where org_id = org_a and event = 'visitor_follow_up' and visitor_id = v_recent
                    and status = 'queued' and body like '%Vera Visitor%'),
    'visitor send: no queued row for Vera';

  -- teardown
  delete from public.orgs where id = org_a;
  raise notice 'send_now.sql: all assertions passed';
end $$;
select 'send_now: all assertions passed' as result;
