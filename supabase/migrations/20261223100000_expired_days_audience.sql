-- Who did not renew, and an offer to exactly those people (2026-12-23).
--
-- The expired members report and the announcement composer both need "days
-- since this member's last plan ended". One function answers it for both, so
-- the number on the report is the number the composer finds.

-- 1. The last plan ----------------------------------------------------------

-- The same rule as `reports_overview`: the furthest-reaching membership that
-- was not cancelled, so a renewal already sold counts. A live pack with no end
-- date means nothing is running out, so it wins and the end date is null.
-- `days_since_end` is null without an end date, and zero or less when the
-- latest plan has not ended (a renewal that starts later, a used-up pack still
-- inside its dates): neither ever falls in a day range, which starts at 1.
--
-- Security invoker: the report reads it through the caller's RLS. The
-- announcement audience calls it from a definer function that has already
-- limited the members to one org.
create function public.member_last_plan(p_member_id uuid)
returns table (
  plan_name text,
  end_date date,
  days_since_end integer,
  price_paisa bigint
)
language sql
stable
set search_path = ''
as $$
  select
    ms.plan_name,
    ms.end_date,
    public.org_today(ms.org_id) - ms.end_date,
    greatest(ms.price_paisa - coalesce(ms.discount_paisa, 0), 0)
  from public.memberships ms
  where ms.member_id = p_member_id
    and ms.status <> 'cancelled'::public.membership_status
  order by
    (ms.end_date is null and ms.status = 'active'::public.membership_status) desc,
    ms.end_date desc nulls last,
    ms.created_at desc,
    ms.id
  limit 1;
$$;

comment on function public.member_last_plan(uuid) is
  'The member''s furthest-reaching non-cancelled membership and how many days ago it ended. Shared by lapsed_members and announcement_audience so their counts agree.';

revoke execute on function public.member_last_plan(uuid) from public, anon;
grant execute on function public.member_last_plan(uuid) to authenticated, service_role;

-- A renewal sold ahead leaves the member `expired` until it starts. They have
-- renewed all the same: not on the report, and not offered a come-back price.
create function public.member_has_renewed(p_member_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships ms
    where ms.member_id = p_member_id
      and ms.status = 'upcoming'::public.membership_status
  );
$$;

comment on function public.member_has_renewed(uuid) is
  'True when the member holds a membership that has been sold but has not started. Shared by lapsed_members and announcement_audience.';

revoke execute on function public.member_has_renewed(uuid) from public, anon;
grant execute on function public.member_has_renewed(uuid) to authenticated, service_role;

-- 2. The announcement remembers its range, and the request that made it --------

alter table public.announcements
  add column expired_min_days integer,
  add column expired_max_days integer,
  add column request_id uuid,
  add constraint announcements_expired_days_check check (
    (expired_min_days is null or expired_min_days >= 1)
    and (expired_max_days is null or expired_max_days >= coalesce(expired_min_days, 1))
  ),
  add constraint announcements_expired_days_shape check (
    (expired_min_days is null and expired_max_days is null)
    or audience <> 'visitors'::public.announcement_audience
  );

comment on column public.announcements.expired_min_days is
  'Only expired members whose last plan ended at least this many days ago. Null = no lower limit.';
comment on column public.announcements.expired_max_days is
  'Only expired members whose last plan ended at most this many days ago. Null = no upper limit.';

comment on column public.announcements.request_id is
  'Set by the composer once per message, so a double tap or a retry sends once.';

create unique index announcements_request_id_key
  on public.announcements (org_id, request_id)
  where request_id is not null;

-- The live definition with the two columns appended. Replacing in place keeps
-- the grants and the comment.
create or replace view public.announcement_overview
with (security_invoker = true) as
select
  a.id,
  a.org_id,
  a.branch_id,
  b.name as branch_name,
  a.title,
  a.body,
  a.channel,
  a.audience,
  a.member_statuses,
  a.visitor_days,
  a.status,
  case
    when a.status = 'cancelled'::public.announcement_status then 'cancelled'
    when a.scheduled_for > now() then 'scheduled'
    when coalesce(m.queued, 0) > 0 then 'sending'
    else 'sent'
  end as state,
  a.scheduled_for,
  a.created_at,
  a.created_by,
  s.full_name as created_by_name,
  coalesce(m.total, 0)::integer as total,
  coalesce(m.queued, 0)::integer as queued,
  coalesce(m.sent, 0)::integer as sent,
  coalesce(m.failed, 0)::integer as failed,
  coalesce(m.skipped, 0)::integer as skipped,
  coalesce(m.cancelled, 0)::integer as cancelled,
  m.last_sent_at,
  a.expired_min_days,
  a.expired_max_days
