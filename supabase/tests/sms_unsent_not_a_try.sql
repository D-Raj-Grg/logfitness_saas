-- Migration 20261213000000_sms_unsent_not_a_try: a message the SIM claimed but
-- never tried keeps its tries and its give-up window; a real failure still
-- counts.
--
-- Seeds one org, asserts, then removes its fixtures. A failed assertion aborts.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sms_unsent_not_a_try.sql

do $$
declare
  org_a uuid := 'dcdcdcdc-8888-8888-8888-888888888888';
  br uuid := 'dcb00000-0000-0000-0000-000000000001';
  st_owner uuid := 'dc000000-0000-0000-0000-00000000000f';
  v_hash text := encode(extensions.digest('lgd_unsentnotatrytestkey_000000000000000', 'sha256'), 'hex');
  dev uuid;
  m1 uuid;
  v_window timestamptz := now() - interval '23 hours';
  v_error text;
  result jsonb;
  rec record;
begin
  insert into public.orgs (id, name, slug) values (org_a, 'Unsent Gym', 'unsent-try-test');
  insert into public.branches (id, org_id, name) values (br, org_a, 'One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status)
    values (st_owner, org_a, 'UT Owner', 'owner@unsent.test', 'owner', '{}', 'active');
  insert into public.devices (org_id, branch_id, name, key_hash, key_prefix, created_by, sms_modem, key_owner_only)
    values (org_a, br, 'Gate', v_hash, 'lgd_unse', st_owner, true, true)
    returning id into dev;
  insert into public.sms_modems (device_id, org_id) values (dev, org_a);
  insert into public.notification_messages (org_id, channel, event, to_address, body, dedupe_key)
    values (org_a, 'sms', 'test_message', '9841000001', 'one', 'ut:1')
    returning id into m1;
  update public.notification_messages set retry_window_started_at = v_window where id = m1;

  foreach v_error in array array[
    'SIM paused after the network refused an', 'paused on the device',
    'SIM not ready', 'not started within 8 min'
  ] loop
    update public.notification_messages set next_attempt_at = now() where id = m1;
    -- that update is a reschedule of an untried row, so put the window back
    update public.notification_messages set retry_window_started_at = v_window where id = m1;
    result := public.sms_modem_claim(v_hash, 5);
    assert (result #>> '{messages,0,id}')::uuid = m1, format('claim: %s', result);
    result := public.sms_modem_report(v_hash, jsonb_build_array(
      jsonb_build_object('id', m1, 'ok', false, 'error', v_error)));
    select * into rec from public.notification_messages where id = m1;
    assert rec.status = 'queued' and rec.attempts = 0 and rec.sim_attempts = 0
       and rec.last_error = v_error and rec.next_attempt_at = now() + interval '1 minute',
      format('"%s" used up a try: %s', v_error, to_jsonb(rec));
    assert rec.retry_window_started_at = v_window,
      format('"%s" restarted the give-up window: %s', v_error, rec.retry_window_started_at);
  end loop;

  update public.notification_messages set next_attempt_at = now() where id = m1;
  result := public.sms_modem_claim(v_hash, 5);
  result := public.sms_modem_report(v_hash, jsonb_build_array(
    jsonb_build_object('id', m1, 'ok', false, 'error', '+CMS ERROR: Network out of order')));
  select * into rec from public.notification_messages where id = m1;
  assert rec.status = 'queued' and rec.attempts = 1,
    format('a real failure did not count: %s', to_jsonb(rec));

  delete from public.orgs where id = org_a;
end $$;
select 'sms_unsent_not_a_try: all assertions passed' as result;
