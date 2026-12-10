-- Today against a normal day, and this month's money against last month's, for
-- the dashboard. SECURITY INVOKER: RLS applies; p_branch_ids narrows
-- attendance, which RLS leaves org-wide.
create or replace function public.dashboard_today(p_branch_ids uuid[] default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with org as (
    select o.id, o.timezone, public.org_today(o.id) as today,
           (now() at time zone o.timezone)::time as time_now
    from public.orgs o
    where o.id = public.jwt_org_id()
  ),
  visits as (
    select a.attended_on as day,
           (a.checked_in_at at time zone org.timezone)::time as at_time
    from public.attendance a, org
    where a.org_id = org.id
      and (p_branch_ids is null or a.branch_id = any(p_branch_ids))
      and a.attended_on >= org.today - 56
  ),
  -- The same weekday over the last eight weeks. A day with no check-in at all
  -- (closed, holiday) is not a normal day and is left out.
  usual_days as (
    select count(distinct v.day) as n
    from visits v, org
    where v.day < org.today and extract(dow from v.day) = extract(dow from org.today)
  ),
  past as (
    select v.at_time
    from visits v, org
    where v.day < org.today and extract(dow from v.day) = extract(dow from org.today)
  ),
  hours as (
    select h.hour,
      (select count(*) from visits v, org
        where v.day = org.today and extract(hour from v.at_time) = h.hour) as today,
      (select round(count(*)::numeric / nullif((select n from usual_days), 0), 1)
         from past p where extract(hour from p.at_time) = h.hour) as usual
    from (select distinct extract(hour from at_time)::int as hour from visits) h
  ),
  money as (
    select (pay.paid_at at time zone org.timezone)::date as day, pay.amount_paisa
    from public.payments pay, org
    where pay.org_id = org.id
      and (p_branch_ids is null or pay.branch_id = any(p_branch_ids))
      and pay.paid_at > now() - interval '70 days'
  ),
  bounds as (
    select date_trunc('month', org.today)::date as this_start,
           (date_trunc('month', org.today) - interval '1 month')::date as last_start
    from org
  ),
  -- Running totals by day of month, so a part month lines up with a full one.
  month_days as (
    select d as day,
      case when b.this_start + (d - 1) <= org.today then
        (select coalesce(sum(m.amount_paisa), 0) from money m
          where m.day between b.this_start and b.this_start + (d - 1))
      end as this_paisa,
      case when b.last_start + (d - 1) < b.this_start then
        (select coalesce(sum(m.amount_paisa), 0) from money m
          where m.day between b.last_start and b.last_start + (d - 1))
      end as last_paisa
    from org, bounds b, generate_series(1, 31) as d
  )
  select jsonb_build_object(
    'today', org.today,
    'check_ins', (select count(*) from visits v where v.day = org.today),
    -- Null until this weekday has some history.
    'usual_by_now', (select round(count(*)::numeric / nullif((select n from usual_days), 0))
                       from past p where p.at_time <= org.time_now
                      having (select n from usual_days) > 0),
    'usual_day', (select round(count(*)::numeric / nullif((select n from usual_days), 0))
                    from past having (select n from usual_days) > 0),
    'hours', coalesce((select jsonb_agg(to_jsonb(hours) order by hours.hour) from hours), '[]'::jsonb),
    'month', coalesce((select jsonb_agg(to_jsonb(month_days) order by month_days.day)
                         from month_days
                        where this_paisa is not null or last_paisa is not null), '[]'::jsonb)
  )
  from org;
$$;

revoke execute on function public.dashboard_today(uuid[]) from public, anon;
grant execute on function public.dashboard_today(uuid[]) to authenticated, service_role;
