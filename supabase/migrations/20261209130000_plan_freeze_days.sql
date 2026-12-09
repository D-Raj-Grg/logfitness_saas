-- Freeze is a perk of longer plans, and a membership freezes once.
--
-- membership_plans.freeze_days: free freeze days a membership on this plan may
-- take (0..30). 0 means the plan cannot be frozen. Existing time plans are
-- backfilled by length: under 90 days 0, 90-179 7, 180-364 15, 365+ 30;
-- session packs 0. The owner edits it per plan.
--
-- freeze_membership now also refuses:
--   * a plan with freeze_days = 0;
--   * a second freeze of the same membership (any membership_freezes row);
--   * a length over min(7, freeze_days). With no resume date it books exactly
--     min(7, freeze_days).
-- The allowance is read from the plan at freeze time, so editing a plan
-- changes it for memberships that have not frozen yet.

alter table public.membership_plans
  add column freeze_days integer not null default 0
    constraint membership_plans_freeze_days_range check (freeze_days between 0 and 30);

update public.membership_plans
   set freeze_days = case
         when plan_type <> 'time' or duration_days is null then 0
         when duration_days >= 365 then 30
         when duration_days >= 180 then 15
         when duration_days >= 90 then 7
         else 0
       end;

comment on column public.membership_plans.freeze_days is
  'Free freeze days a membership on this plan may take, once (0..30). 0 = cannot be frozen. A single freeze is still at most 7 days.';

create or replace function public.freeze_membership(
  p_membership_id uuid,
  p_notes text default null,
  p_frozen_until date default null
)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  membership public.memberships%rowtype;
  today date;
  v_until date := p_frozen_until;
  v_settings jsonb;
  v_allowance integer;
  v_max integer;
begin
  select * into membership from public.memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found' using errcode = 'no_data_found';
  end if;

  select o.settings into v_settings from public.orgs o where o.id = membership.org_id;
  if coalesce(v_settings -> 'freeze_enabled', 'true'::jsonb) = 'false'::jsonb then
    raise exception 'Freezing memberships is turned off for this gym'
      using errcode = 'check_violation';
  end if;

  if membership.status <> 'active' then
    raise exception 'Only an active membership can be frozen' using errcode = 'check_violation';
  end if;

  select coalesce(p.freeze_days, 0) into v_allowance
    from public.membership_plans p where p.id = membership.plan_id;
  v_allowance := coalesce(v_allowance, 0);
  if v_allowance = 0 then
    raise exception 'This plan does not include freezing' using errcode = 'check_violation';
  end if;

  if exists (select 1 from public.membership_freezes f where f.membership_id = membership.id) then
    raise exception 'This membership has already been frozen once' using errcode = 'check_violation';
  end if;

  v_max := least(7, v_allowance);
  today := public.org_today(membership.org_id);

  if v_until is null then
    v_until := today + v_max;
  end if;

  if v_until <= today then
    raise exception 'The resume date must be after today' using errcode = 'check_violation';
  end if;
  if v_until > today + v_max then
    raise exception 'A freeze on this plan can last at most % days', v_max
      using errcode = 'check_violation';
  end if;

  update public.memberships
     set status = 'frozen',
         frozen_on = today,
         frozen_until = v_until,
         notes = coalesce(p_notes, notes)
   where id = membership.id
  returning * into membership;

  return jsonb_build_object(
    'membership_id', membership.id,
    'frozen_on', membership.frozen_on,
    'frozen_until', membership.frozen_until,
    'days', membership.frozen_until - membership.frozen_on
  );
end;
$function$;
