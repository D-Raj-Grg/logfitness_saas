-- Freeze perk, edge cases (follows 20261209130000_plan_freeze_days).
--
-- 1. memberships.freeze_days: the allowance is copied from the plan when the
--    membership is sold (like plan_name / price) and cannot change after, so
--    editing a plan never takes a freeze away from someone who already paid.
-- 2. "Already frozen" now also counts frozen_days > 0 (freezes from before
--    2026-12-02 left no history row), and ignores a 0-day freeze (frozen and
--    unfrozen the same day by mistake).
-- 3. membership_freeze_allowance(id): days this membership may still freeze
--    for (0 = none). One definition for the RPC, member_overview and the
--    Flutter app.
-- 4. A renewal queued behind a frozen membership moves with it: unfreeze and
--    the nightly sweep push the member's upcoming memberships that start after
--    the frozen one's end date out by the same paused days. Before, the two
--    overlapped and the frozen days were lost.

-- 1. snapshot column -----------------------------------------------------------
alter table public.memberships
  add column freeze_days integer not null default 0
    constraint memberships_freeze_days_range check (freeze_days between 0 and 30);

update public.memberships ms
   set freeze_days = p.freeze_days
  from public.membership_plans p
 where p.id = ms.plan_id
   and p.freeze_days > 0;

comment on column public.memberships.freeze_days is
  'Free freeze days copied from the plan at sale (0..30). Fixed after sale.';

create or replace function public.memberships_copy_freeze_days()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  -- Always from the plan, never from the caller.
  new.freeze_days := coalesce(
    (select p.freeze_days from public.membership_plans p where p.id = new.plan_id),
    0
  );
  return new;
end;
$function$;

revoke execute on function public.memberships_copy_freeze_days() from public, anon, authenticated;

create trigger memberships_copy_freeze_days
  before insert on public.memberships
  for each row execute function public.memberships_copy_freeze_days();

create or replace function public.guard_membership_immutability()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if new.org_id is distinct from old.org_id
     or new.member_id is distinct from old.member_id
     or new.plan_id is distinct from old.plan_id
     or new.branch_id is distinct from old.branch_id
     or new.price_paisa is distinct from old.price_paisa
     or new.plan_type is distinct from old.plan_type
     or new.sessions_total is distinct from old.sessions_total
     or new.freeze_days is distinct from old.freeze_days
     or new.created_at is distinct from old.created_at then
    raise exception 'Membership history is append-only: sell a new membership instead of rewriting %', old.id
      using errcode = 'insufficient_privilege';
  end if;

  if (new.discount_paisa is distinct from old.discount_paisa
      or new.discount_reason is distinct from old.discount_reason
      or new.discount_note is distinct from old.discount_note)
     and coalesce(current_setting('app.adjust_membership_discount', true), '') <> 'on' then
    raise exception 'The discount on a membership is agreed when it is sold; use adjust_membership_discount to change it'
      using errcode = 'insufficient_privilege';
  end if;

  if new.start_date is distinct from old.start_date
     and coalesce(current_setting('app.shift_membership_dates', true), '') <> 'on' then
    raise exception 'The start date of a membership is set when it is sold; use adjust_membership_dates to move it'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$function$;

-- 3. one definition of "may still freeze" -------------------------------------
create or replace function public.membership_already_frozen(p_membership_id uuid)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select coalesce(ms.frozen_days, 0) > 0
      or exists (
           select 1 from public.membership_freezes f
            where f.membership_id = ms.id
              and (f.resumed_on is null or coalesce(f.days, 0) > 0)
         )
    from public.memberships ms
   where ms.id = p_membership_id;
$function$;

create or replace function public.membership_freeze_allowance(p_membership_id uuid)
returns integer
language sql
stable
set search_path to ''
as $function$
  select case
           when coalesce(o.settings -> 'freeze_enabled', 'true'::jsonb) = 'false'::jsonb then 0
           when public.membership_already_frozen(ms.id) then 0
           else least(7, ms.freeze_days)
         end
    from public.memberships ms
    join public.orgs o on o.id = ms.org_id
   where ms.id = p_membership_id;
$function$;