from public.announcements a
left join public.branches b on b.id = a.branch_id and b.org_id = a.org_id
left join public.staff s on s.id = a.created_by and s.org_id = a.org_id
left join lateral (
  select
    count(*) as total,
    count(*) filter (
      where n.status in ('queued'::public.notification_status,
                         'sending'::public.notification_status)
    ) as queued,
    count(*) filter (where n.status = 'sent'::public.notification_status) as sent,
    count(*) filter (where n.status = 'failed'::public.notification_status) as failed,
    count(*) filter (where n.status = 'skipped'::public.notification_status) as skipped,
    count(*) filter (where n.status = 'cancelled'::public.notification_status) as cancelled,
    max(n.sent_at) as last_sent_at
  from public.notification_messages n
  where n.announcement_id = a.id and n.org_id = a.org_id
) m on true;

-- Who may announce --------------------------------------------------------------

-- The access level alone let a custom role without "Send announcements" call
-- the RPCs directly. Every announcement RPC (count, send, test, cancel) asks
-- this function, so the key is checked once, here.
create or replace function public.jwt_can_announce()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.jwt_org_id() is not null
     and public.jwt_is_staff()
     and public.jwt_staff_role() in (
           'owner'::public.staff_role,
           'manager'::public.staff_role,
           'front_desk'::public.staff_role
         )
     -- The desk's reach never widens with its role. An empty `branch_ids`
     -- claim is "every branch" to `announcement_branch_scope`; for an owner
     -- that is correct and intended, for a desk it would be the chain.
     and (
       public.jwt_staff_role() <> 'front_desk'::public.staff_role
       or coalesce(cardinality(public.jwt_branch_ids()), 0) > 0
     )
     and public.has_permission('announcements.send') is true;
$$;

comment on function public.jwt_can_announce() is
  'Who may broadcast: a role with announcements.send at front desk level or above, and a front desk only with at least one branch of its own.';

-- 3. The audience -------------------------------------------------------------

