-- Send now, review fixes (20261208150000_send_now):
-- * skipped_recent was counted after the insert, so everyone just queued showed
--   up as "recent" too. Counted before the insert now.
-- * People with no usable number are no longer written as a `skipped` row on
--   every press; they are only reported in no_number.

create or replace function public.send_notification_now(
  p_event public.notification_event,
  p_include_recent boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.jwt_org_id();
  v_actor uuid := public.jwt_staff_id();
  tpl record;
  v_stamp text := to_char(now(), 'YYYYMMDDHH24MI');
  v_queued integer;
  v_no_number integer;
  v_skipped integer;
begin
  if v_actor is null or not public.jwt_is_owner() then
    raise exception 'Only an owner can send this by hand'
      using errcode = 'insufficient_privilege';
  end if;

  if not public.org_can_send(v_org, 'sms'::public.notification_channel) then
    raise exception 'There is no SIM or SMS gateway set up yet, so nothing would go out'
      using errcode = 'check_violation';
  end if;

  select * into tpl from public.resolve_notification_template(
    v_org, p_event, 'sms'::public.notification_channel, public.org_notification_locale(v_org));
  if tpl.body is null or length(btrim(tpl.body)) = 0 then
    raise exception 'This message has no wording yet'
      using errcode = 'check_violation';
  end if;

  -- Counted before the insert: afterwards everyone just queued is "recent".
  select count(*) filter (where c.recent and not p_include_recent
                            and public.normalise_msisdn(c.phone) is not null),
         count(*) filter (where public.normalise_msisdn(c.phone) is null)
    into v_skipped, v_no_number
  from public.send_now_candidates(v_org, p_event) c;

  with c as (
    select * from public.send_now_candidates(v_org, p_event) c
    where (p_include_recent or not c.recent)
      -- No usable number: reported in the counts, not logged on every press.
      and public.normalise_msisdn(c.phone) is not null
  ),
  ins as (
    insert into public.notification_messages (
      org_id, branch_id, member_id, visitor_id, created_by, channel, event,
      to_address, subject, body, status, last_error,
      scheduled_for, next_attempt_at, dedupe_key
    )
    select
      v_org, c.branch_id, c.member_id, c.visitor_id, v_actor,
      'sms'::public.notification_channel, p_event,
      public.normalise_msisdn(c.phone),
      public.render_notification_template(tpl.subject, c.vars),
      public.render_notification_template(tpl.body, c.vars),
      'queued'::public.notification_status,
      null,
      now(), now(),
      -- A double click inside the same minute is one message. (With "include
      -- recent" ticked, two presses either side of a minute boundary both queue.)
      'now:' || p_event::text || ':' || coalesce(c.member_id, c.visitor_id)::text || ':' || v_stamp
    from c
    on conflict (org_id, dedupe_key) do nothing
    returning 1
  )
  select count(*) into v_queued from ins;

  return jsonb_build_object('queued', v_queued, 'no_number', v_no_number,
                            'skipped_recent', v_skipped);
end;
$$;

