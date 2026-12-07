-- Visit requests from the members' app (2026-12-07, guest marketing home).
--
-- A non-member opens the LOG Fitness app, browses as a guest and books a visit.
-- The visit-request Edge Function (service role, like public-balance) calls:
--   public_visit_days(slug)      the bookable days for the org's single active branch
--   public_visit_request(...)    stores the booking as a visitors row, source = 'app'
-- The desk sees it in the visitor log and taps Arrived when the person walks in:
--   mark_visitor_arrived(id)     arrived_at = now(), visited_on = today, new -> contacted,
--                                then the welcome SMS fires exactly as for a walk-in.
--
-- Owner decision: an app booking gets NO SMS of any kind until it is marked
-- Arrived -- not the on-insert welcome, not the daily follow-up, not a visitors
-- announcement (nor its audience count). A no-show never hears from us.
--
-- Bookable days: org today .. today + 14, minus orgs.settings.weekly_off (ISO
-- weekdays) and org_holidays; today drops out once the branch's closes_at
-- (fallback 21:15) has passed in the org's timezone. Caps: 30 app bookings per
-- org per rolling hour; one open (status new) app booking per phone per 24 h --
-- a repeat answers ok, writes no new row and moves that booking to the newly
-- asked day. The answer never depends on whether the phone is a member's or an
-- earlier visitor's.
--
-- Superseded in part (this file is as applied; read these with it):
--   * 20261207100100 sets Hetauda's opens_at/closes_at back to null -- the
--     door QR (member_door_check_in) reads them. Booking uses the 21:15 fallback.
--   * 20261207100200: a repeat no longer moves the open booking (no update at
--     all), one org-level lock covers dedupe + cap + insert, and
--     mark_visitor_arrived refuses anything but an un-arrived app booking.

-- 1. Columns ------------------------------------------------------------------
alter table public.visitors
  add column source text not null default 'desk'
    constraint visitors_source_check check (source in ('desk', 'app')),
  add column arrived_at timestamptz;

comment on column public.visitors.source is
  'desk = logged by staff; app = booked by the person in the members'' app (no SMS until arrived_at is set)';
comment on column public.visitors.arrived_at is
  'When the desk marked an app booking Arrived (mark_visitor_arrived). Null for a no-show.';

create index visitors_org_source_status_idx
  on public.visitors (org_id, source, status);

-- 2. LOG's schedule (controller ruling R1) ---------------------------------------
-- LOG closes on Saturdays and runs 05:00-21:15 at Hetauda. Only filled in when
-- absent, so an owner's later choice is never overwritten; no-ops elsewhere.
update public.orgs
   set settings = coalesce(settings, '{}'::jsonb) || '{"weekly_off":[6]}'::jsonb
 where id = '597b0fd6-263a-43c9-8c80-2c64e1b18591'
   and not (coalesce(settings, '{}'::jsonb) ? 'weekly_off');

update public.branches
   set opens_at = coalesce(opens_at, time '05:00'),
       closes_at = coalesce(closes_at, time '21:15')
 where id = '99040a59-a6bb-4fcb-aa1c-274b9c2e3072'
   and (opens_at is null or closes_at is null);

-- 3. The welcome, shared by the insert trigger and the Arrived action ------------
-- Body of the old enqueue_visitor_welcome after its "visited today" check,
-- unchanged: rule on + provider active, render, queue (or skip with a reason
-- when the number is unusable), dedupe on visitor_welcome:<id>. Never raises.
create or replace function public.send_visitor_welcome(v public.visitors)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  tpl record;
  v_vars jsonb;
  v_address text;
  v_body text;
