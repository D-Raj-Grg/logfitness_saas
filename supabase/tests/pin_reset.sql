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

  -- Task 2: asking (as the Edge Function) ---------------------------------------
  execute 'set local role service_role';
  r  := public.public_pin_reset_request('rho-reset-test', '9841199999');  -- nobody
  r2 := public.public_pin_reset_request('rho-reset-test', '9841100001');  -- m1
  assert r = r2, format('unknown %s and known %s answers differ', r, r2);
  assert r = '{"result":"ok","mode":"desk"}'::jsonb, format('setting off answered %s', r);
  r := public.public_pin_reset_request('no-such-gym-xyz', '9841100001');
  assert r = '{"result":"ok","mode":"desk"}'::jsonb, format('unknown org answered %s', r);
  perform public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';

  select count(*) into n from public.pin_reset_requests where org_id = org_a;
  assert n = 1, format('expected one request in org A, got %s', n);
  select * into req from public.pin_reset_requests where member_id = m1;
  assert req.status = 'pending' and req.request_count = 2,
    format('re-ask: status %s count %s', req.status, req.request_count);
  select count(*) into n from public.notification_messages where member_id = m1;
  assert n = 0, 'setting off still texted a PIN';

  -- not callable by signed-in users or anon
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.public_pin_reset_request('rho-reset-test', '9841100001');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'staff can call public_pin_reset_request';
  execute 'reset role';

  -- auto on but no way to send SMS: desk mode, nothing queued
  update public.orgs set settings = coalesce(settings, '{}'::jsonb) || '{"pin_reset_auto_sms": true}'
   where id = org_a;
  execute 'set local role service_role';
  r := public.public_pin_reset_request('rho-reset-test', '9841100002');
  execute 'reset role';
  assert r = '{"result":"ok","mode":"desk"}'::jsonb, format('no SMS route answered %s', r);
  select count(*) into n from public.notification_messages where member_id = m2;
  assert n = 0, 'texted with no SMS route';
  select count(*) into n from public.pin_reset_requests where member_id = m2 and status = 'pending';
  assert n = 1, 'no pending request for m2';

  -- auto on with a gateway: the PIN is texted, the request closes
  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'RhoReset');
  execute 'set local role service_role';
  r := public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';
  assert r = '{"result":"ok","mode":"sms"}'::jsonb, format('auto answered %s', r);
  select * into req from public.pin_reset_requests where member_id = m1;
  assert req.status = 'done' and req.delivery = 'sms', format('auto: %s / %s', req.status, req.delivery);
  select count(*) into n from public.notification_messages
   where member_id = m1 and event = 'pin_reset' and status = 'queued' and to_address = '9841100001';
  assert n = 1, format('auto queued %s PIN messages', n);
  select m.body into body from public.notification_messages m where m.member_id = m1 and m.event = 'pin_reset';
  assert body ~ '^Rho Fitness: your new app PIN is [0-9]{6}\. Didn''t ask for it\? Call reception\.$',
    format('SMS body: %s', body);
  pin := substring(body from 'PIN is ([0-9]{6})');
  r := public.verify_member_pin(m1, pin);
  assert r->>'result' = 'ok', format('texted PIN does not verify: %s', r);

  -- asking again the same day: no second SMS, a pending request for the desk
  execute 'set local role service_role';
  r := public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';
  assert r = '{"result":"ok","mode":"sms"}'::jsonb, format('second auto answered %s', r);
  select count(*) into n from public.notification_messages where member_id = m1 and event = 'pin_reset';
  assert n = 1, format('second ask in a day texted again (%s messages)', n);
  select count(*) into n from public.pin_reset_requests where member_id = m1 and status = 'pending';
  assert n = 1, 'second ask left no pending request';
  r := public.verify_member_pin(m1, pin);
  assert r->>'result' = 'ok', 'second ask changed the PIN';

  -- Task 2: the desk sends by SMS ------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  r := public.send_member_pin_sms(m1);
  assert r = '{"result":"ok","to":"98411xxxxx"}'::jsonb, format('desk send answered %s', r);
  assert r::text !~ '[0-9]{6}', 'desk send returned the PIN';
  failed := false;
  begin
    perform public.send_member_pin_sms(m2);  -- branch 2
  exception when no_data_found then failed := true;
  end;
  assert failed, 'desk of branch 1 texted a branch-2 member';
  failed := false;
  begin
    perform public.send_member_pin_sms(m3);  -- phone 12345
  exception when check_violation then failed := true;
  end;
  assert failed, 'texted a member with no valid mobile';
  -- a queued PIN SMS is invisible to staff
  select count(*) into n from public.notification_messages where member_id = m1;
  assert n = 0, format('desk sees %s queued PIN messages', n);
  execute 'reset role';

  -- both m1 rows share one created_at inside this transaction: assert by content
  select count(*) into n from public.pin_reset_requests where member_id = m1 and status = 'pending';
  assert n = 0, 'desk send left the request pending';
  select count(*) into n from public.pin_reset_requests
   where member_id = m1 and status = 'done' and delivery = 'sms' and handled_by = st_desk;
  assert n = 1, 'desk send did not close the request as sms by the desk';
  select count(*) into n from public.notification_messages where member_id = m1 and event = 'pin_reset';
  assert n = 2, format('desk send: %s messages', n);

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_tr::text,
    'staff_role', 'trainer', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.send_member_pin_sms(m1);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a trainer texted a PIN';
  execute 'reset role';

  -- once sent, staff see it with the PIN blanked
  update public.notification_messages set status = 'sent', sent_at = now()
   where member_id = m1 and event = 'pin_reset';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.notification_messages
   where member_id = m1 and notification_messages.body like '%PIN is ******.%' and notification_messages.body !~ '[0-9]{6}';
  assert n = 2, format('desk sees %s scrubbed messages', n);
  execute 'reset role';

  -- Task 2: the desk hands one over, or dismisses --------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk2::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a2::text)
  )::text, true);
  execute 'set local role authenticated';
  perform public.set_member_pin(m2);
  execute 'reset role';
  select * into req from public.pin_reset_requests where member_id = m2;
  assert req.status = 'done' and req.delivery = 'desk' and req.handled_by = st_desk2,
    format('hand-over left %s / %s / %s', req.status, req.delivery, req.handled_by);

  -- auto-send off again, so this ask waits for the desk instead of being texted
  update public.orgs set settings = settings || '{"pin_reset_auto_sms": false}' where id = org_a;
  execute 'set local role service_role';
  perform public.public_pin_reset_request('rho-reset-test', '9841100002');
  execute 'reset role';
  select * into req from public.pin_reset_requests where member_id = m2 and status = 'pending';
  assert found, 'no new pending request for m2';
  execute 'set local role authenticated';
  perform public.handle_pin_reset_request(req.id);
  failed := false;
  begin
    perform public.handle_pin_reset_request(req.id);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a handled request was dismissed twice';
  execute 'reset role';
  select * into req from public.pin_reset_requests where id = req.id;
  assert req.status = 'rejected' and req.handled_by = st_desk2, format('dismiss left %s', req.status);

  -- Task 2: the setting -----------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  r := public.set_org_setting('pin_reset_auto_sms', 'false'::jsonb);
  assert r->'pin_reset_auto_sms' = 'false'::jsonb, format('setting not saved: %s', r);
  failed := false;
  begin
    perform public.set_org_setting('pin_reset_auto_sms', '"yes"'::jsonb);
  exception when sqlstate '22023' then failed := true;
  end;
  assert failed, 'pin_reset_auto_sms took a string';
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1::text)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.set_org_setting('pin_reset_auto_sms', 'true'::jsonb);
  exception when sqlstate '42501' then failed := true;
  end;
  assert failed, 'a manager changed pin_reset_auto_sms';
  execute 'reset role';

  -- cleanup -------------------------------------------------------------------
  delete from public.orgs where id in (org_a, org_b);
  raise notice 'pin_reset: all assertions passed';
