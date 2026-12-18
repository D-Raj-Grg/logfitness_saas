-- "Invite to member app" as an automatic message.
--
-- When an org has the app_invite rule on (the default), a member's first
-- membership queues the member-app invite with a fresh PIN, once. It runs in
-- the database (a deferred trigger on memberships) so the web console and the
-- Flutter staff app both get it.
--
-- Never re-invites and never resets a PIN: the member must have no invite on
-- record (app_invited_at, or any app_invite* message), no PIN, no app account
-- and no app sign-in. Opted-out, archived and left members are skipped
-- (member_is_contactable), as are members without a usable mobile number,
-- gyms that cannot send SMS, and gyms whose download link is not set yet.
-- The text is the gym's "Download page" invite, the same one
-- invite_member_to_app sends by default (p_format 'page').

-- 1. The rule: on for every org that exists, and for every new org.
insert into public.notification_rules (org_id, event, channel, enabled, offset_days, min_amount_paisa, repeat_after_days)
select o.id, 'app_invite', 'sms', true, 0, 0, 7
  from public.orgs o
on conflict (org_id, event, channel, offset_days) do nothing;

create or replace function public.seed_notification_rules(p_org_id uuid)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into public.notification_rules (org_id, event, channel, enabled, offset_days, min_amount_paisa, repeat_after_days)
  values
    (p_org_id, 'renewal_reminder',  'sms', true,  7, 0, 7),
    (p_org_id, 'renewal_reminder',  'sms', true,  1, 0, 7),
    (p_org_id, 'dues_reminder',     'sms', true,  3, 0, 7),
    (p_org_id, 'birthday_greeting', 'sms', true,  0, 0, 7),
    (p_org_id, 'visitor_welcome',   'sms', false, 0, 0, 7),
    (p_org_id, 'visitor_follow_up', 'sms', false, 3, 0, 7),
    (p_org_id, 'member_welcome',    'sms', false, 0, 0, 7),
    (p_org_id, 'payment_received',  'sms', false, 0, 0, 7),
    (p_org_id, 'dues_cleared',      'sms', false, 0, 0, 7),
    (p_org_id, 'app_invite',        'sms', true,  0, 0, 7)
  on conflict (org_id, event, channel, offset_days) do nothing;
$function$;

-- 2. The send. Internal: no staff check (the owner's rule is the permission).
create or replace function public.auto_app_invite(p_member_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_member public.members%rowtype;
  v_r record;
  v_pin text;
  v_to text;
begin
  -- Lock the member so two first memberships in one go cannot both invite.
  select * into v_member from public.members where id = p_member_id for update;
  if not found then
    return false;
  end if;

  if not exists (
    select 1 from public.notification_rules rule
     where rule.org_id = v_member.org_id
       and rule.event = 'app_invite'::public.notification_event
       and rule.channel = 'sms'::public.notification_channel
       and rule.enabled
  ) then
    return false;
  end if;

  if not public.member_is_contactable(p_member_id) then
    return false;
  end if;

  -- Already invited, already on the app, or already holding a PIN: leave alone.
  if v_member.app_invited_at is not null
     or v_member.app_last_login_at is not null
     or v_member.app_first_login_at is not null
     or v_member.auth_user_id is not null
     or exists (select 1 from public.member_pins p where p.member_id = p_member_id)
     or exists (
       select 1 from public.notification_messages nm
        where nm.org_id = v_member.org_id
          and nm.member_id = p_member_id
          and nm.event in ('app_invite', 'app_invite_ios', 'app_invite_android'))
  then
    return false;
  end if;

  -- No usable number, or no way to send SMS.
  if public.app_invite_channel_problem(v_member, 'sms') is not null then
    return false;
  end if;

  -- The download link is not set up yet.
  select * into v_r from public.app_invite_render(v_member, 'sms', 'page', null, '000000');
  if v_r.problem is not null then
    return false;
  end if;

  v_pin := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');

  perform set_config('app.pin_delivery', 'sms', true);
  insert into public.member_pins (member_id, org_id, pin_hash, failed_attempts, locked_until, lock_level, set_by, set_at)
  values (p_member_id, v_member.org_id, extensions.crypt(v_pin, extensions.gen_salt('bf', 8)),
          0, null, 0, public.jwt_staff_id(), now());
  perform set_config('app.pin_delivery', '', true);
  perform public.member_pin_audit(v_member, false, true);

  select * into v_r from public.app_invite_render(v_member, 'sms', 'page', null, v_pin);
  if length(v_r.body) >= 1000 or v_r.body !~ ('(^|[^0-9])' || v_pin || '([^0-9]|$)') then
    raise exception 'The invite is too long once the links are filled in.'
      using errcode = 'check_violation';
  end if;

  v_to := public.normalise_msisdn(v_member.phone);

  insert into public.notification_messages
    (org_id, branch_id, member_id, channel, event, to_address, body, dedupe_key, created_by)
  values
    (v_member.org_id, v_member.home_branch_id, p_member_id, 'sms', v_r.event, v_to, v_r.body,
     -- One automatic invite per member, ever.
     'app_invite_auto:' || p_member_id::text,
     public.jwt_staff_id());

  update public.members
     set app_invited_at = now(), app_invited_via = 'sms'
   where id = p_member_id;

  return true;
end;
$function$;

revoke execute on function public.auto_app_invite(uuid) from public, anon, authenticated;

-- 3. The trigger: a member's first membership. Deferred to commit, so a card
-- handed out in the same registration is the login ID in the text, and a PIN
-- or invite given at the desk in the same go wins.
create or replace function public.enqueue_auto_app_invite()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  begin
    if exists (
      select 1 from public.memberships m2
       where m2.member_id = new.member_id
         and m2.org_id = new.org_id
         and m2.id <> new.id
    ) then
      return new;
    end if;

    perform public.auto_app_invite(new.member_id);
  exception
    when others then
      -- Logged, not raised. The membership is sold either way.
      raise warning 'app invite not queued for %: %', new.member_id, sqlerrm;
  end;
  return new;
end;
$function$;

revoke execute on function public.enqueue_auto_app_invite() from public, anon, authenticated;

drop trigger if exists memberships_enqueue_app_invite on public.memberships;
create constraint trigger memberships_enqueue_app_invite
  after insert on public.memberships
  deferrable initially deferred
  for each row execute function public.enqueue_auto_app_invite();
