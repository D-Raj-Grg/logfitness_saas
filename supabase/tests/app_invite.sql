-- Invite to the app (2026-12-09). invite_member_to_app makes a new PIN and
-- queues an invite (SMS or email) in one of four formats: page / ios /
-- android (three editable templates) or custom text. The PIN follows the
-- Forgot PIN rules: hidden from staff until final, then scrubbed.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/app_invite.sql

do $$
declare
  org_a uuid := 'f1f1f1f1-1111-1111-1111-111111111111';
  org_b uuid := 'f2f2f2f2-2222-2222-2222-222222222222';
  br_a1 uuid := 'f1b00000-0000-0000-0000-000000000001';
  br_a2 uuid := 'f1b00000-0000-0000-0000-000000000002';
  br_b1 uuid := 'f2b00000-0000-0000-0000-000000000001';
  st_owner uuid := 'f1000000-0000-0000-0000-00000000000f';
  st_desk  uuid := 'f1000000-0000-0000-0000-00000000000d';
  st_desk2 uuid := 'f1000000-0000-0000-0000-00000000000c';
  st_bown  uuid := 'f2000000-0000-0000-0000-00000000000f';
  m1 uuid; m2 uuid; m3 uuid;
  r jsonb; msg text; pin text; n int; failed boolean; t text;
