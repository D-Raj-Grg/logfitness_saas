-- Forgot PIN: the functions behind pin_reset_requests (2026-12-09).
--
--   pin_reset_issue_sms        internal: new PIN, hash it, queue the SMS to the
--                              phone on the member's record. Returns the masked
--                              number, never the PIN.
--   public_pin_reset_request   service role (pin-reset Edge Function): file or
--                              bump the request; with orgs.settings
--                              pin_reset_auto_sms on, text a PIN at most once a
--                              day per member. Its answer never says whether the
--                              card/phone belongs to a member.
--   send_member_pin_sms        desk: text a new PIN to a member.
--   handle_pin_reset_request   desk: dismiss a request.
--   member_pins trigger        any new PIN closes the member's pending request.
--   set_org_setting            learns pin_reset_auto_sms (owner only, boolean).
--   notification_messages      a pin_reset row is hidden from staff until it is
--                              final, and its final body has the PIN blanked.

-- TRUNCATE ignores RLS; Supabase grants it to the API roles by default.
revoke truncate, references, trigger on public.pin_reset_requests from public, anon, authenticated;

create or replace function public.pin_reset_issue_sms(p_member_id uuid, p_actor uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members%rowtype;
  v_to text;
  v_pin text;
  v_had boolean;
  v_org_name text;
  v_locale text;
  v_body text;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;

  if v_member.auth_user_id is not null
     and exists (select 1 from public.staff s where s.auth_user_id = v_member.auth_user_id)
  then
    raise exception 'This member''s app account is also a staff login; a PIN cannot be set'
      using errcode = 'insufficient_privilege';
  end if;

  v_to := public.normalise_msisdn(v_member.phone);
  if v_to is null then
    raise exception 'This member has no mobile number to text. Give them a PIN at the desk instead.'
      using errcode = 'check_violation';
  end if;

  if not public.org_can_send(v_member.org_id, 'sms'::public.notification_channel) then
    raise exception 'SMS is not set up for this gym, so a PIN cannot be texted. Give it at the desk instead.'
      using errcode = 'check_violation';
  end if;

  v_pin := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');

  select exists (select 1 from public.member_pins where member_id = p_member_id) into v_had;

  -- Tells member_pins_close_reset how this request was closed.
  perform set_config('app.pin_delivery', 'sms', true);
  insert into public.member_pins (member_id, org_id, pin_hash, failed_attempts, locked_until, lock_level, set_by, set_at)
  values (p_member_id, v_member.org_id, extensions.crypt(v_pin, extensions.gen_salt('bf', 8)),
          0, null, 0, p_actor, now())
  on conflict (member_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null, lock_level = 0,
        set_by = excluded.set_by, set_at = excluded.set_at;
  perform set_config('app.pin_delivery', '', true);

  perform public.member_pin_audit(v_member, v_had, true);

  select o.name, o.settings->>'notification_locale' into v_org_name, v_locale
  from public.orgs o where o.id = v_member.org_id;

  v_body := case when v_locale = 'ne'
    then format('%s: तपाईंको नयाँ एप PIN %s हो। तपाईंले नमागेको भए रिसेप्सनमा फोन गर्नुहोस्।', v_org_name, v_pin)
    else format('%s: your new app PIN is %s. Didn''t ask for it? Call reception.', v_org_name, v_pin)
  end;

  insert into public.notification_messages
    (org_id, branch_id, member_id, channel, event, to_address, body, dedupe_key, created_by)
  values
    (v_member.org_id, v_member.home_branch_id, p_member_id, 'sms', 'pin_reset', v_to, v_body,
     'pin_reset:' || p_member_id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
     p_actor);

  return left(v_to, 5) || repeat('x', greatest(length(v_to) - 5, 0));
end;
$$;

revoke all on function public.pin_reset_issue_sms(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.public_pin_reset_request(p_org_slug text, p_identifier text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.orgs%rowtype;
  v_mode text := 'desk';
  v_member uuid;
  v_recent integer;
  v_ok jsonb;
begin
  select * into v_org from public.orgs o
  where o.slug = p_org_slug and o.status = 'active'::public.org_status;
  if not found then
    return jsonb_build_object('result', 'ok', 'mode', 'desk');
  end if;

  -- The mode is the gym's, never the member's: the same for everyone who asks.
  if coalesce(v_org.settings->>'pin_reset_auto_sms', 'false') = 'true'
     and public.org_can_send(v_org.id, 'sms'::public.notification_channel)
  then
    v_mode := 'sms';
  end if;
  v_ok := jsonb_build_object('result', 'ok', 'mode', v_mode);

  -- Org ceiling: more than 30 members asking within an hour is a flood.
  select count(*) into v_recent from public.pin_reset_requests
  where org_id = v_org.id and last_requested_at > now() - interval '1 hour';
  if v_recent >= 30 then
    return v_ok;
  end if;

  v_member := public.member_login_lookup(p_org_slug, p_identifier);
  if v_member is null then
    return v_ok;
  end if;

  insert into public.pin_reset_requests (org_id, member_id)
  values (v_org.id, v_member)
  on conflict (member_id) where status = 'pending'::public.pin_reset_request_status
  do update set request_count = public.pin_reset_requests.request_count + 1,
                last_requested_at = now();

  if v_mode = 'sms' and not exists (
       select 1 from public.notification_messages nm
       where nm.member_id = v_member
         and nm.event = 'pin_reset'::public.notification_event
         and nm.created_at > now() - interval '24 hours')
  then
    begin
      perform public.pin_reset_issue_sms(v_member, null);
    exception when check_violation or insufficient_privilege or no_data_found then
      null;  -- stays pending for the desk
    end;
  end if;

  return v_ok;
end;
$$;

revoke all on function public.public_pin_reset_request(text, text) from public, anon, authenticated;
grant execute on function public.public_pin_reset_request(text, text) to service_role;

create or replace function public.send_member_pin_sms(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to text;
begin
  perform public.member_pin_authorize(p_member_id);
  v_to := public.pin_reset_issue_sms(p_member_id, public.jwt_staff_id());
  return jsonb_build_object('result', 'ok', 'to', v_to);
end;
$$;

revoke all on function public.send_member_pin_sms(uuid) from public, anon;
grant execute on function public.send_member_pin_sms(uuid) to authenticated;

create or replace function public.handle_pin_reset_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.pin_reset_requests%rowtype;
begin
  select * into v_req from public.pin_reset_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'no_data_found';
  end if;
  perform public.member_pin_authorize(v_req.member_id);
  if v_req.status <> 'pending'::public.pin_reset_request_status then
    raise exception 'This request was already handled' using errcode = 'check_violation';
  end if;
  update public.pin_reset_requests
     set status = 'rejected', handled_at = now(), handled_by = public.jwt_staff_id()
   where id = p_request_id;
end;
$$;

revoke all on function public.handle_pin_reset_request(uuid) from public, anon;
grant execute on function public.handle_pin_reset_request(uuid) to authenticated;

-- Any new PIN (desk dialog, desk SMS, auto SMS) closes the pending request.
create or replace function public.member_pins_close_reset()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.pin_reset_requests
     set status = 'done',
         handled_at = now(),
         handled_by = new.set_by,
         delivery = coalesce(nullif(current_setting('app.pin_delivery', true), ''), 'desk')
   where member_id = new.member_id
     and status = 'pending'::public.pin_reset_request_status;
  return null;
end;
$$;

revoke all on function public.member_pins_close_reset() from public, anon, authenticated;

create trigger member_pins_close_reset
  after insert or update of pin_hash on public.member_pins
  for each row execute function public.member_pins_close_reset();

-- A texted PIN does not stay readable once the message is final.
create or replace function public.notification_messages_scrub_pin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.event = 'pin_reset'::public.notification_event
     and new.status in ('sent', 'skipped', 'cancelled')
  then
    new.body := regexp_replace(new.body, '[0-9]{6}', '******', 'g');
  end if;
  return new;
end;
$$;

revoke all on function public.notification_messages_scrub_pin() from public, anon, authenticated;

create trigger notification_messages_scrub_pin
  before update on public.notification_messages
  for each row execute function public.notification_messages_scrub_pin();

-- Staff never see a pin_reset message while it still carries the PIN.
drop policy "staff read notification messages" on public.notification_messages;
create policy "staff read notification messages" on public.notification_messages
  for select to authenticated
  using (
    public.is_org_member(org_id)
    and public.jwt_is_staff()
    and (public.jwt_is_owner()
         or public.jwt_staff_role() = 'manager'::public.staff_role
         or branch_id is null
         or public.has_branch_access(branch_id))
    and (event <> 'pin_reset'::public.notification_event
         or status in ('sent', 'skipped', 'cancelled'))
  );

-- set_org_setting learns pin_reset_auto_sms. Patched from the live definition
-- so every other key stays exactly as it is.
do $$
declare
  v_def text := pg_get_functiondef('public.set_org_setting(text,jsonb)'::regprocedure);
  v_new text;
begin
  if v_def like '%pin_reset_auto_sms%' then
    return;
  end if;
  v_new := regexp_replace(v_def,
    '(\n\s*else\s*\n\s*raise exception ''Unknown setting)',
    E'\n  elsif _key = ''pin_reset_auto_sms'' then\n'
    || E'    if _value is null or jsonb_typeof(_value) <> ''boolean'' then\n'
    || E'      raise exception ''pin_reset_auto_sms must be true or false''\n'
    || E'        using errcode = ''22023'';\n'
    || E'    end if;\\1');
  if v_new = v_def then
    raise exception 'set_org_setting: could not find the Unknown setting branch to patch';
  end if;
  execute v_new;
end;
$$;
