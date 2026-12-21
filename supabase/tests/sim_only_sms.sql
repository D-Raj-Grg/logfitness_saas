-- SIM-only SMS (migration 20261208140000_sim_only_sms, reworked by
-- 20261210010000_sms_single_route): an org with an enabled SIM modem and no
-- paid gateway derives the 'sim' route and can queue SMS; the desk's send
-- works; the batch leaves the row for the SIM (even while the modem is
-- offline) whatever its age -- the give-up sweep, not the routing, ends it;
-- the SIM claims an old row; email stays refused; adding a paid gateway does
-- not change the route (only the owner's sms_route setting does); a disabled
-- modem means nothing can send.
--
-- Seeds one org, asserts, then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sim_only_sms.sql

do $$
declare
  org_a uuid := 'd7d7d7d7-3333-3333-3333-333333333333';
  br_a1 uuid := 'd7b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'd7000000-0000-0000-0000-00000000000f';
  st_desk uuid := 'd7000000-0000-0000-0000-00000000000d';
  dev uuid;
  v_key text := 'lgd_simonlytestkey_000000000000000000000000';
  v_hash text;
  visitor uuid;
  msg record;
  result jsonb;
  failed boolean;
begin
  insert into public.orgs (id, name, slug) values (org_a, 'Sim Only Gym', 'sim-only-test');
  insert into public.branches (id, org_id, name) values (br_a1, org_a, 'Sim Only One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'SO Owner', 'owner@simonly.test', 'owner', '{}', 'active'),
    (st_desk,  org_a, 'SO Desk',  'desk@simonly.test',  'front_desk', array[br_a1], 'active');

  -- no gateway, no modem: nothing can send
  assert not public.org_can_send(org_a, 'sms'), 'no gateway and no modem, yet SMS can send';
  assert not public.sms_sim_only(org_a), 'sim-only without a modem';

  -- a modem, never seen online, no paid gateway
  v_hash := encode(extensions.digest(v_key, 'sha256'), 'hex');
  insert into public.devices (org_id, branch_id, name, key_hash, key_prefix, created_by, sms_modem, key_owner_only)
  values (org_a, br_a1, 'Women gate', v_hash, left(v_key, 8), st_owner, true, true)
  returning id into dev;
  insert into public.sms_modems (device_id, org_id) values (dev, org_a);

  assert public.org_can_send(org_a, 'sms'), 'an enabled modem does not count as a way to send SMS';
  assert public.org_can_send(org_a, null), 'an enabled modem does not count for "any channel"';
  assert not public.org_can_send(org_a, 'email'), 'a modem made email sendable';
  assert public.sms_sim_only(org_a), 'org with a modem and no gateway is not sim-only';
  assert public.sms_modem_online(org_a) is null, 'precondition: modem is offline';

  -- the route is the SIM: the batch leaves every SMS for the (offline) SIM,
  -- whatever its age or attempts (no fallback)
  assert public.sms_route(org_a) = 'sim', 'a modem and no gateway does not derive the sim route';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now() - interval '3 hours', '9841000001'),
    'sim-only: an SMS was not left for an offline SIM';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now() - interval '25 hours', '9841000001'),
    'sim-only: an old SMS fell back to the gateway';
  assert public.sms_left_for_sim(org_a, 'sms', 2, now(), '9841000001'),
    'sim-only: an SMS with SIM attempts fell back to the gateway';
  assert not public.sms_left_for_sim(org_a, 'email', 0, now(), 'a@b.test'),
    'sim-only: email was left for the SIM';

  -- the desk can send a visitor an SMS (this used to raise "no sms gateway")
  insert into public.visitors (org_id, branch_id, full_name, phone)
  values (org_a, br_a1, 'Sim Visitor', '9802222222')
  returning id into visitor;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1)
  )::text, true);
  execute 'set local role authenticated';
  perform public.send_visitor_notification(
    visitor, 'custom_message'::public.notification_event, 'sms', 'Your trial pass is ready.');
  failed := false;
  begin
    perform public.send_visitor_notification(
      visitor, 'custom_message'::public.notification_event, 'email', 'Hello');
  exception when check_violation then failed := true;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  assert failed, 'email was accepted with no email gateway';

  select * into msg from public.notification_messages where visitor_id = visitor;
  assert msg.status = 'queued' and msg.channel = 'sms', format('desk SMS not queued: %s', to_jsonb(msg));

  -- the batch must not claim it (it would be skipped: no gateway)
  perform public.send_notification_batch(50);
  assert (select status from public.notification_messages where id = msg.id) = 'queued',
    'the gateway batch took a sim-only SMS';

  -- the SIM claims it at 30 minutes old (the old 10-minute fallback window is gone)
  update public.notification_messages set created_at = now() - interval '30 minutes' where id = msg.id;
  execute 'set local role service_role';
  result := public.sms_modem_claim(v_hash, 5);
  execute 'reset role';
  assert jsonb_array_length(result -> 'messages') = 1
     and (result -> 'messages' -> 0 ->> 'id')::uuid = msg.id,
    format('the SIM did not claim a 30-minute-old sim-only SMS: %s', result);
  assert (select route from public.notification_messages where id = msg.id) = 'sim', 'claimed row not routed to sim';

  -- a paid gateway alone does not move the route; the owner's setting does
  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'SimOnly');
  assert public.sms_sim_only(org_a), 'adding a gateway changed the derived route';
  assert public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000001'),
    'with a gateway, an offline modem lost the SMS (no fallback)';
  update public.orgs set settings = coalesce(settings, '{}'::jsonb) || '{"sms_route":"gateway"}'
   where id = org_a;
  assert not public.sms_sim_only(org_a), 'sms_route=gateway is still sim-only';
  assert not public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000001'),
    'sms_route=gateway still left the SMS for the SIM';
  update public.orgs set settings = settings - 'sms_route' where id = org_a;
  delete from public.notification_providers where org_id = org_a;

  -- a disabled modem: nothing can send again
  update public.sms_modems set enabled = false where device_id = dev;
  assert not public.org_can_send(org_a, 'sms'), 'a disabled modem still counts as a way to send';
  assert not public.sms_left_for_sim(org_a, 'sms', 0, now(), '9841000001'),
    'a disabled modem was left the SMS';

  -- teardown
  delete from public.orgs where id = org_a;
  raise notice 'sim_only_sms.sql: all assertions passed';
end $$;
select 'sim_only_sms: all assertions passed' as result;
