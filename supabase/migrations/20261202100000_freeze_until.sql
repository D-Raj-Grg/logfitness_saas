-- Freeze with an end date, auto-unfreeze, and a freeze history.
--
-- Until now a freeze was open-ended: the desk had to remember to press
-- Unfreeze, and a member it forgot stayed locked out at the door. A freeze now
-- carries the date the membership resumes (frozen_until). The nightly expiry
-- sweep unfreezes it on that date and credits exactly frozen_until - frozen_on
-- days, so a late or missed sweep never gives away an extra day. Staff can
-- still unfreeze early; that credits the days actually paused, as before.
--
-- frozen_until stays nullable: freezes made before this migration have none and
-- keep the old manual path.
--
-- Past freezes were not stored anywhere -- only the frozen_days sum survived.
-- membership_freezes keeps one row per freeze. A trigger on memberships writes
-- it, so freeze, unfreeze, the sweep and cancel all record history without each
-- RPC having to remember to.

-- 1. memberships.frozen_until ------------------------------------------------
alter table public.memberships
  add column frozen_until date;

alter table public.memberships
  add constraint memberships_frozen_until_after_frozen_on
    check (frozen_until is null or (frozen_on is not null and frozen_until > frozen_on));


-- 2. membership_freezes -------------------------------------------------------
create table public.membership_freezes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  member_id uuid not null,
  membership_id uuid not null,
  frozen_on date not null,
  -- The resume date chosen at freeze time; null for an open-ended freeze.
  planned_until date,
  -- Set when the freeze ends.
  resumed_on date,
  -- Days paused. For auto and staff endings this is exactly what was added to
  -- the end date; for a cancelled membership nothing is credited.
  days integer check (days is null or days >= 0),
  ended_by text check (ended_by in ('auto', 'staff', 'cancelled')),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),

  constraint membership_freezes_membership_fkey
    foreign key (membership_id, org_id) references public.memberships (id, org_id)
    on delete cascade,
  constraint membership_freezes_member_fkey
    foreign key (member_id) references public.members (id) on delete cascade,
  constraint membership_freezes_ended_shape
    check ((resumed_on is null) = (ended_by is null) and (resumed_on is null) = (days is null))
);

create index membership_freezes_member_idx
  on public.membership_freezes (member_id, frozen_on desc);

-- At most one open freeze per membership.
create unique index membership_freezes_one_open_idx
  on public.membership_freezes (membership_id) where resumed_on is null;

alter table public.membership_freezes enable row level security;

create policy "staff read freezes in their org"
  on public.membership_freezes for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff());

-- Written only by the trigger below.
revoke insert, update, delete on public.membership_freezes from anon, authenticated;


-- 3. History trigger ------------------------------------------------------------
create or replace function public.record_membership_freeze()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date;
begin
  if old.status is distinct from 'frozen' and new.status = 'frozen' then
    insert into public.membership_freezes (
      org_id, member_id, membership_id, frozen_on, planned_until, notes, created_by
    ) values (
      new.org_id, new.member_id, new.id, new.frozen_on, new.frozen_until,
      case when new.notes is distinct from old.notes then new.notes end,
      public.jwt_staff_id()
    );
  elsif old.status = 'frozen' and new.status is distinct from 'frozen' then
    today := public.org_today(new.org_id);
    update public.membership_freezes f
       set resumed_on = case
             when new.status = 'cancelled' then today
             when coalesce(current_setting('app.auto_unfreeze', true), '') = 'on'
               then coalesce(old.frozen_until, today)
             else today
           end,
           days = case
             when new.status = 'cancelled' then greatest(today - old.frozen_on, 0)
             else greatest(new.frozen_days - old.frozen_days, 0)
           end,
           ended_by = case
             when new.status = 'cancelled' then 'cancelled'
             when coalesce(current_setting('app.auto_unfreeze', true), '') = 'on' then 'auto'
             else 'staff'
           end
     where f.membership_id = new.id
       and f.resumed_on is null;
  elsif old.status = 'frozen' and new.status = 'frozen'
        and new.frozen_until is distinct from old.frozen_until then
    update public.membership_freezes f
       set planned_until = new.frozen_until
     where f.membership_id = new.id
       and f.resumed_on is null;
  end if;

  return null;
