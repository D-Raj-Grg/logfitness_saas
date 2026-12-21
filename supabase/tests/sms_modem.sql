-- SIM SMS gateway (docs/sms-modem.md): console RPCs and who may call them, RLS
-- and cross-tenant refusals, device auth (unknown / not a modem / disabled),
-- heartbeat, the single-route rule send_notification_batch obeys (no fallback
-- since 20261210010000_sms_single_route: a SIM-route SMS waits for the SIM
-- through daily limit, failures and offline spells), claim (own org only,
-- daily limit, paused/disabled, backoff), report ok/fail, the stale
-- device_sim reaper, and the command queue (queue -> heartbeat picks -> done,
-- lazy expiry).
--
-- Seeds two orgs, drives the real RPCs as real personas, asserts, then removes
-- its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sms_modem.sql

do $$
declare
  org_a uuid := 'd5d5d5d5-1111-1111-1111-111111111111';
  org_b uuid := 'd6d6d6d6-2222-2222-2222-222222222222';
  br_a1 uuid := 'd5b00000-0000-0000-0000-000000000001';
  br_b1 uuid := 'd6b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'd5000000-0000-0000-0000-00000000000f';
  st_mgr uuid := 'd5000000-0000-0000-0000-00000000000e';
  st_desk  uuid := 'd5000000-0000-0000-0000-00000000000d';
  st_b_owner uuid := 'd6000000-0000-0000-0000-00000000000f';

  dev_a uuid; dev_plain uuid; dev_off uuid; dev_b uuid;
  hash_a text; hash_a_mgr text; hash_plain text; hash_plain_old text; hash_off text; hash_b text;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid; m_old uuid; m_badno uuid; m_b uuid;
  cmd_bal uuid; cmd_sms uuid; cmd_old uuid;
  result jsonb;
  status_ok jsonb := '{"fw":"8266-1.1.0","csq":18,"operator":"NTC","sim_state":"READY","reg_state":"home","paused":false,"last_error":null}';
  n integer;
  t text;
  failed boolean;
  rec record;
