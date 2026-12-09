-- Forgot PIN, final-review fixes (2026-12-09).
--
-- 1. A real ask is never dropped. The org request cap (30 asks/hour) and a new
--    daily cap on auto PIN texts (20/day per org) only stop the SMS; the
--    request is still filed for the desk. Card numbers are short and sequential,
--    so without a gym-wide SMS cap a few IPs could force hundreds of PIN
--    changes a day and drain the SIM's daily limit.
-- 2. Any error while auto-texting leaves the request pending (was: only three
--    error codes caught; anything else surfaced as a 500 for known members
--    only, which told a caller the card is real).
-- 3. A PIN text that ends failed or skipped re-opens the member's request, so
--    the desk learns the new PIN never arrived.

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
  v_ok jsonb;
  v_may_text boolean;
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

  v_member := public.member_login_lookup(p_org_slug, p_identifier);
  if v_member is null then
    return v_ok;
  end if;

  -- Always filed (one pending row per member, so the table cannot flood).
  insert into public.pin_reset_requests (org_id, member_id)
  values (v_org.id, v_member)
  on conflict (member_id) where status = 'pending'::public.pin_reset_request_status
  do update set request_count = public.pin_reset_requests.request_count + 1,
                last_requested_at = now();

  if v_mode <> 'sms' then
    return v_ok;
  end if;

  v_may_text :=
    -- this member: one PIN text a day
    not exists (
      select 1 from public.notification_messages nm
      where nm.member_id = v_member
        and nm.event = 'pin_reset'::public.notification_event
        and nm.created_at > now() - interval '24 hours')
    -- the gym: at most 30 asks an hour and 20 PIN texts a day
    and (select count(*) from public.pin_reset_requests r
         where r.org_id = v_org.id and r.last_requested_at > now() - interval '1 hour') <= 30
    and (select count(*) from public.notification_messages nm
         where nm.org_id = v_org.id
           and nm.event = 'pin_reset'::public.notification_event
           and nm.created_at > now() - interval '24 hours') < 20;

  if v_may_text then
    begin
      perform public.pin_reset_issue_sms(v_member, null);
    exception when others then
      -- Stays pending for the desk. Never surface this: it would only ever
      -- happen for a real member.
      raise warning 'pin reset auto SMS skipped: %', sqlstate;
    end;
  end if;

  return v_ok;
end;
$$;

revoke all on function public.public_pin_reset_request(text, text) from public, anon, authenticated;
grant execute on function public.public_pin_reset_request(text, text) to service_role;

create or replace function public.pin_reset_reopen_on_failure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.member_id is not null
     and new.status in ('failed', 'skipped')
     and old.status not in ('failed', 'skipped')
  then
    insert into public.pin_reset_requests (org_id, member_id)
    values (new.org_id, new.member_id)
    on conflict (member_id) where status = 'pending'::public.pin_reset_request_status
    do update set last_requested_at = now();
  end if;
  return null;
end;
$$;

revoke all on function public.pin_reset_reopen_on_failure() from public, anon, authenticated;

create trigger notification_messages_pin_reset_reopen
  after update of status on public.notification_messages
  for each row
  when (new.event = 'pin_reset'::public.notification_event)
  execute function public.pin_reset_reopen_on_failure();