begin
  begin
    select
      o.id as org_id, o.name as org_name,
      b.name as branch_name,
      p.name as plan_name,
      rule.channel
      into r
      from public.notification_rules rule
      join public.orgs o on o.id = rule.org_id
      left join public.branches b on b.id = v.branch_id and b.org_id = o.id
      left join public.membership_plans p
             on p.id = v.interested_plan_id and p.org_id = o.id
     where rule.org_id = v.org_id
       and rule.event = 'visitor_welcome'::public.notification_event
       and rule.enabled
     limit 1;

    if not found then
      return;
    end if;

    if not exists (
      select 1 from public.notification_providers np
      where np.org_id = r.org_id and np.channel = r.channel and np.is_active
    ) then
      return;
    end if;

    v_vars := jsonb_build_object(
      'visitor_name', v.full_name,
      'name',         v.full_name,
      'gym_name',     r.org_name,
      'branch_name',  coalesce(r.branch_name, r.org_name),
      'plan_name',    coalesce(r.plan_name, ''),
      'visited_on',   to_char(v.visited_on, 'DD Mon YYYY')
    );

    select * into tpl
      from public.resolve_notification_template(
        r.org_id, 'visitor_welcome'::public.notification_event, r.channel,
        public.org_notification_locale(r.org_id));

    v_body := public.render_notification_template(tpl.body, v_vars);
    if v_body is null or length(btrim(v_body)) = 0 then
      return;
    end if;

    v_address := case r.channel
                   when 'email' then null
                   else public.normalise_msisdn(v.phone)
                 end;

    insert into public.notification_messages (
      org_id, branch_id, visitor_id, channel, event, to_address, subject, body,
      status, last_error, dedupe_key
    )
    values (
      r.org_id, v.branch_id, v.id, r.channel, 'visitor_welcome',
      case
        when v_address is not null then v_address
        when length(btrim(coalesce(v.phone, ''))) >= 3 then btrim(v.phone)
        else 'unknown'
      end,
      public.render_notification_template(tpl.subject, v_vars),
      left(btrim(v_body), 1000),
      case when v_address is null then 'skipped'::public.notification_status
           else 'queued'::public.notification_status end,
      case when v_address is null
           then 'No usable ' || r.channel::text || ' address for this visitor' end,
      'visitor_welcome:' || v.id::text
    )
    on conflict (org_id, dedupe_key) do nothing;
  exception
    when others then
      raise warning 'visitor welcome not queued for %: %', v.id, sqlerrm;
  end;
end;
$$;

create or replace function public.enqueue_visitor_welcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- An app booking hears nothing until the desk marks it Arrived.
  if new.source = 'app' and new.arrived_at is null then
    return new;
  end if;

  begin
    if new.visited_on is distinct from public.org_today(new.org_id) then
      return new;
    end if;
  exception
    when others then
      raise warning 'visitor welcome not queued for %: %', new.id, sqlerrm;
      return new;
  end;

  perform public.send_visitor_welcome(new);
  return new;
end;
$$;

-- 4. Follow-ups skip un-arrived app bookings ------------------------------------
-- Reproduced unchanged except the one `and not (v.source = 'app' ...)` line.
create or replace function public.enqueue_visitor_follow_ups()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
begin
  with candidate as (
    select
      rule.channel, rule.send_at_local, rule.offset_days,
      o.id as org_id, o.name as org_name, o.timezone,
      public.org_today(o.id) as today,
      v.id as visitor_id, v.full_name, v.phone, v.branch_id,
      b.name as branch_name,
      p.name as plan_name
    from public.notification_rules rule
    join public.orgs o on o.id = rule.org_id
    join public.visitors v on v.org_id = o.id
    left join public.branches b on b.id = v.branch_id and b.org_id = o.id
    left join public.membership_plans p on p.id = v.interested_plan_id and p.org_id = o.id
    where rule.event = 'visitor_follow_up'
      and rule.enabled
      and v.visited_on = public.org_today(o.id) - rule.offset_days
      and v.status in ('new'::public.visitor_status, 'contacted'::public.visitor_status)
      and not (v.source = 'app' and v.arrived_at is null)
      and exists (
        select 1 from public.notification_providers np
        where np.org_id = o.id and np.channel = rule.channel and np.is_active
      )
  ),
  rendered as (
    select
      c.*,
      tpl.subject as tpl_subject,
      tpl.body    as tpl_body,
      jsonb_build_object(
        'visitor_name', c.full_name,
        'name',         c.full_name,
        'gym_name',     c.org_name,
        'branch_name',  coalesce(c.branch_name, c.org_name),
        'plan_name',    coalesce(c.plan_name, ''),
        'visited_on',   to_char(c.today - c.offset_days, 'DD Mon YYYY')
      ) as vars,
      case c.channel
        when 'email' then null
        else public.normalise_msisdn(c.phone)
      end as usable_address
    from candidate c
    cross join lateral public.resolve_notification_template(
      c.org_id, 'visitor_follow_up'::public.notification_event, c.channel,
      public.org_notification_locale(c.org_id)
    ) tpl
  )
  insert into public.notification_messages (
    org_id, branch_id, visitor_id, channel, event, to_address, subject, body,
    status, last_error, scheduled_for, next_attempt_at, dedupe_key
  )
  select
    r.org_id, r.branch_id, r.visitor_id, r.channel, 'visitor_follow_up',
    case
      when r.usable_address is not null then r.usable_address
      when length(btrim(coalesce(r.phone, ''))) >= 3 then btrim(r.phone)
      else 'unknown'
    end,
    public.render_notification_template(r.tpl_subject, r.vars),
    public.render_notification_template(r.tpl_body, r.vars),
    case when r.usable_address is null then 'skipped'::public.notification_status
         else 'queued'::public.notification_status end,
    case when r.usable_address is null
         then 'No usable ' || r.channel::text || ' address for this visitor' end,
    (r.today + r.send_at_local) at time zone coalesce(r.timezone, 'Asia/Kathmandu'),
    (r.today + r.send_at_local) at time zone coalesce(r.timezone, 'Asia/Kathmandu'),
    'visitor_follow_up:' || r.visitor_id::text
  from rendered r
  on conflict (org_id, dedupe_key) do nothing;

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- 5. Announcements skip un-arrived app bookings ---------------------------------
-- Reproduced unchanged except the one `and not (v.source = 'app' ...)` line.
-- announcement_audience_count and send_announcement both read through this.
create or replace function public.announcement_audience(
  p_org_id uuid,
  p_branch_ids uuid[],
  p_audience public.announcement_audience,
  p_member_statuses public.member_status[],
  p_visitor_days integer,
  p_channel public.notification_channel default 'sms'::public.notification_channel
)
returns table(kind text, recipient_id uuid, branch_id uuid, full_name text, to_address text, usable boolean)
language sql
stable security definer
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

