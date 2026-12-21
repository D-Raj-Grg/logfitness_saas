-- SIM phone (docs/sms-modem.md § Phone): the modem's inbound upload (SMS, multipart
-- assembly, retry dedupe, STOP/START, calls, undecodable items), delivery reports
-- (all parts -> delivered, failure, still-trying ignored), the announcement
-- opt-out trigger, the heartbeat's new fields, call forwarding commands, and the
-- staff RPCs with who may call them (owner, manager; never front desk; never
-- across orgs).
--
-- Seeds two orgs, drives the real RPCs as real personas, asserts, then removes
-- its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sms_phone.sql

do $$
declare
  org_a uuid := 'e5e5e5e5-1111-1111-1111-111111111111';
  org_b uuid := 'e6e6e6e6-2222-2222-2222-222222222222';
  br_a1 uuid := 'e5b00000-0000-0000-0000-000000000001';
  br_b1 uuid := 'e6b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'e5000000-0000-0000-0000-00000000000f';
  st_mgr   uuid := 'e5000000-0000-0000-0000-00000000000e';
  st_desk  uuid := 'e5000000-0000-0000-0000-00000000000d';
  st_b_owner uuid := 'e6000000-0000-0000-0000-00000000000f';
  mem_1 uuid := 'e5a00000-0000-0000-0000-000000000001';
  claims_owner text; claims_mgr text; claims_desk text; claims_b text;

  dev_a uuid; hash_a text;
  msg_ok uuid; msg_fail uuid;
  result jsonb;
  n integer;
  failed boolean;
  rec record;
