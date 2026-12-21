-- Safe device keys (20261221100000): a new device key waits until the reader
-- first uses it, so turning the SIM on or rotating a key never shuts the door.
-- Covers SIM on/off before flashing, promotion through every device entry
-- point, rotate twice, cancel, the replace-now cut-off, a disabled reader, and
-- the security rule: a key a non-owner has seen never reads SMS.
--
-- Seeds two orgs, drives the real RPCs as real personas, asserts, then removes
-- its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/safe_device_keys.sql

do $$
declare
  org_a uuid := 'd7d7d7d7-1111-1111-1111-111111111111';
  org_b uuid := 'd8d8d8d8-2222-2222-2222-222222222222';
  br_a1 uuid := 'd7b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'd7b00000-0000-0000-0000-000000000002';
  br_b1 uuid := 'd8b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'd7000000-0000-0000-0000-00000000000f';
  st_mgr   uuid := 'd7000000-0000-0000-0000-00000000000e';
  st_mgr2  uuid := 'd7000000-0000-0000-0000-00000000000c';
  st_desk  uuid := 'd7000000-0000-0000-0000-00000000000d';
  st_b_owner uuid := 'd8000000-0000-0000-0000-00000000000f';
  claims_owner text; claims_mgr text; claims_mgr2 text; claims_desk text; claims_b text;

  dev_sim uuid; dev_door uuid; dev_off uuid;
  k_cur text; k_new text; k_dead text;     -- sha256 of the keys, as the Edge Functions send them
  plain text;
  secret_before bytea; secret_now bytea;
  status_ok jsonb := '{"fw":"8266-1.1.0","csq":18,"operator":"NTC","sim_state":"READY","reg_state":"home","paused":false,"last_error":null}';
  entry text;
  fn text;
  who text;
  result jsonb;
  n integer;
  failed boolean;
  d public.devices%rowtype;