begin
  -- fixtures ---------------------------------------------------------------------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Sim Fitness', 'sim-modem-test'),
    (org_b, 'Other Gyms', 'other-modem-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Sim One'), (br_b1, org_b, 'Other One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'Sim Owner', 'owner@sim.test', 'owner', '{}', 'active'),
    (st_desk,  org_a, 'Sim Desk',  'desk@sim.test',  'front_desk', array[br_a1], 'active'),
    (st_mgr,   org_a, 'Sim Manager', 'mgr@sim.test', 'manager', array[br_a1], 'active'),
    (st_b_owner, org_b, 'Other Owner', 'owner@other.test', 'owner', '{}', 'active');

  -- org A also has a paid gateway (log_only); its route is still the SIM (derived:
  -- it has a modem), and the gateway must never take its SMS
  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'SimGym');

  -- 1. console: register readers, flag one as a modem ----------------------------
  -- a manager registers the reader that becomes the modem, so has seen its key
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  result := public.register_device(br_a1, 'Women gate');
  dev_a := (result ->> 'device_id')::uuid;
  hash_a_mgr := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';

  result := public.register_device(br_a1, 'Main door');
  dev_plain := (result ->> 'device_id')::uuid;
  hash_plain := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  result := public.register_device(br_a1, 'Old door');
  dev_off := (result ->> 'device_id')::uuid;
  hash_off := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');

  -- no command for a reader without a SIM
  failed := false;
  begin
    perform public.queue_device_command(dev_a, 'restart_sim', '{}');
  exception when check_violation then failed := true;
  end;
  assert failed, 'queue_device_command accepted a device without sms_modem';

  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, true, 100, 10, 2, null);
  exception when check_violation then failed := true;
  end;
  assert failed, 'update_sms_modem_settings accepted a device without sms_modem';

  result := public.set_device_sms_modem(dev_a, true);
  assert (result ->> 'sms_modem')::boolean and not (result ? 'key_hash'),
    format('set_device_sms_modem returned %s', result);
  -- becoming a modem needs a new key (a manager has seen the old one); it waits
  -- until the reader first uses it
  assert result ? 'key' and encode(extensions.digest(result ->> 'key', 'sha256'), 'hex') <> hash_a_mgr,
    'turning sms_modem on did not issue a new key';
  hash_a := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  select count(*) into n from public.sms_modems where device_id = dev_a;
  assert n = 1, 'turning sms_modem on did not create the sms_modems row (or staff cannot read it)';
  select sm.daily_limit, sm.fallback_after_min, sm.max_sim_attempts, sm.enabled into rec
  from public.sms_modems sm where sm.device_id = dev_a;
  assert rec.daily_limit = 300 and rec.fallback_after_min = 10 and rec.max_sim_attempts = 2 and rec.enabled,
    'sms_modems defaults are wrong';

  result := public.update_sms_modem_settings(dev_a, null, 3, null, null, '*400#');
  assert (result ->> 'daily_limit')::int = 3 and result ->> 'balance_ussd' = '*400#'
     and (result ->> 'max_sim_attempts')::int = 2,
    format('update_sms_modem_settings returned %s', result);

  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, null, 5000, null, null, null);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a daily limit of 5000 was accepted';
  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, null, null, null, null, 'balance please');
  exception when check_violation then failed := true;
  end;
  assert failed, 'a bad USSD code was accepted';

  -- send pacing (20261210051000): defaults 30 s / 30 min, ranges enforced, null keeps
  select sm.send_gap_sec, sm.network_pause_min into rec from public.sms_modems sm where sm.device_id = dev_a;
  assert rec.send_gap_sec = 30 and rec.network_pause_min = 30, 'send pacing defaults are wrong';
  result := public.update_sms_modem_settings(dev_a, p_send_gap_sec => 45, p_network_pause_min => 0);
  assert (result ->> 'send_gap_sec')::int = 45 and (result ->> 'network_pause_min')::int = 0
     and (result ->> 'daily_limit')::int = 3 and result ->> 'balance_ussd' = '*400#',
    format('pacing update: %s', result);
  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, p_send_gap_sec => 4);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a 4 s send gap was accepted';
  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, p_network_pause_min => 241);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a 241 min network pause was accepted';

  -- staff cannot write the new tables directly
  failed := false;
  begin
    update public.sms_modems set daily_limit = 2000 where device_id = dev_a;
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'staff updated sms_modems directly';
  failed := false;
  begin
    insert into public.device_commands (org_id, device_id, command) values (org_a, dev_a, 'restart_sim');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'staff inserted a device command directly';

  result := public.update_device(dev_off, null, 'disabled');
  execute 'reset role';

  select count(*) into n from public.audit_log
  where org_id = org_a and entity = 'devices' and entity_id = dev_a::text
    and after = '{"sms_modem": true, "new_key_waiting": true}'::jsonb and actor_staff_id = st_owner;
  assert n = 1, 'the sms_modem toggle was not audited';
  select count(*) into n from public.audit_log
  where org_id = org_a and entity = 'sms_modems' and entity_id = dev_a::text
    and (before ->> 'daily_limit')::int = 300 and (after ->> 'daily_limit')::int = 3;
  assert n = 1, 'the settings change was not audited';

  -- desk staff: may read, may not change
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.sms_modems where device_id = dev_a;
  assert n = 1, 'front desk cannot read its org''s modem';
  failed := false;
  begin
    perform public.set_device_sms_modem(dev_plain, true);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk flagged a device as a modem';
  failed := false;
  begin
    perform public.queue_device_command(dev_a, 'restart_sim', '{}');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'front desk queued a device command';
  execute 'reset role';

  -- manager: SMS routing is owner-only (a modem reads every SMS of the org)
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text,
    'staff_role', 'manager', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.set_device_sms_modem(dev_plain, true);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager flagged a device as a modem';
  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, true, 50, null, null, null);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager changed modem settings';
  failed := false;
  begin
    perform public.queue_device_command(dev_a, 'test_sms', '{"to":"9841000001"}');
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager queued a modem command';
  failed := false;
  begin
    perform public.rotate_device_key(dev_a);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'a manager rotated the key of an SMS modem';
  -- a plain door reader's key is still the manager's to rotate
  result := public.rotate_device_key(dev_plain);
  assert result ? 'key', 'a manager could not rotate a door reader key';
  hash_plain_old := hash_plain;
  hash_plain := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';

  -- org B: registers its own modem; cannot see or touch org A's
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  result := public.register_device(br_b1, 'Other gate');
  dev_b := (result ->> 'device_id')::uuid;
  hash_b := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  -- registered by the owner: the key is already owner-only and stays
  result := public.set_device_sms_modem(dev_b, true);
  assert not (result ? 'key'), 'turning sms_modem on replaced an owner-only key';

  select count(*) into n from public.sms_modems where org_id = org_a;
  assert n = 0, 'org B can read org A''s sms_modems';
  failed := false;
  begin
    perform public.queue_device_command(dev_a, 'restart_sim', '{}');
  exception when no_data_found then failed := true;
  end;
  assert failed, 'org B queued a command on org A''s device';
  failed := false;
  begin
    perform public.update_sms_modem_settings(dev_a, false, null, null, null, null);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'org B changed org A''s modem settings';
  failed := false;
  begin
    perform public.set_device_sms_modem(dev_a, false);
  exception when no_data_found then failed := true;
  end;
  assert failed, 'org B toggled org A''s device';
  execute 'reset role';

  -- 2. grants -------------------------------------------------------------------------
  assert has_function_privilege('service_role', 'public.sms_modem_heartbeat(text, jsonb)', 'execute')
     and has_function_privilege('service_role', 'public.sms_modem_claim(text, integer)', 'execute')
     and has_function_privilege('service_role', 'public.sms_modem_report(text, jsonb)', 'execute')
     and has_function_privilege('service_role', 'public.sms_modem_command_done(text, uuid, boolean, text)', 'execute'),
    'service_role cannot call the device RPCs';
  assert not has_function_privilege('authenticated', 'public.sms_modem_heartbeat(text, jsonb)', 'execute')
     and not has_function_privilege('anon', 'public.sms_modem_heartbeat(text, jsonb)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_modem_claim(text, integer)', 'execute')
     and not has_function_privilege('anon', 'public.sms_modem_claim(text, integer)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_modem_report(text, jsonb)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_modem_command_done(text, uuid, boolean, text)', 'execute'),
    'staff or anon can call a device RPC';
  assert not has_function_privilege('anon', 'public.set_device_sms_modem(uuid, boolean)', 'execute')
     and not has_function_privilege('anon', 'public.queue_device_command(uuid, public.device_command_kind, jsonb)', 'execute')
     and has_function_privilege('authenticated', 'public.queue_device_command(uuid, public.device_command_kind, jsonb)', 'execute'),
    'console RPC grants are wrong';
  assert not has_function_privilege('authenticated', 'public.sms_left_for_sim(uuid, public.notification_channel, integer, timestamptz, text)', 'execute')
     and not has_function_privilege('authenticated', 'public.sms_modem_auth(text)', 'execute'),
    'an internal helper is callable by staff';

  -- 3. device auth --------------------------------------------------------------------
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat('not-a-real-hash', status_ok);
  assert result = '{"decision":"deny","reason":"device_unknown"}'::jsonb, format('unknown key: %s', result);
  result := public.sms_modem_claim('not-a-real-hash', 5);
  assert result ->> 'reason' = 'device_unknown', 'claim with an unknown key';
  result := public.sms_modem_heartbeat(hash_plain, status_ok);
  assert result ->> 'reason' = 'not_modem', format('a plain reader: %s', result);
  result := public.sms_modem_heartbeat(hash_plain_old, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('a rotated-out key after the new one was used: %s', result);
  result := public.sms_modem_heartbeat(hash_a_mgr, status_ok);
  assert result ->> 'reason' = 'not_modem', format('the manager''s key on the modem: %s', result);
  result := public.sms_modem_claim(hash_a_mgr, 5);
  assert result ->> 'reason' = 'not_modem', format('the manager''s key claimed SMS: %s', result);
  result := public.sms_modem_heartbeat(hash_off, status_ok);
  assert result ->> 'reason' = 'device_disabled', format('a disabled reader: %s', result);

  -- 4. heartbeat ----------------------------------------------------------------------
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  assert result ->> 'decision' = 'ok'
     and (result ->> 'enabled')::boolean
     and (result ->> 'daily_limit')::int = 3
     and (result ->> 'sent_today')::int = 0
     and result ->> 'balance_ussd' = '*400#'
     and (result ->> 'send_gap_sec')::int = 45
     and (result ->> 'network_pause_min')::int = 0
     and (result ->> 'server_time')::bigint > 1700000000
     and result -> 'commands' = '[]'::jsonb,
    format('heartbeat: %s', result);
  result := public.sms_modem_heartbeat(hash_a_mgr, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('the manager''s key outlived the owner''s: %s', result);
  result := public.sms_modem_heartbeat(hash_b, status_ok);
  assert result ->> 'decision' = 'ok', format('org B heartbeat: %s', result);
  execute 'reset role';

  select sm.csq, sm.operator, sm.sim_state, sm.fw, sm.sent_day into rec
  from public.sms_modems sm where sm.device_id = dev_a;
  assert rec.csq = 18 and rec.operator = 'NTC' and rec.sim_state = 'READY'
     and rec.fw = '8266-1.1.0' and rec.sent_day = public.org_today(org_a),
    'heartbeat did not store the radio state';
  assert (select d.last_seen_at > now() - interval '1 minute' from public.devices d where d.id = dev_a),
    'heartbeat did not bump devices.last_seen_at';
  assert public.sms_modem_online(org_a) = dev_a, 'the modem is not online after a READY heartbeat';

  -- 5. the outbox ---------------------------------------------------------------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, 'sms', 'test_message', '9841000001', 'one', 'simtest:1', now() - interval '4 minutes')
    returning id into m1;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, 'sms', 'test_message', '9841000002', 'two', 'simtest:2', now() - interval '3 minutes')
    returning id into m2;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, 'sms', 'test_message', '9841000003', 'three', 'simtest:3', now() - interval '2 minutes')
    returning id into m3;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, 'sms', 'test_message', '9841000004', 'four', 'simtest:4', now() - interval '1 minute')
    returning id into m4;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '01-5550000', 'landline', 'simtest:landline')
    returning id into m_badno;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_b, 'sms', 'test_message', '9841000099', 'other org', 'simtest:b')
    returning id into m_b;

  -- routing: org A's route is the SIM, so every org A SMS is the SIM's, whatever
  -- its age or SIM attempts (no fallback); an invalid number is failed outright
  assert public.sms_route(org_a) = 'sim', 'org A with a modem does not derive the sim route';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000001'), 'an online modem does not get the SMS';
  assert not public.sms_left_for_sim(org_a, 'email', 0, now(), 'a@b.test'), 'email was left for the SIM';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now() - interval '11 minutes', '9841000001'),
    'an 11-minute-old SMS fell back to the gateway';
  assert public.sms_left_for_sim(org_a, 'sms', 2, now(), '9841000001'),
    'an SMS with 2 SIM attempts fell back to the gateway';

  perform public.send_notification_batch(500);
  select count(*) into n from public.notification_messages
  where id in (m1, m2, m3, m4) and status = 'queued' and route is null and attempts = 0;
  assert n = 4, format('the batch took %s SIM-bound rows', 4 - n);
  select status::text, route, last_error into rec from public.notification_messages where id = m_badno;
  assert rec.status = 'failed' and rec.route is null and rec.last_error = 'Not a valid phone number',
    format('the landline was not failed as invalid: %s', to_jsonb(rec));

  -- 6. claim: own org, oldest first, capped by the daily limit (3) -----------------------
  -- m_b is org B's and queued too (org B's route is its SIM: the batch left it)
  assert (select status from public.notification_messages where id = m_b) = 'queued'
     and (select route from public.notification_messages where id = m_b) is null,
    'the batch touched org B''s SIM-route row';
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 10);
  execute 'reset role';
  assert result ->> 'decision' = 'ok' and jsonb_array_length(result -> 'messages') = 3,
    format('claim: %s', result);
  assert (result #>> '{messages,0,id}')::uuid = m1 and (result #>> '{messages,1,id}')::uuid = m2
     and (result #>> '{messages,2,id}')::uuid = m3,
    format('claim is not oldest first: %s', result);
  assert result #>> '{messages,0,to}' = '9779841000001' and result #>> '{messages,0,body}' = 'one',
    format('claim message shape: %s', result -> 'messages' -> 0);
  select count(*) into n from public.notification_messages
  where id in (m1, m2, m3) and status = 'sending' and provider = 'device_sim' and route = 'sim'
    and device_id = dev_a and sim_attempts = 1 and attempts = 1 and sent_at is not null;
  assert n = 3, 'claimed rows are not marked sending/device_sim/sim';
  assert (select status from public.notification_messages where id = m_b) = 'queued',
    'org A''s modem touched org B''s row';

  -- org B's modem claims only org B's row
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_b, 10);
  execute 'reset role';
  assert jsonb_array_length(result -> 'messages') = 1 and (result #>> '{messages,0,id}')::uuid = m_b,
    format('org B claim: %s', result);

  -- 7. report ---------------------------------------------------------------------------
  execute 'set local role service_role';
  result := public.sms_modem_report(hash_a, jsonb_build_array(
    jsonb_build_object('id', m1, 'ok', true, 'parts', 2, 'ref', '17'),
    jsonb_build_object('id', m2, 'ok', false, 'parts', 1, 'error', '+CMS ERROR: 500'),
    jsonb_build_object('id', m_b, 'ok', true, 'parts', 1),          -- not this device's
    jsonb_build_object('id', 'junk', 'ok', true)
  ));
  assert result = '{"decision":"ok","updated":2}'::jsonb, format('report: %s', result);
  result := public.sms_modem_report(hash_a, jsonb_build_array(jsonb_build_object('id', m1, 'ok', true, 'parts', 2)));
  assert (result ->> 'updated')::int = 0, 'a second ok for the same row counted again';
  execute 'reset role';

  select status::text, provider_message_id, last_error into rec from public.notification_messages where id = m1;
  assert rec.status = 'sent' and rec.provider_message_id = '17' and rec.last_error is null,
    format('ok report: %s', to_jsonb(rec));
  select status::text, last_error, next_attempt_at <= now() as due,
         next_attempt_at <= now() + interval '1 minute' as within_backoff into rec
  from public.notification_messages where id = m2;
  assert rec.status = 'queued' and rec.last_error = '+CMS ERROR: 500' and not rec.due and rec.within_backoff,
    format('fail report (1-minute backoff): %s', to_jsonb(rec));
  assert (select status from public.notification_messages where id = m_b) = 'sending',
    'org A''s modem reported org B''s row';
  assert (select sent_today from public.sms_modems where device_id = dev_a) = 2,
    'sent_today does not count parts';

  -- one part of room left: once its backoff is over, the failed m2 comes back first
  update public.notification_messages set next_attempt_at = now() where id = m2;
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 10);
  assert jsonb_array_length(result -> 'messages') = 1 and (result #>> '{messages,0,id}')::uuid = m2,
    format('claim after a failure: %s', result);
  result := public.sms_modem_report(hash_a, jsonb_build_array(
    jsonb_build_object('id', m2, 'ok', false, 'error', 'no carrier')));
  -- m2 is backing off (5 minutes after its 2nd try): m4 comes instead
  result := public.sms_modem_claim(hash_a, 10);
  assert jsonb_array_length(result -> 'messages') = 1 and (result #>> '{messages,0,id}')::uuid = m4,
    format('claim skipped max attempts? %s', result);
  result := public.sms_modem_report(hash_a, jsonb_build_array(
    jsonb_build_object('id', m4, 'ok', true, 'parts', 1)));
  -- the day's limit (3 parts) is used up
  result := public.sms_modem_claim(hash_a, 10);
  assert result -> 'messages' = '[]'::jsonb, format('claim over the daily limit: %s', result);
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  assert (result ->> 'sent_today')::int = 3, format('heartbeat sent_today: %s', result);
  execute 'reset role';

  -- 8. failures and the daily limit: no fallback, the SMS waits for the SIM -----------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '9841000005', 'five', 'simtest:5')
    returning id into m5;
  assert public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000005'),
    'the daily limit is used up and the SMS fell back to the gateway';

  perform public.send_notification_batch(500);
  select status::text, route, provider::text, device_id, sim_attempts into rec
  from public.notification_messages where id = m2;
  assert rec.status = 'queued' and rec.route = 'sim' and rec.provider = 'device_sim'
     and rec.device_id = dev_a and rec.sim_attempts = 2,
    format('the gateway took m2 after 2 SIM failures: %s', to_jsonb(rec));
  assert (select status from public.notification_messages where id = m5) = 'queued'
     and (select route from public.notification_messages where id = m5) is null,
    'over the daily limit the gateway took the SMS';

  -- a new org day resets the count: the SIM claims m5 (m2 is still backing off)
  update public.sms_modems set sent_day = sent_day - 1 where device_id = dev_a;
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 10);
  assert jsonb_array_length(result -> 'messages') = 1 and (result #>> '{messages,0,id}')::uuid = m5,
    format('claim on a new day: %s', result);
  result := public.sms_modem_report(hash_a, jsonb_build_array(
    jsonb_build_object('id', m5, 'ok', true, 'parts', 1)));
  execute 'reset role';

  -- 9. offline / paused / disabled modem: the SMS still waits for the SIM -----------------
  update public.sms_modems set sent_today = 0 where device_id = dev_a;
  assert public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000006'), 'precondition: modem online with room';
  update public.sms_modems set last_seen_at = now() - interval '5 minutes' where device_id = dev_a;
  assert public.sms_modem_online(org_a) is null, 'a modem silent for 5 minutes is still online';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000006'),
    'an offline modem lost the SMS to the gateway (no fallback)';

  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, status_ok || '{"reg_state":"searching"}');
  execute 'reset role';
  assert public.sms_modem_online(org_a) is null, 'an unregistered modem is online';

  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, status_ok || '{"paused":true}');
  execute 'reset role';
  assert public.sms_modem_online(org_a) is null, 'a paused modem is online';
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '9841000007', 'old', 'simtest:old')
    returning id into m_old;
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 10);
  assert result -> 'messages' = '[]'::jsonb, format('a paused modem claimed: %s', result);
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  execute 'reset role';
  assert public.sms_modem_online(org_a) = dev_a, 'unpaused modem not back online';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  perform public.update_sms_modem_settings(dev_a, false, null, null, null, null);
  execute 'reset role';
  assert public.sms_modem_online(org_a) is null, 'a disabled modem is online';
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 10);
  assert result -> 'messages' = '[]'::jsonb, format('a disabled modem claimed: %s', result);
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  assert not (result ->> 'enabled')::boolean, 'heartbeat does not report enabled=false';
  execute 'reset role';
  execute 'set local role authenticated';
  perform public.update_sms_modem_settings(dev_a, true, null, null, null, null);
  execute 'reset role';

  -- 10. stale device_sim sending -> requeued ----------------------------------------------
  update public.notification_messages
     set sent_at = now() - interval '11 minutes'
   where id = m_old;   -- not claimed: must stay queued
  execute 'set local role service_role';
  result := public.sms_modem_claim(hash_a, 1);
  execute 'reset role';
  assert (result #>> '{messages,0,id}')::uuid = m_old, format('claim m_old: %s', result);
  update public.notification_messages set sent_at = now() - interval '11 minutes' where id = m_old;
  perform public.reap_notification_responses(200);
  select status::text, provider::text, last_error, attempts into rec from public.notification_messages where id = m_old;
  assert rec.status = 'queued' and rec.last_error like 'The SIM modem did not report back%' and rec.attempts = 1,
    format('a stale SIM row was not requeued: %s', to_jsonb(rec));
  -- and it stays the SIM's, after the 1-minute backoff
  assert public.sms_left_for_sim(org_a, 'sms', 1, now() - interval '1 minute', '9841000007'),
    'the requeued row is not left for the SIM';
  assert (select next_attempt_at > now() from public.notification_messages where id = m_old),
    'the requeued SIM row has no backoff';

  -- 11. commands: queue -> heartbeat picks -> done; expiry --------------------------------
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    perform public.queue_device_command(dev_a, 'test_sms', '{"to":"12345"}');
  exception when check_violation then failed := true;
  end;
  assert failed, 'test_sms accepted a bad number';
  result := public.queue_device_command(dev_a, 'check_balance', '{}');
  cmd_bal := (result ->> 'id')::uuid;
  assert result ->> 'status' = 'queued' and result #>> '{args,ussd}' = '*400#'
     and (result ->> 'created_by')::uuid = st_owner,
    format('queue check_balance: %s', result);
  result := public.queue_device_command(dev_a, 'test_sms', '{"to":"+977 984-1000008","body":"hello"}');
  cmd_sms := (result ->> 'id')::uuid;
  assert result -> 'args' = '{"to":"9841000008","body":"hello"}'::jsonb, format('queue test_sms: %s', result);
  select count(*) into n from public.device_commands where device_id = dev_a;
  assert n = 2, 'staff cannot read their device commands';
  execute 'reset role';

  select count(*) into n from public.audit_log
  where org_id = org_a and entity = 'device_commands' and entity_id in (cmd_bal::text, cmd_sms::text);
  assert n = 2, 'queued commands were not audited';

  -- org B cannot read org A's commands
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.device_commands where org_id = org_a;
  assert n = 0, 'org B can read org A''s device commands';
  execute 'reset role';

  -- an old queued command expires instead of being handed out
  insert into public.device_commands (org_id, device_id, command, created_at)
    values (org_a, dev_a, 'restart_sim', now() - interval '11 minutes')
    returning id into cmd_old;

  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  -- (both were queued in the same transaction, so their order is a tie here)
  assert jsonb_array_length(result -> 'commands') = 2
     and result -> 'commands' @> jsonb_build_array(
           jsonb_build_object('id', cmd_bal, 'command', 'check_balance', 'args', '{"ussd":"*400#"}'::jsonb),
           jsonb_build_object('id', cmd_sms, 'command', 'test_sms',
                              'args', '{"to":"9841000008","body":"hello"}'::jsonb)),
    format('heartbeat commands: %s', result -> 'commands');
  assert (select count(*) from public.device_commands
          where id in (cmd_bal, cmd_sms) and status = 'picked' and picked_at is not null) = 2,
    'handed-out commands are not marked picked';
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  assert result -> 'commands' = '[]'::jsonb, 'a picked command was handed out twice';
  result := public.sms_modem_command_done(hash_b, cmd_bal, true, 'stolen');
  assert (result ->> 'updated')::int = 0, 'another device finished org A''s command';
  result := public.sms_modem_command_done(hash_a, cmd_bal, true, 'Your balance is Rs 123.45');
  assert result = '{"decision":"ok","updated":1}'::jsonb, format('command_done: %s', result);
  result := public.sms_modem_command_done(hash_a, cmd_sms, false, '+CMS ERROR: 38');
  execute 'reset role';

  assert (select status from public.device_commands where id = cmd_old) = 'expired', 'an old command did not expire';
  select c.status::text as status, c.result as res,
         c.picked_at is not null and c.done_at is not null as stamped into rec
  from public.device_commands c where c.id = cmd_bal;
  assert rec.status = 'done' and rec.res = 'Your balance is Rs 123.45' and rec.stamped,
    format('check_balance done: %s', to_jsonb(rec));
  assert (select status from public.device_commands where id = cmd_sms) = 'failed', 'test_sms failure not recorded';
  assert (select balance_text from public.sms_modems where device_id = dev_a) = 'Your balance is Rs 123.45'
     and (select balance_at from public.sms_modems where device_id = dev_a) > now() - interval '1 minute',
    'check_balance result did not reach sms_modems.balance_text';

  -- turning the flag off: routing stops, settings survive, the device RPCs say not_modem
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array()
  )::text, true);
  execute 'set local role authenticated';
  perform public.set_device_sms_modem(dev_a, false);
  execute 'reset role';
  assert public.sms_modem_online(org_a) is null, 'a device flagged off is still an online modem';
  assert (select daily_limit from public.sms_modems where device_id = dev_a) = 3, 'settings did not survive the toggle';
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, status_ok);
  assert result ->> 'reason' = 'not_modem', format('flagged-off heartbeat: %s', result);
  execute 'reset role';

  -- teardown -----------------------------------------------------------------------------
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'sms_modem.sql: all assertions passed';
end $$;
select 'sms_modem: all assertions passed' as result;