revoke execute on function public.membership_already_frozen(uuid) from public, anon;
revoke execute on function public.membership_freeze_allowance(uuid) from public, anon;
grant execute on function public.membership_already_frozen(uuid) to authenticated;
grant execute on function public.membership_freeze_allowance(uuid) to authenticated;

-- 2. freeze_membership reads the snapshot -------------------------------------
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

  if membership.freeze_days = 0 then
    raise exception 'This plan does not include freezing' using errcode = 'check_violation';
  end if;

  if public.membership_already_frozen(membership.id) then
    raise exception 'This membership has already been frozen once' using errcode = 'check_violation';
  end if;

  v_max := least(7, membership.freeze_days);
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

-- 4. queued renewals move with the freeze --------------------------------------
create or replace function public.unfreeze_membership(p_membership_id uuid)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  membership public.memberships%rowtype;
  today date;
  paused_days integer;
  old_end date;
begin
  select * into membership from public.memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found' using errcode = 'no_data_found';
  end if;

  if membership.status <> 'frozen' then
    raise exception 'This membership is not frozen' using errcode = 'check_violation';
  end if;

  today := public.org_today(membership.org_id);
  paused_days := greatest(today - membership.frozen_on, 0);
  old_end := membership.end_date;

  update public.memberships
     set status = 'active',
         frozen_on = null,
         frozen_until = null,
         frozen_days = frozen_days + paused_days,
         end_date = case
           when end_date is null then null
           else end_date + paused_days
         end
   where id = membership.id
  returning * into membership;

  if paused_days > 0 and old_end is not null then
    perform set_config('app.shift_membership_dates', 'on', true);
    update public.memberships u
       set start_date = u.start_date + paused_days,
           end_date = case when u.end_date is null then null else u.end_date + paused_days end
     where u.member_id = membership.member_id
       and u.id <> membership.id
       and u.status = 'upcoming'
       and u.start_date > old_end;
    perform set_config('app.shift_membership_dates', 'off', true);
  end if;

  return jsonb_build_object(
    'membership_id', membership.id,
    'paused_days', paused_days,
    'end_date', membership.end_date
  );
end;
$function$;

create or replace function public.sweep_membership_expiry()
returns table(unfrozen integer, started integer, expired integer, members_touched integer)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  unfrozen_count integer;
  started_count integer;
  expired_count integer;
  touched integer;
begin
  -- Queued renewals first, while the frozen rows still carry their old end
  -- date and their freeze span.
  perform set_config('app.shift_membership_dates', 'on', true);
  update public.memberships u
     set start_date = u.start_date + (ms.frozen_until - ms.frozen_on),
         end_date = case
           when u.end_date is null then null
           else u.end_date + (ms.frozen_until - ms.frozen_on)
         end
    from public.memberships ms
   where ms.status = 'frozen'
     and ms.frozen_until is not null
     and ms.frozen_until <= public.org_today(ms.org_id)
     and ms.end_date is not null
     and ms.frozen_until > ms.frozen_on
     and u.member_id = ms.member_id
     and u.id <> ms.id
     and u.status = 'upcoming'
     and u.start_date > ms.end_date;
  perform set_config('app.shift_membership_dates', 'off', true);

  perform set_config('app.auto_unfreeze', 'on', true);

  with resumed as (
    update public.memberships ms
       set status = 'active',
           frozen_days = ms.frozen_days + (ms.frozen_until - ms.frozen_on),
           end_date = case
             when ms.end_date is null then null
             else ms.end_date + (ms.frozen_until - ms.frozen_on)
           end,
           frozen_on = null,
           frozen_until = null
     where ms.status = 'frozen'
       and ms.frozen_until is not null
       and ms.frozen_until <= public.org_today(ms.org_id)
    returning ms.member_id
  )
  select count(*) into unfrozen_count from resumed;

  perform set_config('app.auto_unfreeze', 'off', true);

  with promoted as (
    update public.memberships ms
       set status = 'active'
     where ms.status = 'upcoming'
       and ms.start_date <= public.org_today(ms.org_id)
       and (ms.end_date is null or ms.end_date >= public.org_today(ms.org_id))
    returning ms.member_id
  )
  select count(*) into started_count from promoted;

  with lapsed as (
    update public.memberships ms
       set status = 'expired'
     where ms.status in ('active', 'upcoming')
       and (
         (ms.end_date is not null and ms.end_date < public.org_today(ms.org_id))
         or (ms.plan_type = 'session_pack' and coalesce(ms.sessions_remaining, 0) = 0)
       )
    returning ms.member_id
  )
  select count(*) into expired_count from lapsed;

  with recomputed as (
    update public.members m
       set status = public.member_computed_status(m.id, m.left_on)
     where m.status is distinct from public.member_computed_status(m.id, m.left_on)
    returning m.id
  )
  select count(*) into touched from recomputed;

  return query select unfrozen_count, started_count, expired_count, touched;
