-- SIM-only SMS: a gym with an SMS modem and no paid gateway can send.
--
-- Until now every send path asked "is there an active notification_providers
-- row for this channel?" before queueing anything, so an org running on its
-- own SIM800L alone got "There is no sms gateway configured yet, so nothing
-- would go out" from the desk and no automatic messages at all.
--
-- 1. public.org_can_send(org, channel): an active gateway for the channel, or
--    (for SMS, or any channel when channel is null) an enabled SIM modem on an
--    active device. Online is not required: rows queue and wait for the SIM.
-- 2. The 14 gate checks (enqueue_*, send_*_notification, *_preview,
--    send_visitor_welcome) are rewritten in place to call it. They are patched
--    from their live definitions rather than retyped, and the block asserts
--    every one changed and none is left.
-- 3. SIM-only mode (no active SMS gateway, an enabled modem): a queued SMS waits
--    for the SIM for up to 24 hours instead of the 10-minute fallback window,
--    and send_notification_batch leaves it alone meanwhile (sms_left_for_sim).
--    After 24 hours or max_sim_attempts the batch claims it and marks it
--    skipped ("No gateway configured"), as before.

create or replace function public.sms_sim_only(p_org_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not exists (
           select 1 from public.notification_providers np
           where np.org_id = p_org_id
             and np.channel = 'sms'::public.notification_channel
             and np.is_active
         )
     and exists (
           select 1
           from public.sms_modems sm
           join public.devices d on d.id = sm.device_id and d.org_id = sm.org_id
           where sm.org_id = p_org_id
             and sm.enabled
             and d.sms_modem
             and d.status = 'active'::public.device_status
         );
$$;

create or replace function public.org_can_send(
  p_org_id uuid,
  p_channel public.notification_channel
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
           select 1 from public.notification_providers np
           where np.org_id = p_org_id
             and (p_channel is null or np.channel = p_channel)
             and np.is_active
         )
      or ((p_channel is null or p_channel = 'sms'::public.notification_channel)
          and exists (
            select 1
            from public.sms_modems sm
            join public.devices d on d.id = sm.device_id and d.org_id = sm.org_id
            where sm.org_id = p_org_id
              and sm.enabled
              and d.sms_modem
              and d.status = 'active'::public.device_status
          ));
$$;

revoke all on function public.sms_sim_only(uuid) from public, anon, authenticated;
revoke all on function public.org_can_send(uuid, public.notification_channel) from public, anon, authenticated;

-- The routing rule: also true for a SIM-only org while the row is under 24 h
-- old and has SIM attempts left, whether or not the modem is online right now.
create or replace function public.sms_left_for_sim(
  p_org_id uuid,
  p_channel public.notification_channel,
  p_sim_attempts integer,
  p_created_at timestamptz,
  p_to_address text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_channel = 'sms'::public.notification_channel
     and public.normalise_msisdn(p_to_address) is not null
     and (
       exists (
         select 1
         from public.sms_modems sm
         where sm.device_id = public.sms_modem_online(p_org_id)
           and (case when sm.sent_day = public.org_today(sm.org_id) then sm.sent_today else 0 end)
                 < sm.daily_limit
           and coalesce(p_sim_attempts, 0) < sm.max_sim_attempts
           and p_created_at > now() - make_interval(mins => sm.fallback_after_min)
       )
       or (
         public.sms_sim_only(p_org_id)
         and p_created_at > now() - interval '24 hours'
         and coalesce(p_sim_attempts, 0) < coalesce((
               select max(sm.max_sim_attempts) from public.sms_modems sm
               where sm.org_id = p_org_id and sm.enabled), 0)
       )
     );
$$;

-- Patch the live definitions: the claim window, and every gateway gate.
do $$
declare
  f record;
  v_def text;
  v_new text;
  v_left integer;
begin
  -- sms_modem_claim: in SIM-only mode the SIM takes rows up to 24 h old.
  v_def := pg_get_functiondef('public.sms_modem_claim(text,integer)'::regprocedure);
  v_new := replace(v_def,
    'and m.created_at > now() - make_interval(mins => v_m.fallback_after_min)',
    'and (m.created_at > now() - make_interval(mins => v_m.fallback_after_min)
           or (public.sms_sim_only(a.org_id) and m.created_at > now() - interval ''24 hours''))');
  if v_new = v_def then
    raise exception 'sms_modem_claim: fallback window not found';
  end if;
  execute v_new;

  for f in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'enqueue_birthday_greetings', 'enqueue_dues_cleared', 'enqueue_dues_reminders',
        'enqueue_member_welcome', 'enqueue_membership_renewed', 'enqueue_payment_received',
        'enqueue_renewal_reminders', 'enqueue_visitor_follow_ups',
        'member_notification_preview', 'send_member_notification',
        'send_visitor_notification', 'send_visitor_welcome', 'visitor_notification_preview')
  loop
    v_def := pg_get_functiondef(f.oid);
    v_new := regexp_replace(v_def,
      'exists\s*\(\s*select 1 from public\.notification_providers np\s+where np\.org_id = ([a-z_.]+) and np\.channel = ([a-z_.]+) and np\.is_active\s*\)',
      'public.org_can_send(\1, \2)', 'g');
    v_new := regexp_replace(v_new,
      'exists\s*\(\s*select 1 from public\.notification_providers np\s+where np\.org_id = ([a-z_.]+) and np\.is_active\s*\)',
      'public.org_can_send(\1, null)', 'g');
    if v_new = v_def then
      raise exception '%: no gateway gate found', f.proname;
    end if;
    if v_new ~ 'np\.is_active' then
      raise exception '%: a gateway gate is left', f.proname;
    end if;
    execute v_new;
  end loop;

  select count(*) into v_left
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname not in ('send_notification_batch', 'sms_sim_only', 'org_can_send')
    and p.prosrc ~ 'np\.is_active';
  if v_left > 0 then
    raise exception '% function(s) still gate on a gateway alone', v_left;
  end if;
end;
$$;