end;
$$;

-- Hardening (security review): the owner's Phone page never shows a queued
-- PIN, 'failed' is scrubbed, and a scrubbed PIN SMS cannot be re-queued.
do $$
declare
  org_a uuid := 'e1e1e1e1-1111-1111-1111-111111111111';
  br_a1 uuid := 'e1b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'e1000000-0000-0000-0000-00000000000f';
  m1 uuid; t text; failed boolean; n int;
begin
  insert into public.orgs (id, name, slug, settings) values (org_a, 'Rho Fitness', 'rho-reset-test', '{"pin_reset_auto_sms": true}');
  insert into public.branches (id, org_id, name) values (br_a1, org_a, 'Rho One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'R Owner', 'owner@rho-reset.test', 'owner', '{}', 'active');
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Reset One', '9841100001') returning id into m1;
  insert into public.notification_providers (org_id, channel, provider, sender_id)
    values (org_a, 'sms', 'log_only', 'RhoReset');
  execute 'set local role service_role';
  perform public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';
  t := public.phone_thread('9841100001', 50)::text;
  assert t like '%PIN is ******%' and t !~ 'PIN is [0-9]{6}', 'phone_thread shows the PIN';
  t := public.phone_conversations(null, 50)::text;
  assert t !~ 'PIN is [0-9]{6}', 'phone_conversations shows the PIN';
  execute 'reset role';

  update public.notification_messages set status = 'failed' where member_id = m1;
  select count(*) into n from public.notification_messages where member_id = m1 and body !~ '[0-9]{6}';
  assert n = 1, 'failed PIN SMS not scrubbed';
  failed := false;
  begin
    update public.notification_messages set status = 'queued' where member_id = m1;
  exception when check_violation then failed := true;
  end;
  assert failed, 'scrubbed PIN SMS re-queued';

  -- a texted PIN clears the current lock but keeps lock_level
  update public.member_pins set failed_attempts = 5, locked_until = now() + interval '30 minutes', lock_level = 2
   where member_id = m1;
  perform public.pin_reset_issue_sms(m1, null);
  assert (select lock_level = 2 and failed_attempts = 0 and locked_until is null
            from public.member_pins where member_id = m1),
    'texted PIN reset lock_level or kept the lockout';

  delete from public.orgs where id = org_a;
  raise notice 'pin_reset hardening: all assertions passed';
end;
$$;

-- Final review: caps never drop a real ask; a failed PIN text re-opens it.
do $$
declare
  org_a uuid := 'e1e1e1e1-1111-1111-1111-111111111111';
  br_a1 uuid := 'e1b00000-0000-0000-0000-000000000001';
  m1 uuid; m2 uuid; n int; i int; mid uuid;
begin
  insert into public.orgs (id, name, slug, settings) values (org_a, 'Rho Fitness', 'rho-reset-test', '{"pin_reset_auto_sms": true}');
  insert into public.branches (id, org_id, name) values (br_a1, org_a, 'Rho One');
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, br_a1, 'Reset One', '9841100001') returning id into m1;
  insert into public.members (org_id, home_branch_id, full_name, phone) values (org_a, br_a1, 'Reset Two', '9841100002') returning id into m2;
  insert into public.notification_providers (org_id, channel, provider, sender_id) values (org_a, 'sms', 'log_only', 'RhoReset');

  -- org cap (30 asks/hour) reached: filed, not texted
  for i in 1..30 loop
    insert into public.members (org_id, home_branch_id, full_name, phone)
      values (org_a, br_a1, 'Flood ' || i, '98412' || lpad(i::text, 5, '0')) returning id into mid;
    insert into public.pin_reset_requests (org_id, member_id) values (org_a, mid);
  end loop;
  execute 'set local role service_role';
  perform public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';
  select count(*) into n from public.pin_reset_requests where member_id = m1 and status = 'pending';
  assert n = 1, 'a real ask was dropped at the org cap';
  select count(*) into n from public.notification_messages where member_id = m1;
  assert n = 0, 'texted a PIN past the org cap';

  -- daily cap (20 PIN texts/day) reached: filed, not texted
  delete from public.pin_reset_requests where org_id = org_a;
  for i in 1..20 loop
    insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'pin_reset', '9841299999', 'x: PIN ******', 'cap-test-' || i);
  end loop;
  execute 'set local role service_role';
  perform public.public_pin_reset_request('rho-reset-test', '9841100002');
  execute 'reset role';
  select count(*) into n from public.notification_messages where member_id = m2;
  assert n = 0, 'texted past the daily auto-SMS cap';
  select count(*) into n from public.pin_reset_requests where member_id = m2 and status = 'pending';
  assert n = 1, 'daily cap dropped the request';

  -- a failed PIN text re-opens the request
  delete from public.notification_messages where org_id = org_a;
  execute 'set local role service_role';
  perform public.public_pin_reset_request('rho-reset-test', '9841100001');
  execute 'reset role';
  select count(*) into n from public.pin_reset_requests where member_id = m1 and status = 'pending';
  assert n = 0, 'auto send left m1 pending';
  update public.notification_messages set status = 'failed' where member_id = m1;
  select count(*) into n from public.pin_reset_requests where member_id = m1 and status = 'pending';
  assert n = 1, 'a failed PIN text did not re-open the request';

  delete from public.orgs where id = org_a;
  raise notice 'pin_reset caps: all assertions passed';
end;
$$;
