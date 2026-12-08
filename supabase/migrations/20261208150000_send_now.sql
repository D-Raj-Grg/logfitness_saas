-- "Send now" next to each automatic message in Settings -> Notifications.
--
-- The owner sometimes follows up by hand instead of waiting for the nightly run.
-- These send the same wording (the gym's template, rendered per person in
-- Postgres) to everyone the message currently applies to:
--
--   renewal_reminder   active plan ending between today and the rule's days
--                      ahead (default 7), not already renewed
--   dues_reminder      owing at least the rule's minimum (any age)
--   birthday_greeting  birthday today
--   visitor_follow_up  open visitor (new / contacted) seen in the last 30 days;
--                      an app booking that never arrived is left out
--
-- Members who are archived, have left or opted out are never included. SMS
-- only. "Recent" = the same message queued, sending or sent to the same person
-- in the last 3 days; the owner chooses whether they get it again.
--
-- send_now_candidates is internal (it takes p_org_id); the two RPCs read the
-- org from the JWT and are owner-only, like the settings page.

create or replace function public.send_now_candidates(
  p_org_id uuid,
  p_event public.notification_event
)
returns table (
  member_id uuid,
  visitor_id uuid,
  branch_id uuid,
  full_name text,
  phone text,
  vars jsonb,
  recent boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := public.org_today(p_org_id);
  v_org_name text;
  v_currency text;
  v_offset integer;
  v_min bigint;
begin
  select o.name, coalesce(o.currency, 'NPR') into v_org_name, v_currency
  from public.orgs o where o.id = p_org_id;

  select r.offset_days, r.min_amount_paisa into v_offset, v_min
  from public.notification_rules r
  where r.org_id = p_org_id and r.event = p_event
  order by (r.channel = 'sms'::public.notification_channel) desc
  limit 1;

  if p_event = 'renewal_reminder'::public.notification_event then
    return query
    with ending as (
      select distinct on (m.id)
        m.id as mid, ms.branch_id as bid, m.full_name as fname, m.phone as ph,
        ms.plan_name, ms.end_date, b.name as branch_name
      from public.memberships ms
      join public.members m on m.id = ms.member_id and m.org_id = ms.org_id
      left join public.branches b on b.id = ms.branch_id
      where ms.org_id = p_org_id
        and ms.status = 'active'::public.membership_status
        and ms.end_date between v_today and v_today + greatest(coalesce(v_offset, 7), 0)
        and m.archived_at is null
        and not m.notifications_opt_out
        and m.status <> 'left'::public.member_status
        and not exists (
          select 1 from public.memberships ms2
          where ms2.member_id = m.id
            and ms2.status in ('active'::public.membership_status, 'upcoming'::public.membership_status)
            and ms2.end_date > ms.end_date
        )
      order by m.id, ms.end_date
    )
    select e.mid, null::uuid, e.bid, e.fname, e.ph,
      jsonb_build_object(
        'member_name', e.fname, 'name', e.fname,
        'gym_name', v_org_name,
        'branch_name', coalesce(e.branch_name, v_org_name),
        'plan_name', e.plan_name,
        'end_date', to_char(e.end_date, 'DD Mon YYYY'),
        'days_left', (e.end_date - v_today)::text),
      public.send_now_recent(p_org_id, p_event, e.mid, null)
    from ending e;

  elsif p_event = 'dues_reminder'::public.notification_event then
    return query
    with debt as (
      select i.member_id as mid,
        sum(i.due_paisa)::bigint as due_paisa,
        (array_agg(i.branch_id order by i.issued_on desc))[1] as bid
      from public.invoices i
      where i.org_id = p_org_id and i.due_paisa > 0
      group by i.member_id
    )
    select d.mid, null::uuid, d.bid, m.full_name, m.phone,
      jsonb_build_object(
        'member_name', m.full_name, 'name', m.full_name,
        'gym_name', v_org_name,
        'branch_name', coalesce(b.name, v_org_name),
        'due_amount', public.format_paisa(d.due_paisa, v_currency)),
      public.send_now_recent(p_org_id, p_event, d.mid, null)
    from debt d
    join public.members m on m.id = d.mid and m.org_id = p_org_id
    left join public.branches b on b.id = d.bid
    where d.due_paisa >= greatest(coalesce(v_min, 0), 1)
      and m.archived_at is null
      and not m.notifications_opt_out
      and m.status <> 'left'::public.member_status;

  elsif p_event = 'birthday_greeting'::public.notification_event then
    return query
    select m.id, null::uuid, m.home_branch_id, m.full_name, m.phone,
      jsonb_build_object(
        'member_name', m.full_name, 'name', m.full_name,
        'gym_name', v_org_name,
        'branch_name', coalesce(b.name, v_org_name)),
      public.send_now_recent(p_org_id, p_event, m.id, null)
    from public.members m
    left join public.branches b on b.id = m.home_branch_id
    where m.org_id = p_org_id
      and m.date_of_birth is not null
      and extract(month from m.date_of_birth) = extract(month from v_today)
      and extract(day from m.date_of_birth) = extract(day from v_today)
      and m.archived_at is null
      and not m.notifications_opt_out
      and m.status <> 'left'::public.member_status;

  elsif p_event = 'visitor_follow_up'::public.notification_event then
    return query
    select null::uuid, v.id, v.branch_id, v.full_name, v.phone,
      jsonb_build_object(
        'visitor_name', v.full_name, 'name', v.full_name,
        'gym_name', v_org_name,
        'branch_name', coalesce(b.name, v_org_name),
        'plan_name', coalesce(p.name, ''),
        'visited_on', to_char(v.visited_on, 'DD Mon YYYY')),
      public.send_now_recent(p_org_id, p_event, null, v.id)
    from public.visitors v
    left join public.branches b on b.id = v.branch_id and b.org_id = p_org_id
    left join public.membership_plans p on p.id = v.interested_plan_id and p.org_id = p_org_id
    where v.org_id = p_org_id
      and v.status in ('new'::public.visitor_status, 'contacted'::public.visitor_status)
      and v.visited_on between v_today - 30 and v_today
      and not (v.source = 'app' and v.arrived_at is null);

  else
    raise exception 'That message cannot be sent by hand from here'
      using errcode = 'check_violation';
  end if;
end;
$$;

-- Same message to the same person in the last 3 days (not failed / cancelled).
create or replace function public.send_now_recent(
  p_org_id uuid,
  p_event public.notification_event,
  p_member_id uuid,
  p_visitor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.notification_messages nm
    where nm.org_id = p_org_id
      and nm.event = p_event
      and (nm.member_id = p_member_id or nm.visitor_id = p_visitor_id)
      and nm.status in ('queued'::public.notification_status,
                        'sending'::public.notification_status,
                        'sent'::public.notification_status)
      and nm.created_at > now() - interval '3 days'
  );
$$;

revoke all on function public.send_now_candidates(uuid, public.notification_event) from public, anon, authenticated;
revoke all on function public.send_now_recent(uuid, public.notification_event, uuid, uuid) from public, anon, authenticated;

-- What "Send now" would do: counts and one real rendered sample.
create or replace function public.send_now_preview(p_event public.notification_event)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.jwt_org_id();
  tpl record;
  v_total integer;
  v_recent integer;
  v_no_number integer;
  v_sample record;
begin
  if public.jwt_staff_id() is null or not public.jwt_is_owner() then
    raise exception 'Only an owner can send this by hand'
      using errcode = 'insufficient_privilege';
  end if;

  select * into tpl from public.resolve_notification_template(
    v_org, p_event, 'sms'::public.notification_channel, public.org_notification_locale(v_org));

  select count(*),
         count(*) filter (where c.recent),
         count(*) filter (where public.normalise_msisdn(c.phone) is null)
    into v_total, v_recent, v_no_number
  from public.send_now_candidates(v_org, p_event) c;

  select c.full_name, c.vars into v_sample
  from public.send_now_candidates(v_org, p_event) c
  where public.normalise_msisdn(c.phone) is not null
  order by c.recent, c.full_name
  limit 1;

  return jsonb_build_object(
    'total', v_total,
    'recent', v_recent,
    'no_number', v_no_number,
    'can_send', public.org_can_send(v_org, 'sms'::public.notification_channel),
    'sample_name', v_sample.full_name,
    'sample_body', case when v_sample.vars is not null
                        then public.render_notification_template(tpl.body, v_sample.vars) end
  );
end;
$$;

-- Queue it. Returns {queued, no_number, skipped_recent}.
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

  with c as (
    select * from public.send_now_candidates(v_org, p_event) c
    where p_include_recent or not c.recent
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
      coalesce(public.normalise_msisdn(c.phone),
               case when length(btrim(coalesce(c.phone, ''))) >= 3 then btrim(c.phone) else 'unknown' end),
      public.render_notification_template(tpl.subject, c.vars),
      public.render_notification_template(tpl.body, c.vars),
      case when public.normalise_msisdn(c.phone) is null
           then 'skipped'::public.notification_status
           else 'queued'::public.notification_status end,
      case when public.normalise_msisdn(c.phone) is null
           then 'No usable sms address' end,
      now(), now(),
      -- One press per minute per person: a double click is one message.
      'now:' || p_event::text || ':' || coalesce(c.member_id, c.visitor_id)::text || ':' || v_stamp
    from c
    on conflict (org_id, dedupe_key) do nothing
    returning status
  )
  select count(*) filter (where status = 'queued'),
         count(*) filter (where status = 'skipped')
    into v_queued, v_no_number
  from ins;

  select count(*) into v_skipped
  from public.send_now_candidates(v_org, p_event) c
  where c.recent and not p_include_recent;

  return jsonb_build_object('queued', v_queued, 'no_number', v_no_number,
                            'skipped_recent', v_skipped);
end;
$$;

revoke all on function public.send_now_preview(public.notification_event) from public, anon;
grant execute on function public.send_now_preview(public.notification_event) to authenticated;
revoke all on function public.send_notification_now(public.notification_event, boolean) from public, anon;
grant execute on function public.send_notification_now(public.notification_event, boolean) to authenticated;
