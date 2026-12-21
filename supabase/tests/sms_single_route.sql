-- SMS single route, no fallback (migration 20261210010000_sms_single_route):
-- sms_route / sms_retry_max / sms_give_up_hours settings (owner only, range
-- checks), sms_route derivation and cross-tenant read, a SIM-route SMS stays
-- queued while the modem is offline and the gateway batch never takes it, the
-- SIM claims it once online, a gateway-route SMS is never claimed by the SIM,
-- failure reports back off then fail after sms_retry_max, a permanent error
-- fails at once, an invalid number fails, the give-up sweep, and "Send again"
-- resets the row and follows a route switch.
--
-- Seeds two orgs, asserts, then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sms_single_route.sql

do $$
declare
  org_a uuid := 'dadadada-6666-6666-6666-666666666666';
  org_b uuid := 'dbdbdbdb-7777-7777-7777-777777777777';
  br_a1 uuid := 'dab00000-0000-0000-0000-000000000001';
  br_b1 uuid := 'dbb00000-0000-0000-0000-000000000001';
  st_owner uuid := 'da000000-0000-0000-0000-00000000000f';
  st_desk  uuid := 'da000000-0000-0000-0000-00000000000d';
  st_b_owner uuid := 'db000000-0000-0000-0000-00000000000f';
  v_key text := 'lgd_singleroutetestkey_00000000000000000000';
  v_hash text;
  dev uuid;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid; m6 uuid;
  result jsonb;
  rec record;
  failed boolean;
  bad jsonb;
