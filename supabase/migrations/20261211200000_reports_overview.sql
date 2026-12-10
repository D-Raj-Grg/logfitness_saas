-- The Reports front page in one call: who to contact today, and the shape of
-- money, members, busy hours and enquiries. SECURITY INVOKER: RLS still
-- applies; p_branch_ids narrows what RLS leaves org-wide (members, attendance,
-- visitors).
create or replace function public.reports_overview(p_branch_ids uuid[] default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with org as (
    select o.id, o.timezone, public.org_today(o.id) as today
    from public.orgs o
    where o.id = public.jwt_org_id()
  ),
  people as (
    select m.id, m.full_name, m.phone, m.status, m.joined_on
    from public.members m, org
    where m.org_id = org.id
      and m.archived_at is null
      and (p_branch_ids is null or m.home_branch_id = any(p_branch_ids))
  ),
  -- Each member's furthest-reaching membership: a renewal already sold takes
  -- them off the expiring and lapsed lists.
  latest as (
    select distinct on (ms.member_id)
      ms.member_id, ms.end_date, ms.plan_name,
      greatest(ms.price_paisa - coalesce(ms.discount_paisa, 0), 0) as value_paisa
    from public.memberships ms, org
    where ms.org_id = org.id
      and ms.status <> 'cancelled'::public.membership_status
      and ms.end_date is not null
    order by ms.member_id, ms.end_date desc, ms.created_at desc
  ),
  -- A live pack with no end date means nothing is running out.
  open_ended as (
    select ms.member_id
    from public.memberships ms, org
    where ms.org_id = org.id
      and ms.end_date is null
      and ms.status = 'active'::public.membership_status
  ),
  member_phones as (
    select right(regexp_replace(m.phone, '\D', '', 'g'), 10) as phone_key, max(m.joined_on) as joined_on
    from public.members m, org
    where m.org_id = org.id and length(regexp_replace(coalesce(m.phone, ''), '\D', '', 'g')) >= 9
    group by 1
  ),
  -- Walk-ins matched to members by phone: visitors.status only says
  -- "converted" when the desk used the convert button.
  visits_in as (
    select v.id, v.full_name, v.phone, v.visited_on,
      case
        when v.status::text = 'converted' or mp.joined_on >= v.visited_on then 'converted'
        when mp.phone_key is not null then 'already_member'
        else v.status::text
      end as outcome
    from public.visitors v
    cross join org
    left join member_phones mp
      on mp.phone_key = right(regexp_replace(coalesce(v.phone, ''), '\D', '', 'g'), 10)
    where v.org_id = org.id
      and (p_branch_ids is null or v.branch_id = any(p_branch_ids))
      and v.visited_on > org.today - 90
  ),
  expiring as (
    select p.id, p.full_name, p.phone, l.end_date, l.plan_name, l.value_paisa
    from latest l join people p on p.id = l.member_id, org
    where p.status = 'active'::public.member_status
      and l.end_date between org.today and org.today + 14
      and p.id not in (select member_id from open_ended)
  ),
  lapsed as (
    select p.id, p.full_name, p.phone, l.end_date, l.plan_name, l.value_paisa
    from latest l join people p on p.id = l.member_id, org
    where p.status = 'expired'::public.member_status
      and l.end_date between org.today - 30 and org.today - 1
      and p.id not in (select member_id from open_ended)
  ),
  quiet as (
    select a.member_id as id, a.full_name, a.phone, a.last_seen_on, a.days_absent,
           exists (select 1 from public.member_cards mc
                    where mc.member_id = a.member_id and mc.revoked_at is null) as has_card
    from public.absent_members(p_branch_ids, 14) a
  ),
  enquiries as (
    select v.id, v.full_name, v.phone, v.visited_on
    from visits_in v, org
    where v.outcome = 'new' and v.visited_on > org.today - 30
  ),
  -- Joined in the last 12 weeks, at least two weeks ago, averaging under one
  -- visit a week.
  joiners as (
    select p.id, p.full_name, p.phone, p.joined_on, p.status,
           (org.today - p.joined_on) as days_in,
           (select count(*) from public.attendance a
             where a.member_id = p.id and a.attended_on >= p.joined_on) as visits
    from people p, org
    where p.joined_on > org.today - 84 and p.joined_on <= org.today
  ),
  slow_joiners as (
    select * from joiners j
    where j.status = 'active'::public.member_status
      and j.days_in >= 14
      and j.visits < j.days_in / 7.0
  ),
  money as (
    select (pay.paid_at at time zone org.timezone)::date as day, pay.amount_paisa
    from public.payments pay, org
    where pay.org_id = org.id
      and (p_branch_ids is null or pay.branch_id = any(p_branch_ids))
      and pay.paid_at > now() - interval '100 days'
  ),
  weeks as (
    select (date_trunc('week', org.today)::date - 7 * g) as week
    from org, generate_series(0, 11) as g
  ),
  heat as (
    select extract(dow from a.checked_in_at at time zone org.timezone)::int as dow,
           extract(hour from a.checked_in_at at time zone org.timezone)::int as hour,
           count(*) as visits
    from public.attendance a, org
    where a.org_id = org.id
      and (p_branch_ids is null or a.branch_id = any(p_branch_ids))
      and a.attended_on > org.today - 60
    group by 1, 2
  ),
  walkins as (
    select v.outcome, count(*) as n
    from visits_in v
    where v.outcome <> 'already_member'
    group by 1
  )
  select jsonb_build_object(
    'today', org.today,
    'expiring', jsonb_build_object(
      'count', (select count(*) from expiring),
      'value_paisa', (select coalesce(sum(value_paisa), 0) from expiring),
      'rows', coalesce((select jsonb_agg(x order by x.end_date, x.full_name) from
        (select * from expiring order by end_date, full_name limit 100) x), '[]'::jsonb)),
    'lapsed', jsonb_build_object(
      'count', (select count(*) from lapsed),
      'value_paisa', (select coalesce(sum(value_paisa), 0) from lapsed),
      'rows', coalesce((select jsonb_agg(x order by x.end_date desc, x.full_name) from
        (select * from lapsed order by end_date desc, full_name limit 100) x), '[]'::jsonb)),
    'quiet', jsonb_build_object(
      'count', (select count(*) from quiet),
      'rows', coalesce((select jsonb_agg(x order by x.days_absent, x.full_name) from
        (select * from quiet order by days_absent, full_name limit 100) x), '[]'::jsonb)),
    'enquiries', jsonb_build_object(
      'count', (select count(*) from enquiries),
      'rows', coalesce((select jsonb_agg(x order by x.visited_on desc) from
        (select * from enquiries order by visited_on desc limit 100) x), '[]'::jsonb)),
    'joiners', jsonb_build_object(
      'total', (select count(*) from joiners),
      'count', (select count(*) from slow_joiners),
      'rows', coalesce((select jsonb_agg(x order by x.joined_on desc) from
        (select id, full_name, phone, joined_on, visits, days_in,
                exists (select 1 from public.member_cards mc
                         where mc.member_id = slow_joiners.id and mc.revoked_at is null) as has_card
           from slow_joiners
          order by joined_on desc limit 100) x), '[]'::jsonb)),
    'dues', (
      select jsonb_build_object('count', count(*),
                                'value_paisa', coalesce(sum(mo.due_paisa), 0))
      from public.member_overview mo
      where mo.org_id = org.id and mo.due_paisa > 0
        and (p_branch_ids is null or mo.home_branch_id = any(p_branch_ids))),
    'active_members', (select count(*) from people where status = 'active'::public.member_status),
    'month', jsonb_build_object(
      'collected_paisa', (select coalesce(sum(amount_paisa), 0) from money
        where day >= date_trunc('month', org.today)::date),
      -- The same number of days into last month, so a half month is compared
      -- with a half month.
      'previous_paisa', (select coalesce(sum(amount_paisa), 0) from money
        where day >= (date_trunc('month', org.today) - interval '1 month')::date
          and day <= (org.today - interval '1 month')::date)),
    'weekly_collections', (
      select jsonb_agg(jsonb_build_object('week', w.week, 'paisa',
               (select coalesce(sum(amount_paisa), 0) from money
                 where day >= w.week and day < w.week + 7)) order by w.week)
      from weeks w),
    'movement', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.month) from (
        select mm.period as month,
               sum(mm.new_members) as new_members,
               sum(mm.renewals) as renewals,
               sum(mm.churned) as lost
        from public.membership_movement(
               p_branch_ids, (date_trunc('month', org.today) - interval '5 months')::date,
               org.today, 'month') mm
        group by 1) t), '[]'::jsonb),
    'heatmap', coalesce((select jsonb_agg(to_jsonb(heat)) from heat), '[]'::jsonb),
    'walkins', coalesce((select jsonb_object_agg(outcome, n) from walkins), '{}'::jsonb)
  )
  from org;
$$;

revoke execute on function public.reports_overview(uuid[]) from public, anon;
grant execute on function public.reports_overview(uuid[]) to authenticated, service_role;

-- Plan mix counted the price before discount, which reads too high.
do $patch$
declare
  v_def text := pg_get_functiondef('public.plan_mix(uuid[])'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, E'      m.price_paisa\n    from public.memberships m',
    E'      greatest(m.price_paisa - coalesce(m.discount_paisa, 0), 0) as price_paisa\n    from public.memberships m');
  if v_new = v_def then
    raise exception 'plan_mix did not match the patch';
  end if;
  execute v_new;
end;
$patch$;
