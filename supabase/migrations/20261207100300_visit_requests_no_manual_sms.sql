-- No manual SMS to an app booking before it is marked Arrived.
--
-- 20261207100000 keeps an un-arrived app booking (source = 'app', arrived_at is
-- null) out of every AUTOMATIC text: the welcome trigger, the daily follow-ups
-- and visitor announcements. The desk's by-hand send was left open, and Gym Tross
-- (the staff Flutter app) reaches it through send_visitor_notification and
-- visitor_notification_preview, which cannot hide a button the way the console
-- does. Owner decision (2026-12-07): no text of any kind until they walk in.
--
-- Both go through visitor_message_target, so the rule lives there: it raises
-- check_violation for an un-arrived app booking, after the converted check (a
-- visitor who has joined is still sent to their profile) and after the branch
-- check (authorisation first, then state).
--
-- Arrival is not affected: mark_visitor_arrived sends the welcome through
-- send_visitor_welcome, which renders and enqueues directly and never calls
-- visitor_message_target. Once arrived_at is set the row is an ordinary visitor
-- and every by-hand send works again.
--
-- The body below is the live definition (as left by 20260912100100) plus the one
-- guard. security definer, search_path '' and the grants are restated: callable
-- by postgres and service_role only; the two public wrappers reach it as definer.

create or replace function public.visitor_message_target(
  p_visitor_id uuid,
  p_channel public.notification_channel default 'sms'
)
returns table (
  org_id uuid,
  branch_id uuid,
  full_name text,
  to_address text,
  raw_address text,
  reachable boolean,
  locale text,
  vars jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.jwt_org_id();
  v_role public.staff_role := public.jwt_staff_role();
  r record;
begin
  if v_org is null or public.jwt_staff_id() is null or not public.jwt_is_staff() then
    raise exception 'Only staff can message a visitor'
      using errcode = 'insufficient_privilege';
  end if;

  -- The same line the member send draws. A trainer logs a walk-in -- every
  -- role may -- but texting one is the desk's job.
  if v_role not in ('owner'::public.staff_role,
                    'manager'::public.staff_role,
                    'front_desk'::public.staff_role) then
    raise exception 'Your role cannot send messages to visitors'
      using errcode = 'insufficient_privilege';
  end if;

  select v.*, o.name as org_name, b.name as branch_name, p.name as plan_name
    into r
    from public.visitors v
    join public.orgs o on o.id = v.org_id
    left join public.branches b on b.id = v.branch_id and b.org_id = v.org_id
    left join public.membership_plans p
           on p.id = v.interested_plan_id and p.org_id = v.org_id
   where v.id = p_visitor_id
     and v.org_id = v_org;

  if not found then
    raise exception 'That visitor is not in your gym'
      using errcode = 'no_data_found';
  end if;

  -- Once they have joined they are a member, with a member's history, a
  -- member's opt-out and a member's messages. Sending from here would write a
  -- row their profile never shows.
  if r.status = 'converted'::public.visitor_status then
    raise exception 'That visitor is a member now -- message them from their profile'
      using errcode = 'check_violation';
  end if;

  if not public.has_branch_access(r.branch_id) then
    raise exception 'That visitor walked into a branch outside your access'
      using errcode = 'insufficient_privilege';
  end if;

  -- Booked in the app and not here yet: no text of any kind until the desk
  -- marks them Arrived (owner decision, 2026-12-07).
  if r.source = 'app' and r.arrived_at is null then
    raise exception 'That visitor booked in the app and has not arrived yet -- mark them Arrived first'
      using errcode = 'check_violation';
  end if;

  org_id      := r.org_id;
  branch_id   := r.branch_id;
  full_name   := r.full_name;
  to_address  := case p_channel
                   when 'email' then null
                   else public.normalise_msisdn(r.phone)
                 end;
  raw_address := btrim(coalesce(r.phone, ''));
  reachable   := to_address is not null;
  locale      := public.org_notification_locale(r.org_id);

  -- The keys the trigger and the sweep build, so a welcome sent by hand reads
  -- exactly like the automatic one.
  vars := jsonb_build_object(
    'visitor_name', r.full_name,
    'name',         r.full_name,
    'gym_name',     r.org_name,
    'branch_name',  coalesce(r.branch_name, r.org_name),
    'plan_name',    coalesce(r.plan_name, ''),
    'visited_on',   to_char(r.visited_on, 'DD Mon YYYY')
  );

  return next;
end;
$$;

revoke execute on function public.visitor_message_target(uuid, public.notification_channel)
  from public, anon, authenticated;

comment on function public.visitor_message_target(uuid, public.notification_channel) is
  'Internal: the guard and the template variables behind a manual visitor send. Not callable by any client role. Refuses an app booking that has not arrived.';