begin
  -- fixtures ---------------------------------------------------------------------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Single Route Gym', 'single-route-test'),
    (org_b, 'Other Route Gym', 'other-route-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Route One'), (br_b1, org_b, 'Other One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'SR Owner', 'owner@singleroute.test', 'owner', '{}', 'active'),
    (st_desk,  org_a, 'SR Desk',  'desk@singleroute.test',  'front_desk', array[br_a1], 'active'),
    (st_b_owner, org_b, 'OR Owner', 'owner@otherroute.test', 'owner', '{}', 'active');

  -- org A has both a paid gateway (log_only, so it completes offline) and a modem
  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'SRGym');
  v_hash := encode(extensions.digest(v_key, 'sha256'), 'hex');
  insert into public.devices (org_id, branch_id, name, key_hash, key_prefix, created_by, sms_modem, key_owner_only)
  values (org_a, br_a1, 'Women gate', v_hash, left(v_key, 8), st_owner, true, true)
  returning id into dev;
  insert into public.sms_modems (device_id, org_id) values (dev, org_a);

  -- 1. derivation and defaults -------------------------------------------------------
  assert public.sms_route(org_a) = 'sim', 'an org with an enabled modem does not derive sim';
  assert public.sms_route(org_b) = 'gateway', 'an org without a modem does not derive gateway';
  assert public.sms_retry_max(org_a) = 4 and public.sms_give_up_hours(org_a) = 24,
    'defaults are not 4 tries / 24 hours';
  assert public.sms_retry_backoff(1) = interval '1 minute'
     and public.sms_retry_backoff(2) = interval '5 minutes'
     and public.sms_retry_backoff(3) = interval '15 minutes'
     and public.sms_retry_backoff(4) = interval '60 minutes'
     and public.sms_retry_backoff(9) = interval '60 minutes',
    'backoff is not 1, 5, 15, 60, 60';
  assert public.sms_error_is_permanent('+CMS ERROR: 1')
     and public.sms_error_is_permanent('+CMS ERROR: 21')
     and public.sms_error_is_permanent('Invalid number')
     and public.sms_error_is_permanent('number barred by operator')
     and public.sms_error_is_permanent('Unassigned number')
     and not public.sms_error_is_permanent('+CMS ERROR: 10')
     and not public.sms_error_is_permanent('+CMS ERROR: 210')
     and not public.sms_error_is_permanent('+CMS ERROR: 500')
     and not public.sms_error_is_permanent('no carrier')
     and not public.sms_error_is_permanent(null),
    'permanent error classification is wrong';

  -- grants: the route is readable by staff; the rest is internal
  assert has_function_privilege('authenticated', 'public.sms_route(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.sms_route(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_retry_max(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_give_up_hours(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.sweep_sms_give_up()', 'execute')
     and not has_function_privilege('anon', 'public.sweep_sms_give_up()', 'execute'),
    'sms routing grants are wrong';

  -- 2. settings: owner only, range checked ---------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.set_org_setting('sms_route', '"gateway"');
  exception when sqlstate '42501' then failed := true;
  end;
  assert failed, 'front desk set sms_route';
  failed := false;
  begin
    perform public.set_org_setting('sms_retry_max', '3');
  exception when sqlstate '42501' then failed := true;
  end;
  assert failed, 'front desk set sms_retry_max';
  assert public.sms_route(org_a) = 'sim', 'front desk cannot read its own org''s route';
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  foreach bad in array array[
    jsonb_build_object('k', 'sms_route', 'v', 'both'),
    jsonb_build_object('k', 'sms_route', 'v', 1),
    jsonb_build_object('k', 'sms_retry_max', 'v', 0),
    jsonb_build_object('k', 'sms_retry_max', 'v', 11),
    jsonb_build_object('k', 'sms_retry_max', 'v', '4'),
    jsonb_build_object('k', 'sms_retry_max', 'v', 2.5),
    jsonb_build_object('k', 'sms_give_up_hours', 'v', 0),
    jsonb_build_object('k', 'sms_give_up_hours', 'v', 73)
  ] loop
    failed := false;
    begin
      perform public.set_org_setting(bad ->> 'k', bad -> 'v');
    exception when sqlstate '22023' then failed := true;
    end;
    assert failed, format('set_org_setting accepted %s', bad);
  end loop;
  result := public.set_org_setting('sms_route', '"sim"');
  result := public.set_org_setting('sms_retry_max', '2');
  result := public.set_org_setting('sms_give_up_hours', '24');
  assert result ->> 'sms_route' = 'sim' and (result ->> 'sms_retry_max')::int = 2
     and (result ->> 'sms_give_up_hours')::int = 24,
    format('settings not stored: %s', result);
  execute 'reset role';
  assert public.sms_retry_max(org_a) = 2, 'stored sms_retry_max not read';

  -- cross-tenant: org B's owner gets nothing for org A
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  assert public.sms_route(org_a) is null, 'org B read org A''s sms_route';
  assert public.sms_route(org_b) = 'gateway', 'org B cannot read its own route';
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);

  -- 3. SIM route + modem offline: stays queued; the batch never takes it ---------------
  assert public.sms_modem_online(org_a) is null, 'precondition: modem offline';
  assert public.org_can_send(org_a, 'sms'), 'sim route with an enabled modem cannot send';
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, 'sms', 'test_message', '9841000001', 'one', 'sr:1', now() - interval '3 hours')
    returning id into m1;
  assert public.sms_left_for_sim(org_a, 'sms', 0, now() - interval '3 hours', '9841000001'),
    'a 3-hour-old SMS was not left for the SIM';
  assert public.sms_left_for_sim(org_a, 'sms', 9, now(), '9841000001'),
    'SIM attempts still matter to the routing';
  assert not public.sms_left_for_sim(org_a, 'email', 0, now(), 'a@b.test'), 'email was left for the SIM';
  perform public.send_notification_batch(500);
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'queued' and rec.route is null and rec.attempts = 0 and rec.provider is null,
    format('the gateway batch touched a SIM-route SMS: %s', to_jsonb(rec));

  -- 4. modem online: the SIM claims it ---------------------------------------------------
  update public.sms_modems
     set last_seen_at = now(), sim_state = 'READY', reg_state = 'home'
   where device_id = dev;
  assert public.sms_modem_online(org_a) = dev, 'precondition: modem online';
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  execute 'reset role';
  assert jsonb_array_length(result -> 'messages') = 1 and (result #>> '{messages,0,id}')::uuid = m1,
    format('the SIM did not claim the queued SMS: %s', result);
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'sending' and rec.route = 'sim' and rec.provider = 'device_sim'
     and rec.device_id = dev and rec.attempts = 1 and rec.sim_attempts = 1,
    format('claimed row: %s', to_jsonb(rec));

  -- 5. failure: back off, then fail after sms_retry_max (2) -----------------------------
  execute 'set local role service_role';
  result := public.sms_modem_report(v_hash, jsonb_build_array(
    jsonb_build_object('id', m1, 'ok', false, 'error', 'no carrier')));
  execute 'reset role';
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'queued' and rec.last_error = 'no carrier'
     and rec.next_attempt_at > now() + interval '50 seconds'
     and rec.next_attempt_at <= now() + interval '1 minute',
    format('first failure did not back off 1 minute: %s', to_jsonb(rec));
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  execute 'reset role';
  assert result -> 'messages' = '[]'::jsonb, format('a backed-off row was claimed early: %s', result);
  update public.notification_messages set next_attempt_at = now() where id = m1;
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  assert (result #>> '{messages,0,id}')::uuid = m1, format('second claim: %s', result);
  result := public.sms_modem_report(v_hash, jsonb_build_array(
    jsonb_build_object('id', m1, 'ok', false, 'error', 'no carrier')));
  execute 'reset role';
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'failed' and rec.attempts = 2 and rec.last_error = 'Gave up after 2 tries: no carrier',
    format('not failed after sms_retry_max: %s', to_jsonb(rec));

  -- 6. permanent error: failed at once ---------------------------------------------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '9841000002', 'two', 'sr:2')
    returning id into m2;
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  assert (result #>> '{messages,0,id}')::uuid = m2, format('claim m2: %s', result);
  result := public.sms_modem_report(v_hash, jsonb_build_array(
    jsonb_build_object('id', m2, 'ok', false, 'error', '+CMS ERROR: 21')));
  execute 'reset role';
  select * into rec from public.notification_messages where id = m2;
  assert rec.status = 'failed' and rec.attempts = 1 and rec.last_error = '+CMS ERROR: 21',
    format('a permanent error was retried: %s', to_jsonb(rec));

  -- 7. invalid number: failed by the sweep ----------------------------------------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '01-5550000', 'landline', 'sr:3')
    returning id into m3;
  perform public.send_notification_batch(500);
  select * into rec from public.notification_messages where id = m3;
  assert rec.status = 'failed' and rec.last_error = 'Not a valid phone number' and rec.route is null,
    format('an invalid number was not failed: %s', to_jsonb(rec));

  -- 8. give-up sweep ----------------------------------------------------------------------
  -- modem online: a generic give-up
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key,
                                            retry_window_started_at)
    values (org_a, 'sms', 'test_message', '9841000005', 'five', 'sr:5', now() - interval '25 hours')
    returning id into m5;
  perform public.sweep_sms_give_up();
  select * into rec from public.notification_messages where id = m5;
  assert rec.status = 'failed' and rec.last_error = 'Gave up after 24 hours',
    format('give-up with the modem online: %s', to_jsonb(rec));
  -- modem offline: says the SIM was offline
  update public.sms_modems set last_seen_at = now() - interval '10 minutes' where device_id = dev;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key,
                                            retry_window_started_at)
    values (org_a, 'sms', 'test_message', '9841000004', 'four', 'sr:4', now() - interval '25 hours')
    returning id into m4;
  perform public.send_notification_batch(500);
  select * into rec from public.notification_messages where id = m4;
  assert rec.status = 'failed' and rec.last_error = 'SIM offline for 24 hours',
    format('give-up with the modem offline: %s', to_jsonb(rec));
  update public.sms_modems set last_seen_at = now() where device_id = dev;

  -- 9. gateway route: the SIM never claims ----------------------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  perform public.set_org_setting('sms_route', '"gateway"');
  execute 'reset role';
  assert public.sms_route(org_a) = 'gateway', 'route switch not read';
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '9841000006', 'six', 'sr:6')
    returning id into m6;
  assert not public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000006'),
    'a gateway-route SMS was left for the SIM';
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  execute 'reset role';
  assert result -> 'messages' = '[]'::jsonb, format('the SIM claimed a gateway-route SMS: %s', result);
  perform public.send_notification_batch(500);
  select * into rec from public.notification_messages where id = m6;
  assert rec.status = 'sent' and rec.route = 'gateway' and rec.provider = 'log_only',
    format('gateway route did not send: %s', to_jsonb(rec));

  -- 10. "Send again" resets the row and follows the new route --------------------------
  update public.notification_messages
     set sim_refs = array[5]::smallint[], delivery_status = 'failed'
   where id = m1;
  execute 'set local role authenticated';
  perform public.retry_notification(m1);
  execute 'reset role';
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'queued' and rec.attempts = 0 and rec.sim_attempts = 0
     and rec.route is null and rec.provider is null and rec.device_id is null
     and rec.request_id is null and rec.delivery_status is null and rec.sim_refs is null
     and rec.last_error is null and rec.retry_window_started_at > now() - interval '1 minute'
     and rec.next_attempt_at <= now(),
    format('retry_notification did not reset the row: %s', to_jsonb(rec));
  perform public.send_notification_batch(500);
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'sent' and rec.route = 'gateway' and rec.provider = 'log_only',
    format('the retried row did not follow the gateway route: %s', to_jsonb(rec));

  -- 11. org_can_send follows the route ----------------------------------------------------
  delete from public.notification_providers where org_id = org_a;
  assert not public.org_can_send(org_a, 'sms'), 'gateway route without a provider can send';
  execute 'set local role authenticated';
  perform public.set_org_setting('sms_route', '"sim"');
  execute 'reset role';
  assert public.org_can_send(org_a, 'sms'), 'sim route with an enabled modem cannot send';
  update public.sms_modems set enabled = false where device_id = dev;
  assert not public.org_can_send(org_a, 'sms'), 'sim route with a disabled modem can send';

  -- 12. the give-up clock starts at the send time, not at insert -------------------------
  --     (20261210020000): a reminder queued at night for later, or an announcement
  --     scheduled days ahead, is not failed before it is due.
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key,
                                            next_attempt_at)
    values (org_a, 'sms', 'test_message', '9841000007', 'seven', 'sr:7', now() + interval '3 days')
    returning id into m2;
  select * into rec from public.notification_messages where id = m2;
  assert rec.retry_window_started_at >= now() + interval '3 days' - interval '1 second',
    format('the window did not start at the send time: %s', to_jsonb(rec));
  perform public.sweep_sms_give_up();
  select * into rec from public.notification_messages where id = m2;
  assert rec.status = 'queued', format('a future SMS was given up: %s', to_jsonb(rec));

  -- 13. a lowered retry limit fails rows already over it, with the tries reason --------
  update public.notification_messages
     set attempts = 3, last_error = 'network'
   where id = m2;
  execute 'set local role authenticated';
  perform public.set_org_setting('sms_retry_max', '2');
  execute 'reset role';
  perform public.sweep_sms_give_up();
  select * into rec from public.notification_messages where id = m2;
  assert rec.status = 'failed' and rec.last_error = 'Gave up after 3 tries: network',
    format('a row over the lowered limit was not failed: %s', to_jsonb(rec));

  -- teardown -----------------------------------------------------------------------------
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'sms_single_route.sql: all assertions passed';
end $$;
select 'sms_single_route: all assertions passed' as result;