end;
$function$;

-- member_overview: freeze_available for the list's row menu (appended column).
create or replace view public.member_overview
with (security_invoker = true)
as
 SELECT m.id,
    m.org_id,
    m.home_branch_id,
    b.name AS home_branch_name,
    m.member_code,
    m.full_name,
    m.phone,
    m.email,
    m.photo_path,
    m.status,
    m.joined_on,
    m.left_on,
    cur.id AS current_membership_id,
    cur.plan_id AS current_plan_id,
    cur.plan_name AS current_plan_name,
    cur.plan_type AS current_plan_type,
    cur.status AS membership_status,
    cur.start_date AS membership_start_date,
    cur.end_date AS membership_end_date,
    cur.sessions_remaining,
        CASE
            WHEN cur.end_date IS NULL THEN NULL::integer
            ELSE cur.end_date - public.org_today(m.org_id)
        END AS days_to_expiry,
    COALESCE(dues.due_paisa, 0::numeric) AS due_paisa,
    dues.oldest_due_on,
    (EXISTS ( SELECT 1
           FROM public.memberships ms
          WHERE ms.member_id = m.id)) AS has_membership_history,
    m.archived_at,
    ( SELECT a.attended_on
           FROM public.attendance a
          WHERE a.member_id = m.id
          ORDER BY a.checked_in_at DESC
         LIMIT 1) AS last_visit_on,
    ( SELECT cs.card_no
           FROM public.member_cards mc
             JOIN public.card_stock cs ON cs.org_id = mc.org_id AND cs.card_uid = mc.card_uid
          WHERE mc.member_id = m.id AND mc.revoked_at IS NULL
         LIMIT 1) AS card_no,
    CASE
        WHEN cur.status = 'active'::public.membership_status
          THEN COALESCE(public.membership_freeze_allowance(cur.id), 0)
        ELSE 0
    END AS freeze_available
   FROM public.members m
     JOIN public.branches b ON b.id = m.home_branch_id
     LEFT JOIN LATERAL ( SELECT ms.id,
            ms.org_id,
            ms.branch_id,
            ms.member_id,
            ms.plan_id,
            ms.plan_name,
            ms.plan_type,
            ms.start_date,
            ms.end_date,
            ms.sessions_total,
            ms.sessions_remaining,
            ms.price_paisa,
            ms.discount_paisa,
            ms.status,
            ms.frozen_on,
            ms.frozen_days,
            ms.cancelled_at,
            ms.cancel_reason,
            ms.previous_membership_id,
            ms.sold_by,
            ms.notes,
            ms.created_at,
            ms.updated_at,
            ms.signup_fee_paisa,
            ms.signup_fee_waived_paisa,
            ms.discount_reason,
            ms.discount_note
           FROM public.memberships ms
          WHERE ms.member_id = m.id AND (ms.status = ANY (ARRAY['active'::public.membership_status, 'upcoming'::public.membership_status, 'frozen'::public.membership_status]))
          ORDER BY (COALESCE(ms.end_date, '9999-12-31'::date)) DESC, ms.start_date DESC
         LIMIT 1) cur ON true
     LEFT JOIN LATERAL ( SELECT sum(i.due_paisa) AS due_paisa,
            min(i.issued_on) AS oldest_due_on
           FROM public.invoices i
          WHERE i.member_id = m.id AND (i.status = ANY (ARRAY['unpaid'::public.invoice_status, 'partial'::public.invoice_status])) AND i.due_paisa > 0) dues ON true;
