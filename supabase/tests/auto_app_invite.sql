-- Automatic member-app invite (2026-12-18). With the org's app_invite rule on
-- (the default), a member's first membership queues the "Download page"
-- invite with a new PIN, once. Nobody already invited, holding a PIN or on the
-- app is touched; opted-out members, bad numbers and gyms without a link are
-- skipped.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/auto_app_invite.sql

do $$
declare
  org_a uuid := 'f7f7f7f7-7777-7777-7777-777777777777';
  org_b uuid := 'f8f8f8f8-8888-8888-8888-888888888888';
  br_a uuid := 'f7b00000-0000-0000-0000-000000000001';
  br_b uuid := 'f8b00000-0000-0000-0000-000000000001';
  plan_a uuid := 'f7e00000-0000-0000-0000-0000000000a1';
  plan_b uuid := 'f8e00000-0000-0000-0000-0000000000b1';
  m_new uuid; m_opt uuid; m_inv uuid; m_pin uuid; m_app uuid; m_bad uuid; m_off uuid; m_nolink uuid;
  n int; body text; hash_before text; hash_after text;
begin
  execute 'set constraints public.memberships_enqueue_app_invite immediate';

  insert into public.orgs (id, name, slug, settings) values
    (org_a, 'Phi Fitness', 'phi-auto-invite-test', jsonb_build_object('app_download_url', 'https://phi.test/app')),
    (org_b, 'Chi Gyms', 'chi-auto-invite-test', '{}');
  insert into public.branches (id, org_id, name) values (br_a, org_a, 'Phi One'), (br_b, org_b, 'Chi One');
  insert into public.membership_plans (id, org_id, name, plan_type, price_paisa, duration_days, branch_ids) values
    (plan_a, org_a, 'Phi Monthly', 'time', 200000, 30, array[br_a]),
    (plan_b, org_b, 'Chi Monthly', 'time', 200000, 30, array[br_b]);
  insert into public.notification_providers (org_id, channel, provider, sender_id) values
    (org_a, 'sms', 'log_only', 'PhiTest'), (org_b, 'sms', 'log_only', 'ChiTest');

  -- New orgs get the rule, switched on.
  select count(*) into n from public.notification_rules
   where org_id in (org_a, org_b) and event = 'app_invite' and channel = 'sms' and enabled;
  assert n = 2, format('app_invite rules on for new orgs: %s of 2', n);

  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a, 'Hari Karki', '9841400001') returning id into m_new;
  insert into public.members (org_id, home_branch_id, full_name, phone, notifications_opt_out)
    values (org_a, br_a, 'Opted Out', '9841400002', true) returning id into m_opt;
  insert into public.members (org_id, home_branch_id, full_name, phone, app_invited_at)
    values (org_a, br_a, 'Already Invited', '9841400003', now() - interval '1 day') returning id into m_inv;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a, 'Has Pin', '9841400004') returning id into m_pin;
  insert into public.member_pins (member_id, org_id, pin_hash)
    values (m_pin, org_a, extensions.crypt('123456', extensions.gen_salt('bf', 4)));
  select pin_hash into hash_before from public.member_pins where member_id = m_pin;
  insert into public.members (org_id, home_branch_id, full_name, phone, app_last_login_at)
    values (org_a, br_a, 'On App', '9841400005', now()) returning id into m_app;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a, 'Bad Number', '12345') returning id into m_bad;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_b, br_b, 'No Link', '9841400007') returning id into m_nolink;

  -- First membership for each.
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type,
                                  start_date, end_date, price_paisa, status)
  select org_a, br_a, m, plan_a, 'Phi Monthly', 'time', current_date, current_date + 30, 200000, 'active'
    from unnest(array[m_new, m_opt, m_inv, m_pin, m_app, m_bad]) m;
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type,
                                  start_date, end_date, price_paisa, status)
  values (org_b, br_b, m_nolink, plan_b, 'Chi Monthly', 'time', current_date, current_date + 30, 200000, 'active');

  -- The new member: one invite, a PIN, marked invited.
  select count(*), max(nm.body) into n, body from public.notification_messages nm
   where nm.member_id = m_new and nm.event = 'app_invite' and nm.status = 'queued'
     and nm.dedupe_key = 'app_invite_auto:' || m_new and nm.to_address = public.normalise_msisdn('9841400001');
  assert n = 1, format('new member invites: %s', n);
  assert body like 'Hi Hari, get the Phi Fitness app: https://phi.test/app Sign in with 9841400001 and PIN %',
    format('invite body: %s', body);
  assert body ~ 'PIN [0-9]{6}', 'invite has no PIN';
  assert exists (select 1 from public.member_pins where member_id = m_new), 'no PIN made';
  assert (select app_invited_at is not null and app_invited_via = 'sms' from public.members where id = m_new),
    'member not marked invited';

  -- A second plan does not invite again.
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type,
                                  start_date, end_date, price_paisa, status)
  values (org_a, br_a, m_new, plan_a, 'Phi Monthly', 'time', current_date + 31, current_date + 61, 200000, 'active');
  select count(*) into n from public.notification_messages where member_id = m_new;
  assert n = 1, format('re-invited on renewal: %s', n);

  -- Everyone else: nothing queued, nothing reset.
  select count(*) into n from public.notification_messages
   where member_id in (m_opt, m_inv, m_pin, m_app, m_bad, m_nolink);
  assert n = 0, format('skipped members got %s messages', n);
  select count(*) into n from public.member_pins where member_id in (m_opt, m_inv, m_app, m_bad, m_nolink);
  assert n = 0, format('skipped members got %s PINs', n);
  select pin_hash into hash_after from public.member_pins where member_id = m_pin;
  assert hash_after = hash_before, 'an existing PIN was reset';

  -- Switched off: no invite.
  update public.notification_rules set enabled = false where org_id = org_a and event = 'app_invite';
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a, 'Rule Off', '9841400008') returning id into m_off;
  insert into public.memberships (org_id, branch_id, member_id, plan_id, plan_name, plan_type,
                                  start_date, end_date, price_paisa, status)
  values (org_a, br_a, m_off, plan_a, 'Phi Monthly', 'time', current_date, current_date + 30, 200000, 'active');
  select count(*) into n from public.notification_messages where member_id = m_off;
  assert n = 0, 'invited with the rule off';
  assert (select app_invited_at is null from public.members where id = m_off), 'marked invited with the rule off';

  raise notice 'auto_app_invite: ok';
end $$;