begin
  insert into public.orgs (id, name, slug, settings) values
    (org_a, 'Tau Fitness', 'tau-invite-test', jsonb_build_object(
       'app_ios_url', 'https://apps.apple.com/app/id1',
       'app_android_url', 'https://x.test/a.apk',
       'app_download_url', 'https://tau.test/app')),
    (org_b, 'Upsilon Gyms', 'ups-invite-test', '{}');
  insert into public.branches (id, org_id, name) values
    (br_a1, org_a, 'Tau One'), (br_a2, org_a, 'Tau Two'), (br_b1, org_b, 'Ups One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_owner, org_a, 'T Owner', 'owner@tau-invite.test', 'owner', '{}', 'active'),
    (st_desk,  org_a, 'T Desk',  'desk@tau-invite.test',  'front_desk', array[br_a1], 'active'),
    (st_desk2, org_a, 'T Desk2', 'desk2@tau-invite.test', 'front_desk', array[br_a2], 'active'),
    (st_bown,  org_b, 'U Owner', 'owner@ups-invite.test', 'owner', '{}', 'active');
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'Ram Thapa', '9841300001') returning id into m1;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a2, 'Sita Rai', '9841300002') returning id into m2;
  insert into public.members (org_id, home_branch_id, full_name, phone)
    values (org_a, br_a1, 'No Mobile', '12345') returning id into m3;
  insert into public.notification_providers (org_id, channel, provider, sender_id)
    values (org_a, 'sms', 'log_only', 'TauTest');

  -- defaults exist for all three formats, in both languages, each with {{pin}}
  select count(*) into n from unnest(array['app_invite','app_invite_ios','app_invite_android']) e,
       unnest(array['en','ne']) l,
       lateral public.notification_default_template(e::public.notification_event, 'sms', l) d
   where d.body like '%{{pin}}%';
  assert n = 6, format('invite defaults with {{pin}}: %s of 6', n);

  -- public links: anon may read the three links and the name, nothing else
  execute 'set local role anon';
  r := public.public_app_links('tau-invite-test');
  execute 'reset role';
  assert r = jsonb_build_object('gym_name', 'Tau Fitness', 'ios_url', 'https://apps.apple.com/app/id1',
                                'android_url', 'https://x.test/a.apk', 'download_url', 'https://tau.test/app'),
    format('public links: %s', r);
  execute 'set local role anon';
  r := public.public_app_links('nope-nope');
  execute 'reset role';
  assert r is null, 'unknown gym returned links';

  -- desk invites m1 (page format, SMS)
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text))::text, true);
  execute 'set local role authenticated';
  r := public.app_invite_preview(m1, 'page');
  assert r->>'body' = 'Hi Ram, get the Tau Fitness app: https://tau.test/app Sign in with 9841300001 and PIN ••••••. Keep the PIN private.',
    format('preview: %s', r->>'body');
  assert (r->>'can_sms')::boolean and not (r->>'can_email')::boolean, format('preview channels: %s', r);
  r := public.invite_member_to_app(m1, 'sms', 'page');
  assert r = '{"result":"ok","to":"98413xxxxx"}'::jsonb, format('invite answered %s', r);
  select count(*) into n from public.notification_messages where member_id = m1;
  assert n = 0, 'desk sees the queued invite (it carries the PIN)';
  failed := false;
  begin perform public.invite_member_to_app(m2, 'sms', 'page');  -- branch 2
  exception when no_data_found then failed := true; end;
  assert failed, 'desk of branch 1 invited a branch-2 member';
  failed := false;
  begin perform public.invite_member_to_app(m3, 'sms', 'page');  -- no mobile
  exception when check_violation then failed := true; end;
  assert failed, 'invited a member with no mobile by SMS';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'email', 'page');  -- no email / no channel
  exception when check_violation then failed := true; end;
  assert failed, 'invited by email with no email';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'Hi {{first_name}}, here: {{app_link}}');
  exception when check_violation then failed := true; end;
  assert failed, 'custom invite without {{pin}} accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', repeat('x', 475) || ' {{pin}}');
  exception when check_violation then failed := true; end;
  assert failed, 'custom invite over 480 characters accepted';
  r := public.invite_member_to_app(m1, 'sms', 'android');
  r := public.invite_member_to_app(m1, 'sms', 'custom', 'Yo {{first_name}} {{ios_link}} PIN {{pin}}');
  execute 'reset role';

  select m.body into msg from public.notification_messages m
   where m.member_id = m1 and m.event = 'app_invite' and m.body like 'Hi %';
  assert msg ~ '^Hi Ram, get the Tau Fitness app: https://tau\.test/app Sign in with 9841300001 and PIN [0-9]{6}\. Keep the PIN private\.$',
    format('page body: %s', msg);
  select count(*) into n from public.notification_messages
   where member_id = m1 and event = 'app_invite_android' and body like '%https://x.test/a.apk%';
  assert n = 1, 'android format did not use the android link';
  select m.body into msg from public.notification_messages m
   where m.member_id = m1 and m.event = 'app_invite' and m.body like 'Yo %';
  assert msg ~ '^Yo Ram https://apps\.apple\.com/app/id1 PIN [0-9]{6}$', format('custom body: %s', msg);
  pin := substring(msg from 'PIN ([0-9]{6})');
  assert (public.verify_member_pin(m1, pin))->>'result' = 'ok', 'latest invite PIN does not verify';
  assert (select app_invited_at is not null and app_invited_via = 'sms' from public.members where id = m1),
    'invite not recorded on the member';

  -- final -> scrubbed and visible; not re-queueable
  update public.notification_messages set status = 'sent' where member_id = m1;
  select count(*) into n from public.notification_messages where member_id = m1 and body ~ '[0-9]{6}';
  assert n = 0, 'sent invite still carries the PIN';
  failed := false;
  begin update public.notification_messages set status = 'queued' where member_id = m1;
  exception when check_violation then failed := true; end;
  assert failed, 'a scrubbed invite was re-queued';

  -- a custom invite template must keep {{pin}}
  failed := false;
  begin
    insert into public.notification_templates (org_id, event, channel, locale, body)
    values (org_a, 'app_invite_ios', 'sms', 'en', 'Get it: {{ios_link}}');
  exception when check_violation then failed := true; end;
  assert failed, 'invite template without {{pin}} saved';

  -- login stamp: first stays, last moves; service role only
  execute 'set local role service_role';
  perform public.member_app_login_stamp(m1);
  execute 'reset role';
  select app_first_login_at::text into t from public.members where id = m1;
  assert t is not null, 'first login not stamped';
  perform pg_sleep(0.01);
  execute 'set local role service_role';
  perform public.member_app_login_stamp(m1);
  execute 'reset role';
  assert (select app_first_login_at::text = t and app_last_login_at > app_first_login_at from public.members where id = m1),
    'stamp moved first login or did not move last login';

  -- settings: owner only, https only
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';
  r := public.set_org_setting('app_android_url', '"https://cdn.test/b.apk"'::jsonb);
  assert r->>'app_android_url' = 'https://cdn.test/b.apk', 'android url not saved';
  failed := false;
  begin perform public.set_org_setting('app_ios_url', '"http://insecure.test"'::jsonb);
  exception when sqlstate '22023' then failed := true; end;
  assert failed, 'http link accepted';
  r := public.set_org_setting('app_download_url', 'null'::jsonb);
  execute 'reset role';

  -- {{pin}} must stand alone; scrub takes whole digit runs and the subject
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text))::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'PIN 0{{pin}}');
  exception when check_violation then failed := true; end;
  assert failed, 'digit glued to {{pin}} accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', '{{login_id}}{{pin}}');
  exception when check_violation then failed := true; end;
  assert failed, 'placeholder glued to {{pin}} accepted';
  execute 'reset role';
  failed := false;
  begin insert into public.notification_templates (org_id, event, channel, locale, body)
        values (org_a, 'app_invite', 'sms', 'en', 'x {{pin}}9');
  exception when check_violation then failed := true; end;
  assert failed, 'template with digit glued to {{pin}} saved';
  failed := false;
  begin insert into public.notification_templates (org_id, event, channel, locale, subject, body)
        values (org_a, 'app_invite', 'email', 'en', 'Your PIN {{pin}}', 'x {{pin}} y');
  exception when check_violation then failed := true; end;
  assert failed, 'template subject with {{pin}} saved';
  insert into public.notification_messages (org_id, member_id, channel, event, to_address, subject, body, dedupe_key)
    values (org_a, m1, 'email', 'app_invite', 'r@x.test', 'S 1234567', 'code 12345678 end', 'scrub-run');
  update public.notification_messages set status = 'sent' where dedupe_key = 'scrub-run';
  select count(*) into n from public.notification_messages
   where dedupe_key = 'scrub-run' and (body ~ '[0-9]' or subject ~ '[0-9]');
  assert n = 0, 'scrub left digits of a long run or in the subject';

  -- typed links refused; a text that renders past 1000 characters is refused
  update public.orgs set settings = settings || jsonb_build_object('app_android_url', 'https://x.test/' || repeat('a', 280))
   where id = org_a;
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text))::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom',
    '{{android_link}} {{android_link}} {{android_link}} ' || repeat('y', 100) || ' {{pin}} {{android_link}}');
  exception when check_violation then failed := true; end;
  assert failed, 'invite rendering past 1000 characters accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'See https://evil.test/?p={{pin}} now');
  exception when check_violation then failed := true; end;
  assert failed, 'typed link accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'See www.evil.test {{pin}}');
  exception when check_violation then failed := true; end;
  assert failed, 'www link accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'See evil.test/?p={{pin}} now');
  exception when check_violation then failed := true; end;
  assert failed, 'URL character touching {{pin}} accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'See evil.test/p:{{pin}} now');
  exception when check_violation then failed := true; end;
  assert failed, 'colon-joined {{pin}} accepted';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'custom', 'PIN {{pin}}.evil.test');
  exception when check_violation then failed := true; end;
  assert failed, '{{pin}} as a subdomain accepted';
  execute 'reset role';

  -- preview hands back the raw page wording for Custom
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text))::text, true);
  execute 'set local role authenticated';
  r := public.app_invite_preview(m1, 'ios');
  assert r->>'template' like '%{{app_link}}%{{pin}}%', format('preview template: %s', r->>'template');
  execute 'reset role';

  -- another gym's owner cannot invite this gym's member
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_b::text, 'staff_id', st_bown::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';
  failed := false;
  begin perform public.invite_member_to_app(m1, 'sms', 'ios');
  exception when no_data_found then failed := true; end;
  assert failed, 'another gym invited this gym''s member';
  execute 'reset role';

  -- a failed invite reopens only a Forgot PIN request it closed
  update public.orgs set settings = settings || '{"app_download_url":"https://tau.test/app"}' where id = org_a;
  insert into public.pin_reset_requests (org_id, member_id) values (org_a, m1);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_owner::text,
    'staff_role', 'owner', 'branch_ids', json_build_array())::text, true);
  execute 'set local role authenticated';
  r := public.invite_member_to_app(m1, 'sms', 'page');
  r := public.invite_member_to_app(m2, 'sms', 'page');
  execute 'reset role';
  assert not exists (select 1 from public.pin_reset_requests where member_id = m1 and status = 'pending'),
    'invite did not close the pending request';
  update public.notification_messages set status = 'failed' where member_id in (m1, m2) and status = 'queued';
  assert exists (select 1 from public.pin_reset_requests where member_id = m1 and status = 'pending'),
    'failed invite did not reopen the request it closed';
  assert not exists (select 1 from public.pin_reset_requests where member_id = m2),
    'failed invite created a request for a member who never asked';

  delete from public.orgs where id in (org_a, org_b);
  raise notice 'app_invite: all assertions passed';
end;
$$;
