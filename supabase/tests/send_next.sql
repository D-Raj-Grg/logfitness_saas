-- Migration 20261213020000_send_next: the SIM claims a moved-up message before
-- older ones, only an owner or the branch manager can move one, and only while
-- it waits.
--
-- Seeds one org, asserts, then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/send_next.sql

do $$
declare
  org_a uuid := 'dededede-9999-9999-9999-999999999999';
  br uuid := 'deb00000-0000-0000-0000-000000000001';
  st_owner uuid := 'de000000-0000-0000-0000-00000000000f';
  st_desk uuid := 'de000000-0000-0000-0000-00000000000d';
  v_hash text := encode(extensions.digest('lgd_sendnexttestkey_000000000000000000000', 'sha256'), 'hex');
  m_old uuid;
  m_new uuid;
  result jsonb;
  failed boolean := false;
begin
  insert into public.orgs (id, name, slug) values (org_a, 'Next Gym', 'send-next-test');
  insert into public.branches (id, org_id, name) values (br, org_a, 'One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'SN Owner', 'owner@sendnext.test', 'owner', '{}', 'active'),
    (st_desk, org_a, 'SN Desk', 'desk@sendnext.test', 'front_desk', array[br], 'active');
  with d as (
    insert into public.devices (org_id, branch_id, name, key_hash, key_prefix, created_by, sms_modem, key_owner_only)
      values (org_a, br, 'Gate', v_hash, 'lgd_send', st_owner, true, true) returning id
  )
  insert into public.sms_modems (device_id, org_id) select id, org_a from d;

  insert into public.notification_messages (org_id, branch_id, channel, event, to_address, body, dedupe_key, created_at)
    values (org_a, br, 'sms', 'test_message', '9841000001', 'old', 'sn:1', now() - interval '1 hour')
    returning id into m_old;
  insert into public.notification_messages (org_id, branch_id, channel, event, to_address, body, dedupe_key)
    values (org_a, br, 'sms', 'test_message', '9841000002', 'new', 'sn:2')
    returning id into m_new;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated', 'org_id', org_a::text,
    'staff_id', st_desk::text, 'staff_role', 'front_desk',
    'branch_ids', json_build_array(br))::text, true);
  begin
    perform public.prioritise_notification(m_new);
  exception when insufficient_privilege then failed := true;
  end;
  assert failed, 'the front desk moved a message up';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated', 'org_id', org_a::text,
    'staff_id', st_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text, true);
  perform public.prioritise_notification(m_new);
  perform set_config('request.jwt.claims', null, true);

  result := public.sms_modem_claim(v_hash, 1);
  assert (result #>> '{messages,0,id}')::uuid = m_new,
    format('the moved-up message was not claimed first: %s', result);

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated', 'org_id', org_a::text,
    'staff_id', st_owner::text, 'staff_role', 'owner',
    'branch_ids', json_build_array())::text, true);
  failed := false;
  begin
    perform public.prioritise_notification(m_new);
  exception when check_violation then failed := true;
  end;
  assert failed, 'a message already sending was moved up';

  perform set_config('request.jwt.claims', null, true);
  delete from public.orgs where id = org_a;
end $$;
select 'send_next: all assertions passed' as result;
