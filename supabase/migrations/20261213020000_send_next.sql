-- "Send next" on a waiting message: the SIM takes the oldest first, one every
-- send_gap_sec, so a receipt or PIN could wait an hour behind a bulk send.
-- priority_at puts a row at the front (latest press first). It does not skip
-- the gap, a network pause or the daily limit.

alter table public.notification_messages add column priority_at timestamptz;

create or replace function public.prioritise_notification(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.notification_messages;
begin
  select * into v_row from public.notification_messages where id = p_id for update;

  if v_row.id is null or not public.is_org_member(v_row.org_id) or not public.jwt_is_staff() then
    raise exception 'That message does not exist'
      using errcode = 'no_data_found';
  end if;

  if not (public.jwt_is_owner()
          or (public.jwt_staff_role() = 'manager'::public.staff_role
              and (v_row.branch_id is null or public.has_branch_access(v_row.branch_id)))) then
    raise exception 'Only an owner or the branch manager can move a message up'
      using errcode = 'insufficient_privilege';
  end if;

  if v_row.status <> 'queued'::public.notification_status then
    raise exception 'Only a message that is still waiting can be moved up'
      using errcode = 'check_violation';
  end if;

  -- least() leaves a time already past as it is, so the give-up clock is kept.
  update public.notification_messages
     set priority_at = now(),
         next_attempt_at = least(next_attempt_at, now()),
         scheduled_for = least(scheduled_for, now())
   where id = p_id;
end;
$$;
revoke execute on function public.prioritise_notification(uuid) from public, anon;
grant execute on function public.prioritise_notification(uuid) to authenticated;

create or replace function public.sms_modem_claim(p_key_hash text, p_limit integer default 5)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a record;
  v_m public.sms_modems%rowtype;
  v_today date;
  v_limit integer;
  v_max integer;
  v_hours integer;
  v_msgs jsonb;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  select * into v_m from public.sms_modems sm where sm.device_id = a.device_id for update;
  if not found or not v_m.enabled or v_m.paused
     or public.sms_route(a.org_id) is distinct from 'sim' then
    return jsonb_build_object('decision', 'ok', 'messages', '[]'::jsonb);
  end if;

  v_today := public.org_today(a.org_id);
  if v_m.sent_day is distinct from v_today then
    update public.sms_modems sm
       set sent_today = 0, sent_day = v_today
     where sm.device_id = a.device_id
    returning * into v_m;
  end if;

  v_limit := least(greatest(coalesce(p_limit, 5), 1), 10,
                   greatest(v_m.daily_limit - v_m.sent_today, 0));
  if v_limit = 0 then
    return jsonb_build_object('decision', 'ok', 'messages', '[]'::jsonb);
  end if;

  v_max := public.sms_retry_max(a.org_id);
  v_hours := public.sms_give_up_hours(a.org_id);

  with due as (
    select m.id
    from public.notification_messages m
    where m.org_id = a.org_id
      and m.channel = 'sms'::public.notification_channel
      and m.status = 'queued'::public.notification_status
      and m.next_attempt_at <= now()
      and m.attempts < v_max
      and now() < m.retry_window_started_at + make_interval(hours => v_hours)
      and public.normalise_msisdn(m.to_address) is not null
    order by m.priority_at desc nulls last, m.created_at, m.id
    limit v_limit
    for update skip locked
  ),
  claimed as (
    update public.notification_messages m
       set status = 'sending'::public.notification_status,
           provider = 'device_sim'::public.notification_provider,
           route = 'sim',
           device_id = a.device_id,
           sim_attempts = m.sim_attempts + 1,
           attempts = m.attempts + 1,
           sent_at = now()
      from due d
     where m.id = d.id
    returning m.id, m.to_address, m.body, m.created_at, m.priority_at
  )
  select coalesce(
           jsonb_agg(jsonb_build_object(
             'id', c.id,
             'to', '977' || public.normalise_msisdn(c.to_address),
             'body', c.body)
             order by c.priority_at desc nulls last, c.created_at, c.id),
           '[]'::jsonb)
    into v_msgs
  from claimed c;

  return jsonb_build_object('decision', 'ok', 'messages', v_msgs);
end;
$function$;

revoke all on function public.sms_modem_claim(text, integer) from public, anon, authenticated;
grant execute on function public.sms_modem_claim(text, integer) to service_role;

drop function public.pin_messages_waiting(uuid[]);

create or replace function public.pin_messages_waiting(p_branch_ids uuid[] default null)
returns table (
  id uuid,
  created_at timestamptz,
  member_id uuid,
  branch_id uuid,
  channel public.notification_channel,
  event public.notification_event,
  to_address text,
  status public.notification_status,
  route text,
  created_by uuid,
  attempts integer,
  last_error text,
  body text,
  next_attempt_at timestamptz,
  scheduled_for timestamptz,
  sent_at timestamptz,
  retry_window_started_at timestamptz,
  priority_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.created_at, m.member_id, m.branch_id, m.channel, m.event, m.to_address,
         m.status, m.route, m.created_by, m.attempts, m.last_error,
         regexp_replace(m.body, '(^|[^0-9])[0-9]{6}(?![0-9])', '\1••••••', 'g'),
         m.next_attempt_at, m.scheduled_for, m.sent_at, m.retry_window_started_at, m.priority_at
    from public.notification_messages m
   where m.org_id = public.jwt_org_id()
     and public.jwt_is_staff()
     and (public.jwt_is_owner()
          or public.jwt_staff_role() = 'manager'::public.staff_role
          or m.branch_id is null
          or public.has_branch_access(m.branch_id))
     and public.notification_carries_pin(m.event)
     and m.status in ('queued', 'sending')
     and (p_branch_ids is null or m.branch_id is null or m.branch_id = any (p_branch_ids))
   order by m.created_at desc, m.id desc
   limit 500;
$$;

revoke all on function public.pin_messages_waiting(uuid[]) from public, anon;
grant execute on function public.pin_messages_waiting(uuid[]) to authenticated;