begin
  -- fixtures ---------------------------------------------------------------------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Phone Fitness', 'sim-phone-test'),
    (org_b, 'Other Phones', 'other-phone-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Phone One'), (br_b1, org_b, 'Other One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'Phone Owner', 'owner@phone.test', 'owner', '{}', 'active'),
    (st_mgr,   org_a, 'Phone Manager', 'mgr@phone.test', 'manager', array[br_a1], 'active'),
    (st_desk,  org_a, 'Phone Desk', 'desk@phone.test', 'front_desk', array[br_a1], 'active'),
    (st_b_owner, org_b, 'Other Owner', 'owner@otherphone.test', 'owner', '{}', 'active');
  insert into public.members (id, org_id, home_branch_id, member_code, full_name, phone, joined_on)
  values (mem_1, org_a, br_a1, 'P-0001', 'Sita Sharma', '981-234-5678', current_date);

  claims_owner := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text;
  claims_mgr := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text, 'staff_role', 'manager',
    'branch_ids', json_build_array(br_a1))::text;
  claims_desk := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text, 'staff_role', 'front_desk',
    'branch_ids', json_build_array(br_a1))::text;
  claims_b := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text;

  -- the owner makes a modem ----------------------------------------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.register_device(br_a1, 'Women gate');
  dev_a := (result ->> 'device_id')::uuid;
  hash_a := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  -- the owner's own key is good enough for the SIM: no new one to flash
  result := public.set_device_sms_modem(dev_a, true);
  assert not (result ? 'key'), 'turning the SIM on replaced an owner-only key';
  execute 'reset role';

  -- 1. heartbeat carries the new fields ---------------------------------------------
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, '{"fw":"8266-1.2.0","csq":18}');
  assert (result ->> 'delivery_reports')::boolean = true, format('heartbeat delivery_reports: %s', result);
  assert result #>> '{forward,state}' = 'off', format('heartbeat forward: %s', result);

  -- 2. inbound SMS: single, retry, multipart, keyword, call, undecodable --------------
  result := public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 'h1', 'from', '9779812345678', 'text', 'Hello gym',
                       'at', floor(extract(epoch from now())))));
  assert result ->> 'accepted' = '1', format('inbound single: %s', result);
  select * into rec from public.sms_inbound where org_id = org_a;
  assert rec.from_msisdn = '9812345678' and rec.member_id = mem_1 and rec.body = 'Hello gym'
     and rec.read_at is null and rec.keyword is null, format('inbound row: %s', to_jsonb(rec));

  result := public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 'h1', 'from', '9779812345678', 'text', 'Hello gym')));
  assert result ->> 'accepted' = '1', 'a retried item must still count as accepted';
  assert (select count(*) from public.sms_inbound where org_id = org_a) = 1, 'a retried item was stored twice';

  result := public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 'p2', 'from', '9812345678', 'text', 'world',
                       'concat', jsonb_build_object('ref', 7, 'total', 2, 'seq', 2))));
  assert (select count(*) from public.sms_inbound where org_id = org_a) = 1, 'half a multipart SMS was stored';
  result := public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 'p1', 'from', '9812345678', 'text', 'Hello ',
                       'concat', jsonb_build_object('ref', 7, 'total', 2, 'seq', 1))));
  assert exists (select 1 from public.sms_inbound where org_id = org_a and body = 'Hello world' and parts = 2),
    'multipart SMS was not assembled in part order';
  assert not exists (select 1 from public.sms_inbound_parts where device_id = dev_a), 'parts left behind';

  result := public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 's1', 'from', '9812345678', 'text', ' stop. '),
    jsonb_build_object('k', 'call', 'hash', 'c1', 'from', '+9779812345678', 'rings', 4,
                       'at', floor(extract(epoch from now())) - 20, 'end', floor(extract(epoch from now()))),
    jsonb_build_object('k', 'bad', 'hash', 'b1')));
  assert result ->> 'accepted' = '3', format('mixed batch: %s', result);
  assert exists (select 1 from public.sms_opt_outs where org_id = org_a and msisdn = '9812345678' and source = 'sms_stop'),
    'STOP did not opt the number out';
  assert exists (select 1 from public.sms_inbound where org_id = org_a and keyword = 'stop'), 'STOP not marked';
  assert (select count(*) from public.notification_messages
          where org_id = org_a and dedupe_key like 'phone:stop:%' and to_address = '9812345678') = 1,
    'STOP confirmation was not queued';
  select * into rec from public.sim_calls where org_id = org_a;
  assert rec.from_msisdn = '9812345678' and rec.member_id = mem_1 and rec.rings = 4
     and rec.ended_at > rec.started_at and rec.forward_to is null, format('call row: %s', to_jsonb(rec));
  execute 'reset role';

  -- 3. opt-out: announcements skipped, everything else still goes ---------------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
  values (org_a, 'sms', 'announcement', '9812345678', 'Offer!', 'test:ann:1'),
         (org_a, 'sms', 'custom_message', '9812345678', 'Your plan ends soon', 'test:rem:1');
  assert (select status from public.notification_messages where org_id = org_a and dedupe_key = 'test:ann:1') = 'skipped',
    'announcement to an opted-out number was not skipped';
  assert (select last_error from public.notification_messages where org_id = org_a and dedupe_key = 'test:ann:1') = 'opted out',
    'skipped announcement has no reason';
  assert (select status from public.notification_messages where org_id = org_a and dedupe_key = 'test:rem:1') = 'queued',
    'a non-marketing SMS was blocked by the opt-out';

  execute 'set local role service_role';
  perform public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'sms', 'hash', 's2', 'from', '9812345678', 'text', 'START')));
  execute 'reset role';
  assert not exists (select 1 from public.sms_opt_outs where org_id = org_a and msisdn = '9812345678'),
    'START did not remove the opt-out';
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
  values (org_a, 'sms', 'announcement', '9812345678', 'Offer 2', 'test:ann:2');
  assert (select status from public.notification_messages where org_id = org_a and dedupe_key = 'test:ann:2') = 'queued',
    'announcement after START is still skipped';

  -- 4. delivery reports ----------------------------------------------------------------
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key,
                                            status, provider, route, device_id)
  values (org_a, 'sms', 'custom_message', '9812345678', 'Two parts', 'test:dlr:1',
          'sending', 'device_sim', 'sim', dev_a)
  returning id into msg_ok;
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key,
                                            status, provider, route, device_id)
  values (org_a, 'sms', 'custom_message', '9812345678', 'Will fail', 'test:dlr:2',
          'sending', 'device_sim', 'sim', dev_a)
  returning id into msg_fail;

  execute 'set local role service_role';
  result := public.sms_modem_report(hash_a, jsonb_build_array(
    jsonb_build_object('id', msg_ok, 'ok', true, 'parts', 2, 'ref', '12, 13'),
    jsonb_build_object('id', msg_fail, 'ok', true, 'parts', 1, 'ref', '20')));
  assert result ->> 'updated' = '2', format('report: %s', result);
  select * into rec from public.notification_messages where id = msg_ok;
  assert rec.sim_refs = array[12, 13]::smallint[] and rec.delivery_status = 'pending' and rec.status = 'sent',
    format('report kept refs: %s', to_jsonb(rec));

  perform public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'dlr', 'hash', 'd1', 'to', '9779812345678', 'mr', 12, 'st', 0),
    jsonb_build_object('k', 'dlr', 'hash', 'd2', 'to', '9779812345678', 'mr', 20, 'st', 33)));
  assert (select delivery_status from public.notification_messages where id = msg_ok) = 'pending',
    'one of two parts marked the message delivered';
  assert (select delivery_status from public.notification_messages where id = msg_fail) = 'pending',
    'a still-trying report (0x21) changed the status';
  perform public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'dlr', 'hash', 'd3', 'to', '9812345678', 'mr', 13, 'st', 0),
    jsonb_build_object('k', 'dlr', 'hash', 'd4', 'to', '9812345678', 'mr', 20, 'st', 70)));
  select * into rec from public.notification_messages where id = msg_ok;
  assert rec.delivery_status = 'delivered' and rec.delivered_at is not null, format('delivered: %s', to_jsonb(rec));
  assert (select delivery_status from public.notification_messages where id = msg_fail) = 'failed',
    'a permanent failure report was not recorded';
  execute 'reset role';

  -- 5. staff RPCs: manager reads and replies ------------------------------------------
  perform set_config('request.jwt.claims', claims_mgr, true);
  execute 'set local role authenticated';
  result := public.phone_conversations();
  assert jsonb_array_length(result) = 1, format('conversations: %s', result);
  assert result -> 0 ->> 'msisdn' = '9812345678' and result -> 0 ->> 'member_name' = 'Sita Sharma'
     and (result -> 0 ->> 'unread')::int = 4, format('conversation row: %s', result -> 0);
  assert jsonb_array_length(public.phone_conversations('sita')) = 1, 'search by name';
  assert jsonb_array_length(public.phone_conversations('nobody')) = 0, 'search miss';

  result := public.phone_thread('+977 981-234-5678');
  assert result -> 'member' ->> 'name' = 'Sita Sharma' and (result ->> 'opted_out')::boolean = false,
    format('thread header: %s', result - 'messages');
  assert exists (select 1 from jsonb_array_elements(result -> 'messages') e
                 where e ->> 'dir' = 'in' and e ->> 'body' = 'Hello world'), 'thread lacks inbound';
  assert exists (select 1 from jsonb_array_elements(result -> 'messages') e
                 where e ->> 'dir' = 'out' and e ->> 'delivery_status' = 'delivered'), 'thread lacks delivered outbound';

  assert public.phone_mark_read('9812345678') = 4, 'mark read count';
  assert (public.phone_unread_counts() ->> 'sms')::int = 0, 'unread after mark read';
  assert (public.phone_unread_counts() ->> 'calls')::int = 1, 'unseen calls';
  assert public.phone_mark_calls_seen() = 1, 'mark calls seen';

  result := public.phone_send('+977-9812345678', '  Thanks Sita  ');
  assert result ->> 'to' = '9812345678' and result ->> 'status' = 'queued', format('phone_send: %s', result);
  assert exists (select 1 from public.notification_messages
                 where id = (result ->> 'id')::uuid and body = 'Thanks Sita' and member_id = mem_1
                   and created_by = st_mgr and dedupe_key like 'phone:%'), 'phone_send row';
  failed := false;
  begin perform public.phone_send('12345', 'hi'); exception when check_violation then failed := true; end;
  assert failed, 'phone_send took a bad number';
  failed := false;
  begin perform public.phone_send('9812345678', '   '); exception when check_violation then failed := true; end;
  assert failed, 'phone_send took an empty body';

  -- owner-only settings refuse the manager
  failed := false;
  begin perform public.set_call_forwarding(dev_a, '9800000999', 20);
  exception when insufficient_privilege then failed := true; end;
  assert failed, 'manager set call forwarding';
  failed := false;
  begin perform public.set_sms_delivery_reports(dev_a, false);
  exception when insufficient_privilege then failed := true; end;
  assert failed, 'manager changed delivery reports';
  failed := false;
  begin perform public.phone_set_opt_out('9812345678', true);
  exception when insufficient_privilege then failed := true; end;
  assert failed, 'manager changed an opt-out';
  execute 'reset role';

  -- 6. front desk and the other org see nothing --------------------------------------
  perform set_config('request.jwt.claims', claims_desk, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.phone_conversations(); exception when insufficient_privilege then failed := true; end;
  assert failed, 'front desk listed conversations';
  failed := false;
  begin perform public.phone_send('9812345678', 'hi'); exception when insufficient_privilege then failed := true; end;
  assert failed, 'front desk sent from the phone';
  select count(*) into n from public.sms_inbound;
  assert n = 0, 'front desk reads inbound SMS';
  select count(*) into n from public.sim_calls;
  assert n = 0, 'front desk reads the call log';
  execute 'reset role';

  perform set_config('request.jwt.claims', claims_b, true);
  execute 'set local role authenticated';
  assert jsonb_array_length(public.phone_conversations()) = 0, 'other org sees conversations';
  assert jsonb_array_length(public.phone_thread('9812345678') -> 'messages') = 0, 'other org reads the thread';
  select count(*) into n from public.sms_inbound where org_id = org_a;
  assert n = 0, 'other org reads inbound SMS';
  select count(*) into n from public.sim_calls where org_id = org_a;
  assert n = 0, 'other org reads calls';
  failed := false;
  begin perform public.set_call_forwarding(dev_a, '9800000999', 20);
  exception when no_data_found or insufficient_privilege then failed := true; end;
  assert failed, 'other org set forwarding on our modem';
  execute 'reset role';

  -- 7. owner: forwarding round trip, delivery reports, opt-outs -----------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.set_call_forwarding(dev_a, '12345', 20); exception when check_violation then failed := true; end;
  assert failed, 'forwarding took a bad number';
  failed := false;
  begin perform public.set_call_forwarding(dev_a, '9800000999', 40); exception when check_violation then failed := true; end;
  assert failed, 'forwarding took 40 seconds';
  perform public.set_call_forwarding(dev_a, '+9779800000999', 20);
  perform public.set_sms_delivery_reports(dev_a, false);
  perform public.phone_set_opt_out('9800000555', true);
  execute 'reset role';
  select * into rec from public.sms_modems where device_id = dev_a;
  assert rec.forward_number = '9800000999' and rec.forward_after_sec = 20 and rec.forward_state = 'pending'
     and rec.delivery_reports = false, format('forward settings: %s', to_jsonb(rec));
  assert exists (select 1 from public.sms_opt_outs where org_id = org_a and msisdn = '9800000555' and source = 'staff'),
    'owner opt-out';

  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(hash_a, '{"fw":"8266-1.2.0"}');
  assert (result ->> 'delivery_reports')::boolean = false, 'heartbeat ignores delivery_reports';
  select c into rec from jsonb_array_elements(result -> 'commands') c
   where c ->> 'command' = 'set_call_forward';
  assert rec is not null, format('forward command not handed out: %s', result -> 'commands');
  assert (rec.c -> 'args') = '{"number":"9800000999","after_sec":20}'::jsonb, format('forward args: %s', rec.c);
  result := public.sms_modem_command_done(hash_a, (rec.c ->> 'id')::uuid, true, 'on +9779800000999/20');
  assert (select forward_state from public.sms_modems where device_id = dev_a) = 'on', 'forward state after done';
  perform public.sms_modem_inbound(hash_a, jsonb_build_array(
    jsonb_build_object('k', 'call', 'hash', 'c2', 'from', '9800000777', 'rings', 3)));
  assert (select forward_to from public.sim_calls where org_id = org_a and from_msisdn = '9800000777') = '9800000999',
    'call did not record the forwarding number';
  execute 'reset role';

  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  perform public.set_call_forwarding(dev_a, '', 15);
  execute 'reset role';
  assert (select forward_number is null and forward_state = 'pending' from public.sms_modems where device_id = dev_a),
    'turning forwarding off';
  assert exists (select 1 from public.device_commands where device_id = dev_a and command = 'clear_call_forward'
                 and status = 'queued'), 'clear command not queued';

  -- clients cannot write the new tables
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  failed := false;
  begin
    insert into public.sms_inbound (org_id, from_msisdn, body) values (org_a, '9800000000', 'fake');
  exception when insufficient_privilege then failed := true; end;
  assert failed, 'a client inserted an inbound SMS';
  failed := false;
  begin
    perform public.sms_modem_inbound(hash_a, '[]'::jsonb);
  exception when insufficient_privilege then failed := true; end;
  assert failed, 'a client called the device upload RPC';
  execute 'reset role';

  -- teardown -----------------------------------------------------------------------------
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'sms_phone.sql: all assertions passed';
end $$;
select 'sms_phone: all assertions passed' as result;