-- 6. Booking context: org, its single active branch, the bookable days ----------
-- Internal. Null org_id = the slug is unknown, the org is not active, or it has
-- zero or several active branches (the app books one branch; "invalid" then).
create or replace function public.visit_booking_context(p_org_slug text)
returns table(org_id uuid, branch_id uuid, branch_name text, days date[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org public.orgs%rowtype;
  v_branch_id uuid;
  v_branch_name text;
  v_closes time;
  v_count integer;
  v_now timestamp;
  v_today date;
  v_first date;
  v_off integer[];
begin
  select o.* into v_org
  from public.orgs o
  where o.slug = btrim(coalesce(p_org_slug, ''))
    and o.status = 'active'::public.org_status;
  if not found then
    return;
  end if;

  select count(*) into v_count
  from public.branches b
  where b.org_id = v_org.id and b.status = 'active'::public.branch_status;
  if v_count <> 1 then
    return;
  end if;

  select b.id, b.name, coalesce(b.closes_at, time '21:15')
    into v_branch_id, v_branch_name, v_closes
  from public.branches b
  where b.org_id = v_org.id and b.status = 'active'::public.branch_status;

  v_now := now() at time zone coalesce(v_org.timezone, 'Asia/Kathmandu');
  v_today := v_now::date;
  v_first := v_today + case when v_now::time >= v_closes then 1 else 0 end;

  v_off := coalesce(
    array(
      select (e.v)::integer
      from jsonb_array_elements_text(
        case when jsonb_typeof(v_org.settings -> 'weekly_off') = 'array'
             then v_org.settings -> 'weekly_off' else '[]'::jsonb end
      ) as e (v)
      where e.v ~ '^[1-7]$'
    ),
    '{}'
  );

  return query
  select v_org.id, v_branch_id, v_branch_name,
         coalesce(array(
           select g.d::date
           from generate_series(v_first, v_today + 14, interval '1 day') as g (d)
           where not (extract(isodow from g.d)::integer = any (v_off))
             and not exists (
               select 1 from public.org_holidays h
               where h.org_id = v_org.id and h.on_date = g.d::date
             )
           order by g.d
         ), '{}');
end;
$$;

-- 7. public_visit_days ------------------------------------------------------------
create or replace function public.public_visit_days(p_org_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c record;
begin
  select * into c from public.visit_booking_context(p_org_slug);
  if c.org_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;

  return jsonb_build_object(
    'result', 'ok',
    'days', to_jsonb(c.days),
    'branch', c.branch_name
  );
end;
$$;

-- 8. public_visit_request ---------------------------------------------------------
create or replace function public.public_visit_request(
  p_org_slug text,
  p_full_name text,
  p_phone text,
  p_visit_on date,
  p_interest text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_phone text;
  v_interest text := nullif(left(btrim(coalesce(p_interest, '')), 80), '');
  v_free text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_note text;
  v_existing uuid;
  v_recent integer;
  v_invalid constant jsonb := jsonb_build_object('result', 'invalid');
begin
  select * into c from public.visit_booking_context(p_org_slug);
  if c.org_id is null then
    return v_invalid;
  end if;

  if length(v_name) < 1 or length(v_name) > 120 then
    return v_invalid;
  end if;

  -- exactly a Nepali mobile: ten digits starting 9 (+977 / 00977 tolerated)
  v_phone := public.normalise_msisdn(p_phone);
  if v_phone is null then
    return v_invalid;
  end if;

  if p_visit_on is null or not (p_visit_on = any (c.days)) then
    return v_invalid;
  end if;

  v_note := nullif(concat_ws(E'\n',
    case when v_interest is not null then 'Interested in: ' || v_interest end,
    v_free
  ), '');

  -- one booking at a time per phone, so a double tap cannot make two rows
  perform pg_advisory_xact_lock(hashtextextended('visit_request:' || c.org_id::text || ':' || v_phone, 0));

  select v.id into v_existing
  from public.visitors v
  where v.org_id = c.org_id
    and public.normalise_msisdn(v.phone) = v_phone
    and v.source = 'app'
    and v.status = 'new'::public.visitor_status
    and v.created_at > now() - interval '24 hours'
  order by v.created_at desc
  limit 1
  for update;

  if found then
    update public.visitors v
       set visited_on = p_visit_on,
           note = coalesce(v_note, v.note)
     where v.id = v_existing;
    return jsonb_build_object('result', 'ok', 'visit_on', p_visit_on::text);
  end if;

  select count(*) into v_recent
  from public.visitors v
  where v.org_id = c.org_id
    and v.source = 'app'
    and v.created_at > now() - interval '1 hour';
  if v_recent >= 30 then
    return jsonb_build_object('result', 'rate_limited');
  end if;

  insert into public.visitors (
    org_id, branch_id, kind, full_name, phone, visited_on, note, status, source
  )
  values (
    c.org_id, c.branch_id, 'enquiry'::public.visitor_kind, v_name, v_phone,
    p_visit_on, v_note, 'new'::public.visitor_status, 'app'
  );

  return jsonb_build_object('result', 'ok', 'visit_on', p_visit_on::text);
end;
$$;

-- 9. mark_visitor_arrived ----------------------------------------------------------
-- Owner, manager or front desk, at a branch they work (owners: any). A second
-- tap is a no-op. The welcome then goes out exactly as for a walk-in today.
create or replace function public.mark_visitor_arrived(p_visitor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.visitors%rowtype;
begin
  if not public.jwt_is_staff() then
    raise exception 'Only staff can mark a visitor arrived'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v
  from public.visitors x
  where x.id = p_visitor_id and public.is_org_member(x.org_id)
  for update;
  if not found then
    raise exception 'Visitor not found' using errcode = 'no_data_found';
  end if;

  if public.jwt_staff_role() not in (
    'owner'::public.staff_role, 'manager'::public.staff_role, 'front_desk'::public.staff_role
  ) then
    raise exception 'Only an owner, manager or front desk can mark a visitor arrived'
      using errcode = 'insufficient_privilege';
  end if;

  if not public.has_branch_access(v.branch_id) then
    raise exception 'You cannot change a visitor logged at another branch'
      using errcode = 'insufficient_privilege';
  end if;

  if v.arrived_at is not null then
    return;
  end if;

  update public.visitors x
     set arrived_at = now(),
         visited_on = public.org_today(x.org_id),
         status = case when x.status = 'new'::public.visitor_status
                       then 'contacted'::public.visitor_status else x.status end
   where x.id = p_visitor_id
  returning * into v;

  perform public.send_visitor_welcome(v);
end;
$$;

-- 10. Grants -------------------------------------------------------------------
-- Supabase grants EXECUTE on new public functions to anon and authenticated.
-- The public pair is for the Edge Function's service role only; the helpers are
-- internal; mark_visitor_arrived is a signed-in staff RPC.
revoke all on function public.send_visitor_welcome(public.visitors) from public, anon, authenticated;
revoke all on function public.visit_booking_context(text) from public, anon, authenticated;
revoke all on function public.public_visit_days(text) from public, anon, authenticated;
revoke all on function public.public_visit_request(text, text, text, date, text, text) from public, anon, authenticated;
revoke all on function public.mark_visitor_arrived(uuid) from public, anon;

grant execute on function public.public_visit_days(text) to service_role;
grant execute on function public.public_visit_request(text, text, text, date, text, text) to service_role;
grant execute on function public.mark_visitor_arrived(uuid) to authenticated;