end;
$$;

revoke execute on function public.record_membership_freeze() from public, anon, authenticated;

create trigger memberships_record_freeze
  after update of status, frozen_until on public.memberships
  for each row execute function public.record_membership_freeze();

-- Freezes running when this ships get an open row, so the tab is not blank for
-- them. Older freezes are gone; only their frozen_days sum remains.
insert into public.membership_freezes (org_id, member_id, membership_id, frozen_on)
select ms.org_id, ms.member_id, ms.id, ms.frozen_on
  from public.memberships ms
 where ms.status = 'frozen'
   and ms.frozen_on is not null;


-- 4. freeze_membership with a resume date --------------------------------------
drop function if exists public.freeze_membership(uuid, text);

create or replace function public.freeze_membership(
  p_membership_id uuid,
  p_notes text default null,
  p_frozen_until date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  membership public.memberships%rowtype;
  today date;
begin
  select * into membership from public.memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found' using errcode = 'no_data_found';
  end if;

  if membership.status <> 'active' then
    raise exception 'Only an active membership can be frozen' using errcode = 'check_violation';
  end if;

  today := public.org_today(membership.org_id);

  if p_frozen_until is not null then
    if p_frozen_until <= today then
      raise exception 'The resume date must be after today' using errcode = 'check_violation';
    end if;
    if p_frozen_until > today + 365 then
      raise exception 'A freeze can last at most a year' using errcode = 'check_violation';
    end if;
  end if;

  update public.memberships
     set status = 'frozen',
         frozen_on = today,
         frozen_until = p_frozen_until,
         notes = coalesce(p_notes, notes)
   where id = membership.id
  returning * into membership;

  return jsonb_build_object(
    'membership_id', membership.id,
    'frozen_on', membership.frozen_on,
    'frozen_until', membership.frozen_until,
    'days', case when membership.frozen_until is null then null
                 else membership.frozen_until - membership.frozen_on end
  );
end;
$$;

revoke execute on function public.freeze_membership(uuid, text, date) from public, anon;
grant execute on function public.freeze_membership(uuid, text, date) to authenticated;


-- 5. unfreeze_membership clears the resume date ---------------------------------
create or replace function public.unfreeze_membership(p_membership_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  membership public.memberships%rowtype;
  today date;
  paused_days integer;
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

  return jsonb_build_object(
    'membership_id', membership.id,
    'paused_days', paused_days,
    'end_date', membership.end_date
  );
end;
$$;

revoke execute on function public.unfreeze_membership(uuid) from public, anon;
grant execute on function public.unfreeze_membership(uuid) to authenticated;


-- 6. The nightly sweep unfreezes on the resume date ------------------------------
-- Return shape gains a column, so the function is dropped and recreated. The
-- cron job calls it by name and ignores the result.
drop function if exists public.sweep_membership_expiry();

create or replace function public.sweep_membership_expiry()
returns table (unfrozen integer, started integer, expired integer, members_touched integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  unfrozen_count integer;
  started_count integer;
  expired_count integer;
  touched integer;
begin
  -- Freezes whose resume date has come. Credits exactly the planned days, so
  -- a sweep that runs late does not hand out extra time. Runs first, so a
  -- membership that is somehow still past its end date expires in this run.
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

  -- Memberships sold ahead of time become current on their start date.
  with promoted as (
    update public.memberships ms
       set status = 'active'
     where ms.status = 'upcoming'
       and ms.start_date <= public.org_today(ms.org_id)
       and (ms.end_date is null or ms.end_date >= public.org_today(ms.org_id))
    returning ms.member_id
  )
  select count(*) into started_count from promoted;

  -- Time memberships lapse on their end date. Session packs lapse when the
  -- balance is gone, or when their validity window closes.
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
$$;

revoke execute on function public.sweep_membership_expiry() from public, anon, authenticated;