-- One refusal for the count and the send, so the composer cannot show a number
-- for a range the send would turn down.
create function public.assert_expired_days_range(
  p_audience public.announcement_audience,
  p_member_statuses public.member_status[],
  p_min_days integer,
  p_max_days integer
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_min_days is null and p_max_days is null then
    return;
  end if;

  if p_min_days < 1 or p_max_days < 1 then
    raise exception 'Days since the plan ended must be 1 or more'
      using errcode = 'check_violation';
  end if;

  if p_max_days < p_min_days then
    raise exception 'The "to" days cannot be less than the "from" days'
      using errcode = 'check_violation';
  end if;

  if p_audience = 'visitors'::public.announcement_audience then
    raise exception 'Days since the plan ended only applies to members'
      using errcode = 'check_violation';
  end if;

  if p_member_statuses is not null
     and not (cardinality(p_member_statuses) > 0
              and p_member_statuses <@ array['expired'::public.member_status]) then
    raise exception 'Days since the plan ended only applies to expired members'
      using errcode = 'check_violation';
  end if;
end;
$$;

revoke execute on function public.assert_expired_days_range(
  public.announcement_audience, public.member_status[], integer, integer
) from public, anon, authenticated;

-- New trailing parameters make a new signature. The old functions go first:
-- left beside the new ones, a call without the new names would be ambiguous.
drop function public.send_announcement(
  text, text, public.announcement_audience, public.notification_channel, uuid,
  public.member_status[], integer, timestamptz
);
drop function public.announcement_audience_count(
  public.announcement_audience, uuid, public.member_status[], integer,
  public.notification_channel
);
drop function public.announcement_audience(
  uuid, uuid[], public.announcement_audience, public.member_status[], integer,
  public.notification_channel
);

create function public.announcement_audience(
  p_org_id uuid,
  p_branch_ids uuid[],
  p_audience public.announcement_audience,
  p_member_statuses public.member_status[],
  p_visitor_days integer,
  p_channel public.notification_channel default 'sms'::public.notification_channel,
  p_expired_min_days integer default null,
  p_expired_max_days integer default null
)
returns table (
  kind text,
  recipient_id uuid,
  branch_id uuid,
  full_name text,
  to_address text,
  usable boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with picked_members as (
    select
      'member'::text as kind,
      m.id as recipient_id,
      m.home_branch_id as branch_id,
      m.full_name,
      m.phone,
      m.email,
      case when p_channel = 'email' then lower(nullif(btrim(m.email), ''))
           else public.normalise_msisdn(m.phone) end as usable_address
    from public.members m
    where p_audience in ('members', 'both')
      and m.org_id = p_org_id
      and m.archived_at is null
      and not m.notifications_opt_out
      and (p_branch_ids is null or m.home_branch_id = any (p_branch_ids))
      and (
        case
          when p_member_statuses is null then m.status <> 'left'::public.member_status
          else m.status = any (p_member_statuses)
        end
      )
      -- A day range means expired members, and only those whose last plan ended
      -- that long ago.
      and (
        (p_expired_min_days is null and p_expired_max_days is null)
        or (
          m.status = 'expired'::public.member_status
          and exists (
            select 1
            from public.member_last_plan(m.id) lp
            where lp.days_since_end >= coalesce(p_expired_min_days, 1)
              and (p_expired_max_days is null or lp.days_since_end <= p_expired_max_days)
          )
        )
      )
      -- "Expired" on its own, or any day range, means people who have not
      -- renewed. Every other choice of statuses is left as it was.
      and (
        not (
          p_expired_min_days is not null
          or p_expired_max_days is not null
          or coalesce(
               cardinality(p_member_statuses) > 0
               and p_member_statuses <@ array['expired'::public.member_status],
               false
             )
        )
        or not public.member_has_renewed(m.id)
      )
  ),
  picked_visitors as (
    select
      'visitor'::text as kind,
      v.id as recipient_id,
      v.branch_id,
      v.full_name,
      v.phone,
      public.normalise_msisdn(v.phone) as usable_address
    from public.visitors v
    where p_audience in ('visitors', 'both')
      and p_channel <> 'email'
      and v.org_id = p_org_id
      and v.status in ('new'::public.visitor_status, 'contacted'::public.visitor_status)
      and not (v.source = 'app' and v.arrived_at is null)
      and (p_branch_ids is null or v.branch_id = any (p_branch_ids))
      and (
        p_visitor_days is null
        or v.visited_on >= public.org_today(p_org_id) - p_visitor_days
      )
  ),
  deduped_visitors as (
    select pv.*
    from picked_visitors pv
    where pv.usable_address is null
       or not exists (
            select 1 from picked_members pm
            where pm.usable_address = pv.usable_address
          )
  )
  select kind, recipient_id, branch_id, full_name,
         coalesce(
           usable_address,
           case
             when p_channel = 'email' then nullif(btrim(coalesce(email, '')), '')
             when length(btrim(coalesce(phone, ''))) >= 3 then btrim(phone)
           end,
           'unknown'
         ),
         usable_address is not null
  from picked_members
  union all
  select kind, recipient_id, branch_id, full_name,
         coalesce(
           usable_address,
           case when length(btrim(coalesce(phone, ''))) >= 3 then btrim(phone) end,
           'unknown'
         ),
         usable_address is not null
  from deduped_visitors;
$$;

create function public.announcement_audience_count(
  p_audience public.announcement_audience,
  p_branch_id uuid default null,
  p_member_statuses public.member_status[] default null,
  p_visitor_days integer default null,
  p_channel public.notification_channel default 'sms'::public.notification_channel,
  p_expired_min_days integer default null,
  p_expired_max_days integer default null
)
returns table (
  total integer,
  reachable integer,
  unusable integer,
  members integer,
  visitors integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.jwt_org_id();
  v_branches uuid[];
begin
  if not public.jwt_can_announce() then
    raise exception 'Only an owner, manager or front desk can send an announcement'
      using errcode = 'insufficient_privilege';
  end if;

  perform public.assert_expired_days_range(
    p_audience, p_member_statuses, p_expired_min_days, p_expired_max_days
  );

  v_branches := public.announcement_branch_scope(p_branch_id);

  return query
  select
    count(*)::integer,
    count(*) filter (where a.usable)::integer,
    count(*) filter (where not a.usable)::integer,
    count(*) filter (where a.kind = 'member')::integer,
    count(*) filter (where a.kind = 'visitor')::integer
  from public.announcement_audience(
    v_org, v_branches, p_audience, p_member_statuses, p_visitor_days, p_channel,
    p_expired_min_days, p_expired_max_days
  ) a;
end;
$$;

create function public.send_announcement(
  p_title text,
  p_body text,
  p_audience public.announcement_audience,
  p_channel public.notification_channel default 'sms'::public.notification_channel,
  p_branch_id uuid default null,
  p_member_statuses public.member_status[] default null,
  p_visitor_days integer default null,
  p_scheduled_for timestamptz default null,
  p_expired_min_days integer default null,
  p_expired_max_days integer default null,
  p_request_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.jwt_org_id();
  v_actor uuid := public.jwt_staff_id();
  v_branches uuid[];
  v_due timestamptz;
  v_id uuid;
  v_org_name text;
  v_written integer;
begin
  -- `v_actor` is still required separately: the announcement records who sent
  -- it, and a staff row that cannot be identified cannot be the sender.
  if v_actor is null or not public.jwt_can_announce() then
    raise exception 'Only an owner, manager or front desk can send an announcement'
      using errcode = 'insufficient_privilege';
  end if;

  -- A repeat of a request that already went out: the same answer, and nothing
  -- sent. Before the checks below, which a repeat can fail for no good reason
  -- (its hour has passed since).
  if p_request_id is not null then
    select a.id into v_id
    from public.announcements a
    where a.org_id = v_org and a.request_id = p_request_id;

    if v_id is not null then
      return v_id;
    end if;
  end if;

  if p_body is null or length(btrim(p_body)) = 0 then
    raise exception 'The message cannot be blank'
      using errcode = 'check_violation';
  end if;

  if p_title is null or length(btrim(p_title)) = 0 then
    raise exception 'Give the announcement a title'
      using errcode = 'check_violation';
  end if;

  perform public.assert_expired_days_range(
    p_audience, p_member_statuses, p_expired_min_days, p_expired_max_days
  );

  -- A minute of slack: the composer's clock and the database's are not the
  -- same clock, and "send now" arriving as one second in the past should not
  -- be refused.
  if p_scheduled_for is not null and p_scheduled_for < now() - interval '1 minute' then
    raise exception 'That time has already passed'
      using errcode = 'check_violation';
  end if;

  v_branches := public.announcement_branch_scope(p_branch_id);
  v_due := greatest(coalesce(p_scheduled_for, now()), now());

  select o.name into v_org_name from public.orgs o where o.id = v_org;

  insert into public.announcements (
    org_id, branch_id, title, body, channel, audience, member_statuses,
    visitor_days, status, scheduled_for, created_by,
    expired_min_days, expired_max_days, request_id
  )
  values (
    v_org, p_branch_id, btrim(p_title), btrim(p_body), p_channel, p_audience,
    -- A range with no status still means expired members, and the log should
    -- say so rather than read as "every member".
    case when p_audience = 'visitors' then null
         when p_expired_min_days is not null or p_expired_max_days is not null
           then array['expired'::public.member_status]
         else p_member_statuses end,
    case when p_audience = 'members' then null else p_visitor_days end,
    case when v_due > now() + interval '1 minute'
         then 'scheduled'::public.announcement_status
         else 'sending'::public.announcement_status end,
    v_due, v_actor,
    p_expired_min_days, p_expired_max_days, p_request_id
  )
  on conflict (org_id, request_id) where request_id is not null do nothing
  returning id into v_id;

  -- Two at once: the second waits on the index until the first commits, then
  -- lands here. If the first failed instead, the insert above went through.
  if v_id is null then
    select a.id into v_id
    from public.announcements a
    where a.org_id = v_org and a.request_id = p_request_id;
    return v_id;
  end if;

  -- The body is rendered per recipient, so `{{name}}` works and an unknown
  -- variable resolves to nothing rather than printing braces at a member.
  -- Rendered at enqueue time, like every other message here: editing the
  -- announcement afterwards cannot change what somebody was told.
  insert into public.notification_messages (
    org_id, branch_id, member_id, visitor_id, announcement_id, created_by,
    channel, event, to_address, subject, body, status, last_error,
    scheduled_for, next_attempt_at, dedupe_key
  )
  select
    v_org,
    a.branch_id,
    case when a.kind = 'member' then a.recipient_id end,
    case when a.kind = 'visitor' then a.recipient_id end,
    v_id,
    v_actor,
    p_channel,
    'announcement'::public.notification_event,
    a.to_address,
    null,
    public.render_notification_template(
      btrim(p_body),
      jsonb_build_object(
        'name', a.full_name,
        'member_name', a.full_name,
        'visitor_name', a.full_name,
        'gym_name', coalesce(v_org_name, ''),
        'branch_name', coalesce(b.name, v_org_name, ''),
        'title', btrim(p_title)
      )
    ),
    case when a.usable then 'queued'::public.notification_status
         else 'skipped'::public.notification_status end,
    case when not a.usable
         then 'No usable ' || p_channel::text || ' address' end,
    v_due,
    v_due,
    'announcement:' || v_id::text || ':' || a.kind || ':' || a.recipient_id::text
  from public.announcement_audience(
    v_org, v_branches, p_audience, p_member_statuses, p_visitor_days, p_channel,
    p_expired_min_days, p_expired_max_days
  ) a
  left join public.branches b on b.id = a.branch_id and b.org_id = v_org
  on conflict (org_id, dedupe_key) do nothing;

  get diagnostics v_written = row_count;

  -- An empty audience is a mistake being made, not a send: the desk picked
  -- expired members at a branch that has none, and would otherwise see a
  -- "sent" row addressed to nobody.
  if v_written = 0 then
    raise exception 'Nobody matches that audience'
      using errcode = 'no_data_found';
  end if;

  return v_id;
end;
$$;

-- The grants the dropped functions carried. The audience reads a whole org with
-- the scope passed in as an argument, so no client role may call it.
revoke execute on function public.announcement_audience(
  uuid, uuid[], public.announcement_audience, public.member_status[], integer,
  public.notification_channel, integer, integer
) from public, anon, authenticated;
grant execute on function public.announcement_audience(
  uuid, uuid[], public.announcement_audience, public.member_status[], integer,
  public.notification_channel, integer, integer
) to service_role;

revoke execute on function public.announcement_audience_count(
  public.announcement_audience, uuid, public.member_status[], integer,
  public.notification_channel, integer, integer
) from public, anon;
grant execute on function public.announcement_audience_count(
  public.announcement_audience, uuid, public.member_status[], integer,
  public.notification_channel, integer, integer
) to authenticated, service_role;

revoke execute on function public.send_announcement(
  text, text, public.announcement_audience, public.notification_channel, uuid,
  public.member_status[], integer, timestamptz, integer, integer, uuid
) from public, anon;
grant execute on function public.send_announcement(
  text, text, public.announcement_audience, public.notification_channel, uuid,
  public.member_status[], integer, timestamptz, integer, integer, uuid
) to authenticated, service_role;

-- 4. The report ---------------------------------------------------------------

-- Expired members who have not renewed, and members who left, with what they
-- last had. Security invoker, like
-- `absent_members`: RLS holds it to the caller's org and `p_branch_ids`
-- narrows inside that. The most recent end comes first, because those are the
-- easiest to win back; people with no end date come last.
create function public.lapsed_members(p_branch_ids uuid[] default null)
returns table (
  member_id uuid,
  member_code text,
  full_name text,
  phone text,
  status public.member_status,
  home_branch_id uuid,
  home_branch_name text,
  last_plan_name text,
  last_end_date date,
  days_since_end integer,
  last_price_paisa bigint,
  due_paisa bigint,
  last_seen_on date,
  left_on date,
  left_reason text,
  opted_out boolean
)
language sql
stable
set search_path = ''
as $$
  select
    m.id,
    m.member_code,
    m.full_name,
    m.phone,
    m.status,
    m.home_branch_id,
    mo.home_branch_name,
    lp.plan_name,
    lp.end_date,
    lp.days_since_end,
    lp.price_paisa,
    mo.due_paisa::bigint,
    last_visit.attended_on,
    m.left_on,
    m.left_reason,
    m.notifications_opt_out
  from public.members m
  join public.member_overview mo on mo.id = m.id
  left join lateral public.member_last_plan(m.id) lp on true
  left join lateral (
    select max(a.attended_on) as attended_on
    from public.attendance a
    where a.member_id = m.id
  ) last_visit on true
  where m.status in ('expired'::public.member_status, 'left'::public.member_status)
    and m.archived_at is null
    and (p_branch_ids is null or m.home_branch_id = any (p_branch_ids))
    and (m.status = 'left'::public.member_status or not public.member_has_renewed(m.id))
  order by lp.end_date desc nulls last, m.full_name, m.id;
$$;

comment on function public.lapsed_members(uuid[]) is
  'Members whose plan ended and was not renewed, and members who left, most recent end first.';

revoke execute on function public.lapsed_members(uuid[]) from public, anon;
grant execute on function public.lapsed_members(uuid[]) to authenticated, service_role;