begin
  -- fixtures ---------------------------------------------------------------------
  insert into public.orgs (id, name, slug) values
    (org_a, 'Key Fitness', 'safe-key-test'),
    (org_b, 'Other Keys', 'other-key-test');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Key One'), (br_a2, org_a, 'Key Two'), (br_b1, org_b, 'Other One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'Key Owner', 'owner@key.test', 'owner', '{}', 'active'),
    (st_mgr,   org_a, 'Key Manager', 'mgr@key.test', 'manager', array[br_a1], 'active'),
    (st_mgr2,  org_a, 'Key Manager Two', 'mgr2@key.test', 'manager', array[br_a2], 'active'),
    (st_desk,  org_a, 'Key Desk', 'desk@key.test', 'front_desk', array[br_a1], 'active'),
    (st_b_owner, org_b, 'Other Owner', 'owner@otherkey.test', 'owner', '{}', 'active');

  claims_owner := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text;
  claims_mgr := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr::text, 'staff_role', 'manager',
    'branch_ids', json_build_array(br_a1))::text;
  claims_mgr2 := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_mgr2::text, 'staff_role', 'manager',
    'branch_ids', json_build_array(br_a2))::text;
  claims_desk := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text, 'staff_role', 'front_desk',
    'branch_ids', json_build_array(br_a1))::text;
  claims_b := json_build_object('sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_b_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text;

  -- 1. grants ----------------------------------------------------------------------
  assert not has_function_privilege('anon', 'public.replace_device_key_now(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.cancel_pending_device_key(uuid)', 'execute')
     and not has_function_privilege('anon', 'public.rotate_device_key(uuid)', 'execute'),
    'anon can call a device key RPC';
  assert has_function_privilege('authenticated', 'public.replace_device_key_now(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.cancel_pending_device_key(uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.rotate_device_key(uuid)', 'execute'),
    'staff cannot call the device key RPCs';
  foreach who in array array['anon', 'authenticated'] loop
    assert not has_function_privilege(who, 'public.device_use_key(text)', 'execute')
       and not has_function_privilege(who, 'public.lock_device_for_key(uuid)', 'execute')
       and not has_function_privilege(who, 'public.set_pending_device_key(public.devices, text)', 'execute')
       and not has_function_privilege(who, 'public.sms_modem_auth(text)', 'execute')
       and not has_function_privilege(who, 'public.rfid_check_in(text, text, timestamptz)', 'execute')
       and not has_function_privilege(who, 'public.rfid_log_offline(text, jsonb)', 'execute')
       and not has_function_privilege(who, 'public.rfid_poll_unlock(text)', 'execute')
       and not has_function_privilege(who, 'public.rfid_qr_config(text)', 'execute')
       and not has_function_privilege(who, 'public.rfid_sync_cards(text, text, integer)', 'execute'),
      format('%s can execute an internal key helper or a device RPC', who);
  end loop;
  assert has_function_privilege('service_role', 'public.device_use_key(text)', 'execute'),
    'service_role cannot execute device_use_key';

  -- 2. who issued the key ------------------------------------------------------------
  perform set_config('request.jwt.claims', claims_mgr, true);
  execute 'set local role authenticated';
  result := public.register_device(br_a1, 'Women gate');
  dev_sim := (result ->> 'device_id')::uuid;
  k_cur := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  assert not (select x.key_owner_only from public.devices x where x.id = dev_sim),
    'a key registered by a manager counts as owner-only';

  -- 3. SIM on for a key a manager has seen: the new key waits ----------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.set_device_sms_modem(dev_sim, true);
  execute 'reset role';
  assert result ? 'key' and (result ->> 'sms_modem')::boolean,
    'turning the SIM on for a manager''s key gave no new key';
  assert not exists (select 1 from jsonb_object_keys(result) k where k like '%\_hash'),
    'set_device_sms_modem returned a key hash while a key waits';
  plain := result ->> 'key';
  k_dead := encode(extensions.digest(plain, 'sha256'), 'hex');
  select * into d from public.devices x where x.id = dev_sim;
  assert d.key_hash = k_cur and d.pending_key_hash = k_dead and d.pending_key_prefix = left(plain, 8)
     and d.pending_owner_only and d.pending_for = 'sms' and d.pending_since is not null
     and d.sms_modem and not d.key_owner_only,
    'the SIM key is not waiting beside the current one';
  select count(*) into n from public.audit_log
  where org_id = org_a and entity = 'devices' and entity_id = dev_sim::text
    and after ->> 'pending_for' = 'sms' and actor_staff_id = st_owner;
  assert n = 1, 'the waiting key was not audited';
  select count(*) into n from public.audit_log
  where org_id = org_a and (before::text like '%' || plain || '%' or after::text like '%' || plain || '%');
  assert n = 0, 'the audit log holds a plaintext key';

  perform set_config('request.jwt.claims', null, true);
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_cur);
  assert result ->> 'decision' = 'ok', format('SIM on shut out the old key (sync): %s', result);
  result := public.rfid_check_in(k_cur, '04A31B2C');
  assert result ->> 'reason' = 'unknown_card', format('SIM on shut out the old key (tap): %s', result);
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'reason' = 'not_modem', format('a manager''s key got an SMS heartbeat: %s', result);
  result := public.sms_modem_claim(k_cur, 5);
  assert result ->> 'reason' = 'not_modem', format('a manager''s key claimed SMS: %s', result);
  execute 'reset role';
  assert (select x.pending_key_hash from public.devices x where x.id = dev_sim) = k_dead,
    'using the old key touched the waiting one';

  -- 4. SIM off before flashing: the waiting key is dropped, the door never noticed --------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.set_device_sms_modem(dev_sim, false);
  execute 'reset role';
  assert not (result ? 'key') and not (result ->> 'sms_modem')::boolean, format('SIM off returned %s', result);
  assert not exists (select 1 from jsonb_object_keys(result) k where k like '%\_hash'),
    'set_device_sms_modem returned a key hash on turning off';
  select * into d from public.devices x where x.id = dev_sim;
  assert d.key_hash = k_cur and d.pending_key_hash is null and d.pending_key_prefix is null
     and d.pending_owner_only is null and d.pending_for is null and d.pending_since is null,
    'SIM off left a key waiting, or changed the current one';
  perform set_config('request.jwt.claims', null, true);
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_dead);
  assert result ->> 'reason' = 'device_unknown', format('the cancelled SIM key opens the door: %s', result);
  result := public.sms_modem_heartbeat(k_dead, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('the cancelled SIM key reaches SMS: %s', result);
  result := public.rfid_sync_cards(k_cur);
  assert result ->> 'decision' = 'ok', format('SIM on and off again killed the old key: %s', result);
  execute 'reset role';

  -- 5. SIM on and flashed: the owner's key takes over and SMS works -----------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.set_device_sms_modem(dev_sim, true);
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  assert k_new <> k_dead and k_new <> k_cur, 'turning the SIM on again reused a key';
  -- a rotation meanwhile replaces the waiting key and still waits for the SIM
  result := public.rotate_device_key(dev_sim);
  k_dead := k_new;
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  assert (select x.pending_for from public.devices x where x.id = dev_sim) = 'sms',
    'rotating a modem that waits for its key forgot the SIM';

  perform set_config('request.jwt.claims', null, true);
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(k_dead, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('a replaced waiting key still works: %s', result);
  result := public.sms_modem_heartbeat(k_new, status_ok);
  assert result ->> 'decision' = 'ok', format('the owner''s key got no SMS heartbeat: %s', result);
  result := public.sms_modem_claim(k_new, 5);
  assert result ->> 'decision' = 'ok', format('the owner''s key cannot claim SMS: %s', result);
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('the manager''s key outlived the promotion: %s', result);
  execute 'reset role';
  assert (select x.key_owner_only and x.pending_key_hash is null from public.devices x where x.id = dev_sim),
    'the promoted key is not marked owner-only';
  k_cur := k_new;

  -- SIM off and on again with an owner's key: nothing to flash
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  perform public.set_device_sms_modem(dev_sim, false);
  execute 'reset role';
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'reason' = 'not_modem', format('SIM off still answers SMS: %s', result);
  execute 'reset role';
  execute 'set local role authenticated';
  result := public.set_device_sms_modem(dev_sim, true);
  execute 'reset role';
  assert not (result ? 'key') and (result ->> 'sms_modem')::boolean,
    'SIM off and on again issued a key although the owner''s key is in use';
  assert not exists (select 1 from jsonb_object_keys(result) k where k like '%\_hash'),
    'set_device_sms_modem returned a key hash after a promotion';
  assert (select x.key_hash = k_cur and x.pending_key_hash is null from public.devices x where x.id = dev_sim),
    'SIM off and on again changed the keys';
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'decision' = 'ok', format('SMS did not come back with the SIM switch: %s', result);
  execute 'reset role';

  -- 6. a manager on a modem: no rotate, replace or cancel -----------------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.rotate_device_key(dev_sim);   -- so there is something to cancel
  k_dead := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  perform set_config('request.jwt.claims', claims_mgr, true);
  execute 'set local role authenticated';
  foreach fn in array array['rotate_device_key', 'replace_device_key_now', 'cancel_pending_device_key'] loop
    failed := false;
    begin
      execute format('select public.%I($1)', fn) into result using dev_sim;
    exception when insufficient_privilege then failed := true;
    end;
    assert failed, format('a manager called %s on an SMS modem', fn);
  end loop;
  execute 'reset role';

  -- cancelling a rotation leaves the SIM on
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.cancel_pending_device_key(dev_sim);
  assert (result ->> 'sms_modem')::boolean, format('cancelling a rotation reported %s', result);
  failed := false;
  begin
    perform public.cancel_pending_device_key(dev_sim);
  exception when object_not_in_prerequisite_state then failed := true;
  end;
  assert failed, 'cancel with nothing waiting did not raise';
  execute 'reset role';
  assert (select x.sms_modem and x.pending_key_hash is null and x.key_hash = k_cur
          from public.devices x where x.id = dev_sim),
    'cancelling a rotation turned the SIM off or changed the key';
  execute 'set local role service_role';
  result := public.sms_modem_heartbeat(k_dead, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('a cancelled rotation key works: %s', result);
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'decision' = 'ok', format('cancelling a rotation broke SMS: %s', result);
  execute 'reset role';

  -- 7. a manager's waiting key is dropped when the owner turns the SIM on ---------------------
  execute 'set local role authenticated';
  perform public.set_device_sms_modem(dev_sim, false);
  execute 'reset role';
  perform set_config('request.jwt.claims', claims_mgr, true);
  execute 'set local role authenticated';
  result := public.rotate_device_key(dev_sim);
  k_dead := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  assert (select x.pending_key_hash = k_dead and not x.pending_owner_only and x.pending_for = 'rotate'
          from public.devices x where x.id = dev_sim),
    'precondition: the manager''s key is not waiting';
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.set_device_sms_modem(dev_sim, true);
  execute 'reset role';
  assert not (result ? 'key'), 'the owner''s key was replaced because a manager''s was waiting';
  assert (select x.pending_key_hash is null and x.key_hash = k_cur and x.key_owner_only
          from public.devices x where x.id = dev_sim),
    'a manager''s waiting key survived SIM on';
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_dead);
  assert result ->> 'reason' = 'device_unknown', format('the manager''s dropped key opens the door: %s', result);
  result := public.sms_modem_heartbeat(k_dead, status_ok);
  assert result ->> 'reason' = 'device_unknown', format('the manager''s dropped key reaches SMS: %s', result);
  result := public.sms_modem_heartbeat(k_cur, status_ok);
  assert result ->> 'decision' = 'ok', format('the owner''s key lost SMS: %s', result);
  execute 'reset role';

  -- 8. a manager's key in use never gets SMS, rotated or replaced; cancel turns the SIM off ----
  foreach fn in array array['rotate_device_key', 'replace_device_key_now'] loop
    perform set_config('request.jwt.claims', claims_owner, true);
    execute 'set local role authenticated';
    perform public.set_device_sms_modem(dev_sim, false);
    execute 'reset role';
    perform set_config('request.jwt.claims', claims_mgr, true);
    execute 'set local role authenticated';
    execute format('select public.%I($1)', fn) into result using dev_sim;
    k_cur := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
    execute 'reset role';
    execute 'set local role service_role';
    result := public.rfid_sync_cards(k_cur);
    assert result ->> 'decision' = 'ok', format('%s: the manager''s key does not open the door: %s', fn, result);
    execute 'reset role';
    assert (select x.key_hash = k_cur and not x.key_owner_only from public.devices x where x.id = dev_sim),
      format('%s: the manager''s key is not in use, or counts as owner-only', fn);

    perform set_config('request.jwt.claims', claims_owner, true);
    execute 'set local role authenticated';
    result := public.set_device_sms_modem(dev_sim, true);
    execute 'reset role';
    assert result ? 'key', format('%s: SIM on trusted a manager''s key', fn);
    k_dead := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
    execute 'set local role service_role';
    result := public.sms_modem_heartbeat(k_cur, status_ok);
    assert result ->> 'reason' = 'not_modem', format('%s: a manager''s key got SMS: %s', fn, result);
    result := public.sms_modem_claim(k_cur, 5);
    assert result ->> 'reason' = 'not_modem', format('%s: a manager''s key claimed SMS: %s', fn, result);
    execute 'reset role';

    execute 'set local role authenticated';
    result := public.cancel_pending_device_key(dev_sim);
    execute 'reset role';
    assert not (result ->> 'sms_modem')::boolean, format('cancelling the SIM key reported %s', result);
    assert (select not x.sms_modem and x.pending_key_hash is null and x.key_hash = k_cur
            from public.devices x where x.id = dev_sim),
      'cancelling the SIM key left the SIM on or a key waiting';
    execute 'set local role service_role';
    result := public.sms_modem_heartbeat(k_dead, status_ok);
    assert result ->> 'reason' = 'device_unknown', format('the cancelled SIM key works: %s', result);
    result := public.rfid_sync_cards(k_cur);
    assert result ->> 'decision' = 'ok', format('cancelling the SIM key shut the door: %s', result);
    execute 'reset role';
  end loop;

  -- 9. first use promotes, through every entry point ------------------------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.register_device(br_a1, 'Main door');
  dev_door := (result ->> 'device_id')::uuid;
  k_cur := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  assert (select x.key_owner_only from public.devices x where x.id = dev_door),
    'a key registered by the owner does not count as owner-only';

  foreach entry in array array['rfid_check_in', 'rfid_log_offline', 'rfid_poll_unlock',
                               'rfid_qr_config', 'rfid_sync_cards', 'sms_modem_heartbeat'] loop
    select s.qr_secret into secret_before from public.device_qr_secrets s where s.device_id = dev_door;
    perform set_config('request.jwt.claims', claims_owner, true);
    execute 'set local role authenticated';
    result := public.rotate_device_key(dev_door);
    execute 'reset role';
    assert (result ->> 'pending')::boolean, format('%s: rotate did not say the key waits', entry);
    k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');

    perform set_config('request.jwt.claims', null, true);
    execute 'set local role service_role';
    result := public.rfid_poll_unlock(k_cur);
    execute 'reset role';
    assert result ->> 'decision' = 'ok', format('%s: rotating shut out the current key: %s', entry, result);
    select s.qr_secret into secret_now from public.device_qr_secrets s where s.device_id = dev_door;
    assert secret_now = secret_before, format('%s: the QR secret changed before the new key was used', entry);

    execute 'set local role service_role';
    result := case entry
      when 'rfid_check_in' then public.rfid_check_in(k_new, '04A31B2C')
      when 'rfid_log_offline' then public.rfid_log_offline(k_new, '[]')
      when 'rfid_poll_unlock' then public.rfid_poll_unlock(k_new)
      when 'rfid_qr_config' then public.rfid_qr_config(k_new)
      when 'rfid_sync_cards' then public.rfid_sync_cards(k_new)
      when 'sms_modem_heartbeat' then public.sms_modem_heartbeat(k_new, status_ok)
    end;
    execute 'reset role';
    assert case entry
        when 'rfid_check_in' then result ->> 'reason' = 'unknown_card'
        when 'sms_modem_heartbeat' then result ->> 'reason' = 'not_modem'   -- no SIM, but a known key
        else result ->> 'decision' = 'ok'
      end, format('%s with the new key: %s', entry, result);

    select s.qr_secret into secret_now from public.device_qr_secrets s where s.device_id = dev_door;
    assert secret_now <> secret_before, format('%s: the promotion kept the old QR secret', entry);
    if entry = 'rfid_qr_config' then
      assert decode(result #>> '{qr,secret_b64}', 'base64') = secret_now,
        'the promoting rfid_qr_config handed out the old QR secret';
    end if;
    select * into d from public.devices x where x.id = dev_door;
    assert d.key_hash = k_new and d.previous_key_hash = k_cur and d.key_replaced_at is not null
       and d.key_owner_only,
      format('%s did not promote the waiting key', entry);
    assert d.pending_key_hash is null and d.pending_key_prefix is null and d.pending_owner_only is null
       and d.pending_for is null and d.pending_since is null,
      format('%s left the pending columns set', entry);
    assert d.old_key_seen_at is null, format('%s: old_key_seen_at is set before the old key was tried', entry);

    execute 'set local role service_role';
    result := case entry
      when 'rfid_check_in' then public.rfid_check_in(k_cur, '04A31B2C')
      when 'rfid_log_offline' then public.rfid_log_offline(k_cur, '[]')
      when 'rfid_poll_unlock' then public.rfid_poll_unlock(k_cur)
      when 'rfid_qr_config' then public.rfid_qr_config(k_cur)
      when 'rfid_sync_cards' then public.rfid_sync_cards(k_cur)
      when 'sms_modem_heartbeat' then public.sms_modem_heartbeat(k_cur, status_ok)
    end;
    execute 'reset role';
    assert result ->> 'reason' = 'device_unknown', format('%s still takes the old key: %s', entry, result);
    assert (select x.old_key_seen_at from public.devices x where x.id = dev_door) is not null,
      format('%s: a refused old key was not noted', entry);
    k_cur := k_new;
  end loop;

  -- update_device returns no hash, with a previous key and a waiting one on the row
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.rotate_device_key(dev_door);
  k_dead := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  result := public.update_device(dev_door, 'Front door', null);
  assert result ->> 'name' = 'Front door' and result ? 'pending_key_prefix'
     and not exists (select 1 from jsonb_object_keys(result) k where k like '%\_hash'),
    'update_device returned a key hash';

  -- 10. rotate twice: only the last key waits, the current one works -----------------------------
  result := public.rotate_device_key(dev_door);
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_dead);
  assert result ->> 'reason' = 'device_unknown', format('the first waiting key survived a second rotation: %s', result);
  result := public.rfid_sync_cards(k_cur);
  assert result ->> 'decision' = 'ok', format('rotating twice killed the current key: %s', result);
  execute 'reset role';
  assert (select x.pending_key_hash from public.devices x where x.id = dev_door) = k_new,
    'the second rotation is not the one waiting';

  -- 11. replace now: the current and the waiting key both die at once ------------------------------
  select s.qr_secret into secret_before from public.device_qr_secrets s where s.device_id = dev_door;
  k_dead := k_new;
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.replace_device_key_now(dev_door);
  execute 'reset role';
  assert result ? 'key' and not (result ->> 'pending')::boolean, 'replace_device_key_now did not answer with a live key';
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  select s.qr_secret into secret_now from public.device_qr_secrets s where s.device_id = dev_door;
  assert secret_now <> secret_before, 'replace_device_key_now kept the old QR secret';
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_cur);
  assert result ->> 'reason' = 'device_unknown', format('replace now left the current key working: %s', result);
  result := public.rfid_sync_cards(k_dead);
  assert result ->> 'reason' = 'device_unknown', format('replace now left the waiting key working: %s', result);
  result := public.rfid_sync_cards(k_new);
  assert result ->> 'decision' = 'ok', format('the replacement key does not work: %s', result);
  execute 'reset role';
  select * into d from public.devices x where x.id = dev_door;
  assert d.key_hash = k_new and d.key_owner_only and d.pending_key_hash is null
     and d.previous_key_hash = k_cur and d.old_key_seen_at is not null,
    'replace_device_key_now left the row wrong';
  k_cur := k_new;

  -- 12. other branch, other org, front desk ----------------------------------------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.rotate_device_key(dev_door);
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  execute 'reset role';
  foreach who in array array[claims_mgr2, claims_b] loop
    perform set_config('request.jwt.claims', who, true);
    execute 'set local role authenticated';
    foreach fn in array array['rotate_device_key', 'replace_device_key_now', 'cancel_pending_device_key'] loop
      failed := false;
      begin
        execute format('select public.%I($1)', fn) into result using dev_door;
      exception when no_data_found then failed := true;
      end;
      assert failed, format('%s reached a device out of reach for %s', fn, who);
    end loop;
    execute 'reset role';
  end loop;
  perform set_config('request.jwt.claims', claims_desk, true);
  execute 'set local role authenticated';
  foreach fn in array array['rotate_device_key', 'replace_device_key_now', 'cancel_pending_device_key'] loop
    failed := false;
    begin
      execute format('select public.%I($1)', fn) into result using dev_door;
    exception when insufficient_privilege then failed := true;
    end;
    assert failed, format('the front desk called %s', fn);
  end loop;
  execute 'reset role';
  assert (select x.key_hash = k_cur and x.pending_key_hash = k_new from public.devices x where x.id = dev_door),
    'a refused call changed the keys';

  -- 13. a disabled reader: the new key is known, and refused as disabled --------------------------------
  perform set_config('request.jwt.claims', claims_owner, true);
  execute 'set local role authenticated';
  result := public.register_device(br_a1, 'Old door');
  dev_off := (result ->> 'device_id')::uuid;
  k_cur := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  result := public.rotate_device_key(dev_off);
  k_new := encode(extensions.digest(result ->> 'key', 'sha256'), 'hex');
  result := public.update_device(dev_off, null, 'disabled');
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  execute 'set local role service_role';
  result := public.rfid_sync_cards(k_new);
  assert result ->> 'reason' = 'device_disabled', format('promoted key on a disabled reader (sync): %s', result);
  result := public.rfid_check_in(k_new, '04A31B2C');
  assert result ->> 'reason' = 'device_disabled', format('promoted key on a disabled reader (tap): %s', result);
  result := public.sms_modem_heartbeat(k_new, status_ok);
  assert result ->> 'reason' = 'device_disabled', format('promoted key on a disabled reader (SMS): %s', result);
  result := public.rfid_sync_cards(k_cur);
  assert result ->> 'reason' = 'device_unknown', format('old key on a disabled reader: %s', result);
  execute 'reset role';
  assert (select x.key_hash from public.devices x where x.id = dev_off) = k_new,
    'the disabled reader''s key was not promoted';

  -- a manager whose role lacks settings.devices (20261221110000) -----------------------
  delete from public.staff_role_permissions rp using public.staff st
  where st.id = st_mgr and rp.role_id = st.role_id and rp.permission_key = 'settings.devices';
  perform set_config('request.jwt.claims', claims_mgr, true);
  execute 'set local role authenticated';
  foreach fn in array array[
    format('select public.rotate_device_key(%L)', dev_door),
    format('select public.replace_device_key_now(%L)', dev_door),
    format('select public.cancel_pending_device_key(%L)', dev_door),
    format('select public.update_device(%L, %L)', dev_door, 'Renamed'),
    format('select public.register_device(%L, %L)', br_a1, 'Sneaky')
  ] loop
    failed := false;
    begin
      execute fn;
    exception when insufficient_privilege then
      failed := sqlerrm = 'You do not have permission to do this.';
    end;
    assert failed, format('a manager without settings.devices could run: %s', fn);
  end loop;
  execute 'reset role';

  -- teardown -----------------------------------------------------------------------------
  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id in (org_a, org_b);

  raise notice 'safe_device_keys.sql: all assertions passed';
end $$;
select 'safe_device_keys: all assertions passed' as result;
