-- Coupons at the desk (2026-12-23).
-- Design: docs/superpowers/specs/2026-12-23-coupons-design.md
--
-- A coupon is a discount rule written once: who may use it, on which plans and
-- branches, how much comes off, until when and how many times. The rules live
-- in one function, `coupon_quote`; the form, the buttons and the sale all ask
-- it. A sale names a code and never an amount.
--
-- `discount_reason` gets no new value: installed Gym Tross versions read a
-- fixed list. A coupon sale is stored as 'other' with the note 'Coupon <CODE>',
-- and `coupon_redemptions` is the record of which sales used one.

-- 1. Tables ------------------------------------------------------------------

create type public.coupon_kind as enum ('fixed', 'percent');
create type public.coupon_audience as enum ('anyone', 'new', 'renewing', 'expired');

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  code text not null,
  name text not null,
  kind public.coupon_kind not null,
  amount_paisa bigint,
  percent integer,
  max_discount_paisa bigint,
  audience public.coupon_audience not null default 'anyone',
  expired_min_days integer,
  expired_max_days integer,
  plan_ids uuid[] not null default '{}',
  min_duration_days integer,
  branch_ids uuid[] not null default '{}',
  min_price_paisa bigint,
  starts_on date not null default public.org_today(public.jwt_org_id()),
  ends_on date,
  max_uses integer,
  max_uses_per_member integer default 1,
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint coupons_id_org_id_key unique (id, org_id),
  constraint coupons_org_id_code_key unique (org_id, code),
  constraint coupons_created_by_fkey foreign key (created_by, org_id)
    references public.staff (id, org_id) on delete set null (created_by),

  constraint coupons_code_shape check (code ~ '^[A-Z0-9]{4,20}$'),
  constraint coupons_name_shape check (length(name) between 1 and 80),
  constraint coupons_kind_shape check (
    (kind = 'fixed' and amount_paisa is not null
      and percent is null and max_discount_paisa is null)
    or (kind = 'percent' and percent is not null and amount_paisa is null)
  ),
  constraint coupons_amount_whole_rupees check (amount_paisa > 0 and amount_paisa % 100 = 0),
  constraint coupons_percent_range check (percent between 1 and 100),
  constraint coupons_max_discount_whole_rupees check (
    max_discount_paisa > 0 and max_discount_paisa % 100 = 0
  ),
  constraint coupons_expired_days_shape check (
    audience = 'expired' or (expired_min_days is null and expired_max_days is null)
  ),
  constraint coupons_expired_days_range check (
    (expired_min_days is null or expired_min_days >= 1)
    and (expired_max_days is null or expired_max_days >= coalesce(expired_min_days, 1))
  ),
  constraint coupons_min_duration_positive check (min_duration_days > 0),
  constraint coupons_min_price_positive check (min_price_paisa > 0),
  constraint coupons_dates_ordered check (ends_on >= starts_on),
  constraint coupons_max_uses_positive check (max_uses > 0),
  constraint coupons_max_uses_per_member_positive check (max_uses_per_member > 0)
);

comment on table public.coupons is
  'Discount rules used at the desk by code. Evaluated only by coupon_quote. Once used, the money and eligibility rules are locked.';
comment on column public.coupons.plan_ids is
  'Plans it works on; empty = any. A deleted plan keeps its id here, so the list never empties into "any".';
comment on column public.coupons.branch_ids is 'Branches it works at; empty = all.';
comment on column public.coupons.max_uses_per_member is 'Null = no limit.';

create index coupons_created_by_idx on public.coupons (created_by);

create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  branch_id uuid not null,
  coupon_id uuid not null,
  member_id uuid not null,
  membership_id uuid not null,
  invoice_id uuid not null,
  code text not null,
  discount_paisa bigint not null check (discount_paisa > 0),
  redeemed_by uuid,
  redeemed_at timestamptz not null default now(),
  released_at timestamptz,

  constraint coupon_redemptions_membership_id_key unique (membership_id),
  constraint coupon_redemptions_branch_fkey foreign key (branch_id, org_id)
    references public.branches (id, org_id) deferrable initially deferred,
  -- No cascade: a used coupon cannot be deleted.
  constraint coupon_redemptions_coupon_fkey foreign key (coupon_id, org_id)
    references public.coupons (id, org_id),
  constraint coupon_redemptions_member_fkey foreign key (member_id, org_id)
    references public.members (id, org_id) on delete cascade,
  constraint coupon_redemptions_membership_fkey foreign key (membership_id, org_id)
    references public.memberships (id, org_id) on delete cascade,
  constraint coupon_redemptions_invoice_fkey foreign key (invoice_id, org_id)
    references public.invoices (id, org_id) on delete cascade,
  constraint coupon_redemptions_redeemed_by_fkey foreign key (redeemed_by, org_id)
    references public.staff (id, org_id) on delete set null (redeemed_by)
);

comment on table public.coupon_redemptions is
  'One row per sale that used a coupon, written by the sale itself. Uses are counted from rows with no released_at.';
comment on column public.coupon_redemptions.released_at is
  'Set when the membership is cancelled: the use is given back. Never cleared.';

create index coupon_redemptions_coupon_idx
  on public.coupon_redemptions (coupon_id, redeemed_at desc);
create index coupon_redemptions_member_idx
  on public.coupon_redemptions (member_id, coupon_id);
create index coupon_redemptions_invoice_idx on public.coupon_redemptions (invoice_id);
create index coupon_redemptions_branch_idx on public.coupon_redemptions (org_id, branch_id);
create index coupon_redemptions_redeemed_by_idx on public.coupon_redemptions (redeemed_by);

-- 2. Guards ------------------------------------------------------------------

create function public.normalise_coupon_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')), '');
$$;

create function public.guard_coupon()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.orgs where id = old.org_id)
       and exists (select 1 from public.coupon_redemptions where coupon_id = old.id) then
      raise exception 'This coupon has been used. Switch it off instead.'
        using errcode = 'foreign_key_violation';
    end if;
    return old;
  end if;

  new.code := public.normalise_coupon_code(new.code);
  new.name := btrim(new.name);
  -- Sorted and without repeats, so the lock below compares sets, not order.
  new.plan_ids := array(select distinct u from unnest(new.plan_ids) u order by u);
  new.branch_ids := array(select distinct u from unnest(new.branch_ids) u order by u);

  if tg_op = 'INSERT' then
    new.starts_on := coalesce(new.starts_on, public.org_today(new.org_id));
    new.created_at := now();
    new.created_by := coalesce(public.jwt_staff_id(), new.created_by);
  else
    new.id := old.id;
    new.org_id := old.org_id;
    new.created_at := old.created_at;
    -- Only the foreign key may clear it, once the staff row is gone.
    if new.created_by is distinct from old.created_by
       and not (new.created_by is null
                and not exists (select 1 from public.staff where id = old.created_by)) then
      new.created_by := old.created_by;
    end if;

    if (new.code, new.kind, new.amount_paisa, new.percent, new.max_discount_paisa,
        new.audience, new.expired_min_days, new.expired_max_days, new.plan_ids,
        new.min_duration_days, new.branch_ids, new.min_price_paisa)
       is distinct from
       (old.code, old.kind, old.amount_paisa, old.percent, old.max_discount_paisa,
        old.audience, old.expired_min_days, old.expired_max_days, old.plan_ids,
        old.min_duration_days, old.branch_ids, old.min_price_paisa)
       and exists (select 1 from public.coupon_redemptions where coupon_id = old.id) then
      raise exception 'This coupon has been used. Duplicate it to change the offer.'
        using errcode = 'check_violation';
    end if;
  end if;

  -- Only a list that changed: a plan deleted since must not block a new name.
  if (tg_op = 'INSERT' or new.branch_ids is distinct from old.branch_ids)
     and exists (
       select 1 from unnest(new.branch_ids) u
       where not exists (
         select 1 from public.branches b where b.id = u and b.org_id = new.org_id
       )
     ) then
    raise exception 'Pick branches of this gym' using errcode = 'foreign_key_violation';
  end if;

  if (tg_op = 'INSERT' or new.plan_ids is distinct from old.plan_ids)
     and exists (
       select 1 from unnest(new.plan_ids) u
       where not exists (
         select 1 from public.membership_plans p where p.id = u and p.org_id = new.org_id
       )
     ) then
    raise exception 'Pick plans of this gym' using errcode = 'foreign_key_violation';
  end if;

  return new;
end;
$$;

create trigger coupons_guard
  before insert or update or delete on public.coupons
  for each row execute function public.guard_coupon();
create trigger coupons_set_updated_at
  before update on public.coupons
  for each row execute function public.set_updated_at();
create trigger coupons_audit
  after insert or update or delete on public.coupons
  for each row execute function public.audit_row();

create function public.guard_coupon_redemption()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Only on the way out with the gym, the member or the membership.
    if not exists (select 1 from public.orgs where id = old.org_id)
       or not exists (select 1 from public.members where id = old.member_id)
       or not exists (select 1 from public.memberships where id = old.membership_id) then
      return old;
    end if;
    raise exception 'Coupon uses are append-only and cannot be deleted'
      using errcode = 'insufficient_privilege';
  end if;

  -- Given back, once.
  if old.released_at is null and new.released_at is not null
     and (to_jsonb(new) - 'released_at') = (to_jsonb(old) - 'released_at') then
    return new;
  end if;

  -- The foreign key, when the staff row goes.
  if new.redeemed_by is null and old.redeemed_by is not null
     and (to_jsonb(new) - 'redeemed_by') = (to_jsonb(old) - 'redeemed_by') then
    return new;
  end if;

  raise exception 'Coupon uses are append-only and cannot be changed'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger coupon_redemptions_guard
  before update or delete on public.coupon_redemptions
  for each row execute function public.guard_coupon_redemption();
create trigger coupon_redemptions_audit
  after insert or update or delete on public.coupon_redemptions
  for each row execute function public.audit_row();

create function public.release_coupon_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.coupon_redemptions
     set released_at = now()
   where membership_id = new.id
     and released_at is null;
  return null;
end;
$$;

create trigger memberships_release_coupon
  after update on public.memberships
  for each row
  when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public.release_coupon_on_cancel();

-- The use was given back and may be spent again, so the sale stays cancelled.
create function public.guard_cancelled_coupon_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.coupon_redemptions where membership_id = old.id) then
    raise exception 'A cancelled coupon sale cannot be reopened. Sell the plan again.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger memberships_keep_coupon_sale_cancelled
  before update on public.memberships
  for each row
  when (old.status = 'cancelled' and new.status is distinct from 'cancelled')
  execute function public.guard_cancelled_coupon_sale();

-- 3. The permission ----------------------------------------------------------

-- seed_system_staff_roles reads this table, so new gyms get it by themselves.
insert into public.permissions (key, grp, label, sort, allowed_roles)
values ('coupons.manage', 'Classes & plans', 'Create and edit coupons', 470,
        array['owner', 'manager']::public.staff_role[]);

insert into public.staff_role_permissions (role_id, permission_key)
select r.id, 'coupons.manage'
from public.staff_roles r
where r.is_system and r.base_role in ('owner', 'manager')
on conflict do nothing;

-- 4. Who may read and write --------------------------------------------------

alter table public.coupons enable row level security;
alter table public.coupon_redemptions enable row level security;

revoke all on public.coupons, public.coupon_redemptions from public, anon, authenticated;
grant select, insert, update, delete on public.coupons to authenticated;
grant select on public.coupon_redemptions to authenticated;

create policy "coupon managers read coupons" on public.coupons
  for select to authenticated
  using (
    org_id = (select public.jwt_org_id())
    and (select public.has_permission('coupons.manage'))
  );

-- An all-branch coupon (empty list) is the owner's alone.
create policy "coupon managers create coupons" on public.coupons
  for insert to authenticated
  with check (
    org_id = (select public.jwt_org_id())
    and (select public.has_permission('coupons.manage'))
    and (
      (select public.jwt_is_owner())
      or (cardinality(branch_ids) > 0 and branch_ids <@ (select public.jwt_branch_ids()))
    )
  );

create policy "coupon managers edit coupons" on public.coupons
  for update to authenticated
  using (
    org_id = (select public.jwt_org_id())
    and (select public.has_permission('coupons.manage'))
    and (
      (select public.jwt_is_owner())
      or (cardinality(branch_ids) > 0 and branch_ids <@ (select public.jwt_branch_ids()))
    )
  )
  with check (
    org_id = (select public.jwt_org_id())
    and (select public.has_permission('coupons.manage'))
    and (
      (select public.jwt_is_owner())
      or (cardinality(branch_ids) > 0 and branch_ids <@ (select public.jwt_branch_ids()))
    )
  );

create policy "coupon managers delete coupons" on public.coupons
  for delete to authenticated
  using (
    org_id = (select public.jwt_org_id())
    and (select public.has_permission('coupons.manage'))
    and (
      (select public.jwt_is_owner())
      or (cardinality(branch_ids) > 0 and branch_ids <@ (select public.jwt_branch_ids()))
    )
  );

create policy "staff read coupon uses" on public.coupon_redemptions
  for select to authenticated
  using (
    org_id = (select public.jwt_org_id())
    and (
      (select public.has_permission('coupons.manage'))
      or ((select public.has_permission('payments.view'))
          and public.has_branch_access(branch_id))
    )
  );

-- 5. The overview ------------------------------------------------------------

create view public.coupon_overview
with (security_invoker = true) as
select
  c.*,
  case
    when not c.is_active then 'off'
    when c.ends_on < public.org_today(c.org_id) then 'ended'
    when c.starts_on > public.org_today(c.org_id) then 'scheduled'
    when u.uses >= c.max_uses then 'used_up'
    else 'on'
  end as state,
  u.uses,
  u.discount_given_paisa,
  u.collected_paisa,
  u.ever_used
from public.coupons c
cross join lateral (
  select
    (count(*) filter (where r.released_at is null))::integer as uses,
    coalesce(sum(r.discount_paisa) filter (where r.released_at is null), 0)::bigint
      as discount_given_paisa,
    coalesce(sum(i.paid_paisa) filter (where r.released_at is null), 0)::bigint
      as collected_paisa,
    count(*) > 0 as ever_used
  from public.coupon_redemptions r
  left join public.invoices i on i.id = r.invoice_id
  where r.coupon_id = c.id
) u;

comment on view public.coupon_overview is
  'Coupons with their state and what came of them. Uses and money leave out uses given back; ever_used does not.';

revoke all on public.coupon_overview from public, anon, authenticated;
grant select on public.coupon_overview to authenticated;

-- 6. The rules ---------------------------------------------------------------

-- The only place a coupon's rules are read. `reason` is null when it applies;
-- otherwise it is the sentence the desk sees. Trusts its caller for the org,
-- the plan, the branch and the member: no client role may run it.
create function public.coupon_quote(
  p_org_id uuid,
  p_code text,
  p_plan_id uuid,
  p_branch_id uuid,
  p_member_id uuid
)
returns table (coupon_id uuid, code text, name text, discount_paisa bigint, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c public.coupons%rowtype;
  plan public.membership_plans%rowtype;
  today date := public.org_today(p_org_id);
  currency text;
  uses integer;
  used_on date;
  had_plan boolean;
  last_end date;
  days integer;
  min_days integer;
  who text;
  names text;
  off bigint;
  why text;
begin
  select * into c from public.coupons x
   where x.org_id = p_org_id and x.code = public.normalise_coupon_code(p_code);
  if not found then
    return query select null::uuid, null::text, null::text, null::bigint,
      'No coupon with that code'::text;
    return;
  end if;

  select * into plan from public.membership_plans p
   where p.id = p_plan_id and p.org_id = p_org_id;
  select o.currency into currency from public.orgs o where o.id = p_org_id;

  -- "Used" and "had a plan" leave out what was cancelled: the use came back.
  select count(*), max((r.redeemed_at at time zone o.timezone)::date)
    into uses, used_on
  from public.coupon_redemptions r
  join public.orgs o on o.id = r.org_id
  where r.member_id = p_member_id and r.coupon_id = c.id and r.released_at is null;

  had_plan := exists (
    select 1 from public.memberships ms
    where ms.member_id = p_member_id and ms.status <> 'cancelled'
  );

  why := case
    when not c.is_active then 'Switched off'
    when today < c.starts_on then 'Starts on ' || to_char(c.starts_on, 'FMDD Mon YYYY')
    when today > c.ends_on then 'Ended on ' || to_char(c.ends_on, 'FMDD Mon YYYY')
    -- Before the audience: after using it the member no longer qualifies, and
    -- "already used" is the reason worth reading.
    when uses >= c.max_uses_per_member and uses = 1 then
      'Already used by this member on ' || to_char(used_on, 'FMDD Mon YYYY')
    when uses >= c.max_uses_per_member then
      'Already used ' || uses || ' times by this member'
  end;

  if why is null and cardinality(c.branch_ids) > 0
     and not (p_branch_id = any (c.branch_ids)) then
    select string_agg(b.name, ', ' order by b.name) into names
    from public.branches b where b.id = any (c.branch_ids);
    why := 'Not for this branch. Only at: ' || coalesce(names, 'no branch');
  end if;

  if why is null and not plan.is_active then
    why := 'This plan is no longer on sale';
  end if;

  if why is null and not public.plan_sold_at(plan.id, p_branch_id) then
    why := 'This plan is not sold at this branch';
  end if;

  if why is null and cardinality(c.plan_ids) > 0
     and not (plan.id = any (c.plan_ids)) then
    select string_agg(p.name, ', ' order by p.name) into names
    from public.membership_plans p where p.id = any (c.plan_ids);
    why := 'Not for this plan'
      || case when cardinality(c.plan_ids) <= 3 and names is not null
              then '. Only for: ' || names else '' end;
  end if;

  -- A pack with no end date has no length to meet a minimum with.
  if why is null and coalesce(plan.duration_days, 0) < c.min_duration_days then
    why := 'Needs a plan of ' || c.min_duration_days
      || case when c.min_duration_days = 1 then ' day' else ' days' end || ' or longer';
  end if;

  if why is null and plan.price_paisa < c.min_price_paisa then
    why := 'Needs a plan price of ' || public.format_paisa(c.min_price_paisa, currency)
      || ' or more';
  end if;

  if why is null and c.audience = 'new' and had_plan then
    why := 'Only for new members. This member has had a plan before';
  end if;

  if why is null and c.audience = 'renewing' and not had_plan then
    why := 'Only for renewing members. This one has never had a plan';
  end if;

  if why is null and c.audience = 'expired' then
    min_days := coalesce(c.expired_min_days, 1);
    who := case
      when c.expired_max_days = min_days then
        'Only for members expired exactly ' || min_days
          || case when min_days = 1 then ' day' else ' days' end
      when c.expired_max_days is not null then
        'Only for members expired ' || min_days || ' to ' || c.expired_max_days || ' days'
      when min_days = 1 then 'Only for expired members'
      else 'Only for members expired ' || min_days || ' days or more'
    end;

    -- The same two functions as the Expired members report, so a member on it
    -- is a member who qualifies.
    select lp.end_date, lp.days_since_end into last_end, days
    from public.member_last_plan(p_member_id) lp;

    why := case
      when not had_plan then who || '. This one has never had a plan'
      when public.member_has_renewed(p_member_id) then
        who || '. This member has already renewed'
      -- Its end date moves when it is unfrozen, so a passed one means nothing.
      when exists (
        select 1 from public.memberships ms
        where ms.member_id = p_member_id and ms.status = 'frozen'
      ) then who || '. This member''s plan is frozen'
      when last_end is null then who || '. This member''s last plan has no end date'
      when days < 1 then who || '. This member''s plan has not ended'
      when days < min_days or days > c.expired_max_days then
        who || '. This member: ' || days
    end;
  end if;

  if why is null and c.max_uses is not null then
    select count(*) into uses from public.coupon_redemptions r
     where r.coupon_id = c.id and r.released_at is null;
    if uses >= c.max_uses then
      why := case when c.max_uses = 1 then 'Its only use is gone'
                  else 'All ' || c.max_uses || ' uses are gone' end;
    end if;
  end if;

  if why is null then
    -- The plan price only: fees are never discounted. Percent rounds down to a
    -- whole rupee.
    off := case c.kind
      when 'fixed' then c.amount_paisa
      else floor(plan.price_paisa::numeric * c.percent / 10000)::bigint * 100
    end;
    off := least(off, c.max_discount_paisa, plan.price_paisa);
    if off <= 0 then
      off := null;
      why := 'Takes nothing off the price of this plan';
    end if;
  end if;

  return query select c.id, c.code, c.name, off, why;
end;
$$;

-- Who may ask, and that everything named is theirs. Returns the org.
create function public.assert_coupon_sale(
  p_plan_id uuid,
  p_branch_id uuid,
  p_member_id uuid
)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  org uuid := public.jwt_org_id();
begin
  if public.jwt_staff_id() is null or org is null
     or public.jwt_can_serve_members() is not true
     or public.has_permission('payments.collect') is not true then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;

  if public.has_branch_access(p_branch_id) is not true
     or not exists (
       select 1 from public.branches b where b.id = p_branch_id and b.org_id = org
     ) then
    raise exception 'You can only sell at your own branch' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.membership_plans p where p.id = p_plan_id and p.org_id = org
  ) then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;

  if p_member_id is not null and not exists (
    select 1 from public.members m where m.id = p_member_id and m.org_id = org
  ) then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;

  return org;
end;
$$;

-- 7. For the sale form -------------------------------------------------------

create function public.check_coupon(
  p_code text,
  p_plan_id uuid,
  p_branch_id uuid,
  p_member_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  org uuid := public.assert_coupon_sale(p_plan_id, p_branch_id, p_member_id);
  q record;
begin
  select * into q
  from public.coupon_quote(org, p_code, p_plan_id, p_branch_id, p_member_id);

  if q.reason is not null then
    return jsonb_build_object('ok', false, 'reason', q.reason);
  end if;

  return jsonb_build_object(
    'ok', true, 'code', q.code, 'name', q.name, 'discount_paisa', q.discount_paisa
  );
end;
$$;

comment on function public.check_coupon(text, uuid, uuid, uuid) is
  'What a code would take off this sale, or the reason it does not apply. Leave the member out when registering. The sale checks again.';

create function public.eligible_coupons(
  p_plan_id uuid,
  p_branch_id uuid,
  p_member_id uuid default null
)
returns table (code text, name text, discount_paisa bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  org uuid := public.assert_coupon_sale(p_plan_id, p_branch_id, p_member_id);
begin
  return query
  select q.code, q.name, q.discount_paisa
  from public.coupons c
  cross join lateral public.coupon_quote(org, c.code, p_plan_id, p_branch_id, p_member_id) q
  where c.org_id = org and c.is_active and q.reason is null
  order by q.discount_paisa desc, q.code;
end;
$$;

comment on function public.eligible_coupons(uuid, uuid, uuid) is
  'The coupons this sale qualifies for, biggest discount first.';

-- 8. For the sale itself -----------------------------------------------------

-- Two steps, because the rules must be judged before the new membership exists
-- (with it, nobody is "new" or "expired" any more) and the use can only be
-- written after. `claim_coupon` judges and holds the coupon; the sale writes
-- the membership and invoice; `record_coupon_use` writes the use.
--
-- What ties the two together is `app.coupon_claim`, a transaction-local setting
-- that says which sale was judged and for how much: the house pattern for a
-- door only an RPC can open, since PostgREST cannot call set_config. Asking the
-- quote again in step two would always refuse a win-back.
--
-- Both are reachable by signed-in staff, because the sale runs as them.
-- Claiming alone tells no more than check_coupon. Recording alone has no claim:
-- it lives and dies with the transaction, and each API call is its own.
create function public.claim_coupon(
  p_code text,
  p_plan_id uuid,
  p_branch_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  org uuid := public.assert_coupon_sale(p_plan_id, p_branch_id, p_member_id);
  q record;
  claim jsonb;
begin
  if p_member_id is null then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;

  -- Always the member, the gym's counters, then the coupon, so two sales cannot
  -- wait on each other. The member lock stops two desks selling one person two
  -- win-back coupons; the coupon lock stops two desks taking its last use. The
  -- counters are here only for the order: registering takes them before this
  -- (member code), renewing after it (invoice number).
  perform 1 from public.members m where m.id = p_member_id for update;
  insert into public.org_counters (org_id) values (org) on conflict (org_id) do nothing;
  perform 1 from public.org_counters oc where oc.org_id = org for update;
  perform 1 from public.coupons c
   where c.org_id = org and c.code = public.normalise_coupon_code(p_code)
   for update;

  -- A new statement, so it sees what the sale we waited for has committed.
  select * into q
  from public.coupon_quote(org, p_code, p_plan_id, p_branch_id, p_member_id);

  if q.reason is not null then
    raise exception 'Coupon: %', q.reason using errcode = 'check_violation';
  end if;

  claim := jsonb_build_object(
    'coupon_id', q.coupon_id, 'code', q.code, 'discount_paisa', q.discount_paisa,
    'member_id', p_member_id, 'plan_id', p_plan_id, 'branch_id', p_branch_id
  );
  perform set_config('app.coupon_claim', claim::text, true);
  return claim;
end;
$$;

create function public.record_coupon_use(p_membership_id uuid, p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  claim jsonb := nullif(current_setting('app.coupon_claim', true), '')::jsonb;
  ms public.memberships%rowtype;
begin
  if claim is null then
    raise exception 'A coupon use is recorded by the sale itself'
      using errcode = 'insufficient_privilege';
  end if;

  select * into ms from public.memberships m
   where m.id = p_membership_id and m.org_id = public.jwt_org_id();

  if not found
     or public.has_permission('payments.collect') is not true
     or public.jwt_can_serve_members() is not true
     or public.has_branch_access(ms.branch_id) is not true
     or ms.created_at <> now()
     or ms.sold_by is distinct from public.jwt_staff_id()
     or ms.status = 'cancelled'
     or ms.member_id <> (claim ->> 'member_id')::uuid
     or ms.plan_id <> (claim ->> 'plan_id')::uuid
     or ms.branch_id <> (claim ->> 'branch_id')::uuid
     or ms.discount_paisa <> (claim ->> 'discount_paisa')::bigint
     or ms.discount_reason is distinct from 'other'
     or ms.discount_note is distinct from 'Coupon ' || (claim ->> 'code')
     or not exists (
       select 1 from public.invoices i
       where i.id = p_invoice_id and i.membership_id = ms.id
         and i.discount_paisa = ms.discount_paisa
     )
     or exists (
       select 1 from public.coupon_redemptions r where r.membership_id = ms.id
     ) then
    raise exception 'This sale does not match the coupon that was checked'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.coupon_redemptions (
    org_id, branch_id, coupon_id, member_id, membership_id, invoice_id,
    code, discount_paisa, redeemed_by
  )
  values (
    ms.org_id, ms.branch_id, (claim ->> 'coupon_id')::uuid, ms.member_id, ms.id,
    p_invoice_id, claim ->> 'code', ms.discount_paisa, public.jwt_staff_id()
  );

  -- One claim, one use.
  perform set_config('app.coupon_claim', '', true);
end;
$$;

-- 9. The two sale functions take a code --------------------------------------

-- Patched from the live definitions rather than retyped, as in
-- 20261210100100_permission_rpc_guards.sql, so nothing else in them can drift.
-- The new signature is created first and the old one dropped, or every
-- named-argument call would be ambiguous. Each anchor must match exactly once.
do $patch$
declare
  fn record;
  step record;
  v_def text;
  v_hits integer;
  v_comment text;
begin
  for fn in
    select * from (values
      ('renew_membership',
       'public.renew_membership(uuid,uuid,uuid,date,bigint,bigint,public.payment_method,text,text,public.discount_reason,text,jsonb)'),
      ('register_member',
       'public.register_member(text,text,uuid,text,date,public.member_gender,text,text,text,text,uuid,bigint,bigint,public.payment_method,text,date,public.discount_reason,text,jsonb,text,text)')
    ) as t(name, sig)
  loop
    v_def := pg_get_functiondef(fn.sig::regprocedure);
    v_comment := obj_description(fn.sig::regprocedure, 'pg_proc');

    for step in
      select * from (values
        ('renew_membership', 1,
         'p_payments jsonb DEFAULT NULL::jsonb)',
         'p_payments jsonb DEFAULT NULL::jsonb, p_coupon_code text DEFAULT NULL::text)'),
        ('renew_membership', 2,
         E'  paid_total bigint := 0;\nbegin\n',
         E'  paid_total bigint := 0;\n'
         || E'  coupon jsonb;\n'
         || E'begin\n'),
        ('renew_membership', 3,
         E'  if p_discount_paisa > 0 and p_discount_reason is null then\n',
         E'  if public.normalise_coupon_code(p_coupon_code) is not null\n'
         || E'     and (coalesce(p_discount_paisa, 0) <> 0 or p_discount_reason is not null) then\n'
         || E'    raise exception ''Use a coupon or a typed discount, not both''\n'
         || E'      using errcode = ''check_violation'';\n'
         || E'  end if;\n\n'
         || E'  if p_discount_paisa > 0 and p_discount_reason is null then\n'),
        ('renew_membership', 4,
         E'    raise exception ''Plan % is not sold at this branch'', plan.name\n'
         || E'      using errcode = ''check_violation'';\n'
         || E'  end if;\n',
         E'    raise exception ''Plan % is not sold at this branch'', plan.name\n'
         || E'      using errcode = ''check_violation'';\n'
         || E'  end if;\n\n'
         || E'  -- The amount is the coupon''s, never the caller''s. Before the insert: with\n'
         || E'  -- the new membership in place nobody is new or expired any more.\n'
         || E'  if public.normalise_coupon_code(p_coupon_code) is not null then\n'
         || E'    coupon := public.claim_coupon(p_coupon_code, plan.id, p_branch_id, member.id);\n'
         || E'    p_discount_paisa := (coupon ->> ''discount_paisa'')::bigint;\n'
         || E'    p_discount_reason := ''other'';\n'
         || E'    discount_note := ''Coupon '' || (coupon ->> ''code'');\n'
         || E'  end if;\n'),
        ('renew_membership', 5,
         E'  returning * into new_invoice;\n',
         E'  returning * into new_invoice;\n\n'
         || E'  if coupon is not null then\n'
         || E'    perform public.record_coupon_use(new_membership.id, new_invoice.id);\n'
         || E'  end if;\n'),
        ('register_member', 1,
         'p_blood_group text DEFAULT NULL::text)',
         'p_blood_group text DEFAULT NULL::text, p_coupon_code text DEFAULT NULL::text)'),
        ('register_member', 2,
         E'  if p_plan_id is null and p_start_date is not null then\n',
         E'  if p_plan_id is null and public.normalise_coupon_code(p_coupon_code) is not null then\n'
         || E'    raise exception ''Pick a plan before using a coupon''\n'
         || E'      using errcode = ''check_violation'', hint = ''sale'';\n'
         || E'  end if;\n\n'
         || E'  if p_plan_id is null and p_start_date is not null then\n'),
        ('register_member', 3,
         E'        p_payments\n      );\n',
         E'        p_payments,\n        p_coupon_code\n      );\n')
      ) as s(name, n, anchor, patched)
      where s.name = fn.name
      order by s.n
    loop
      v_hits := (length(v_def) - length(replace(v_def, step.anchor, '')))
                / length(step.anchor);
      if v_hits <> 1 then
        raise exception '%, step %: the anchor matches % times, expected 1',
          fn.name, step.n, v_hits;
      end if;
      v_def := replace(v_def, step.anchor, step.patched);
    end loop;

    execute v_def;
    execute format('drop function %s', fn.sig);

    -- Exactly one is left, so the bare name finds it.
    execute format('revoke execute on function public.%I from public, anon', fn.name);
    execute format('grant execute on function public.%I to authenticated, service_role', fn.name);
    if v_comment is not null then
      execute format('comment on function public.%I is %L', fn.name, v_comment);
    end if;
  end loop;
end
$patch$;

-- 10. The report -------------------------------------------------------------

-- The coupon part of discount_report's 'other' line: same dates, same branches,
-- same invoices (a cancelled sale's included). The note is what drops a sale a
-- manager has since re-priced for another reason.
create function public.coupon_discount_report(
  p_branch_ids uuid[] default null,
  p_from date default null,
  p_to date default null
)
returns table (code text, uses bigint, discount_paisa bigint)
language sql
stable
set search_path = ''
as $$
  select
    r.code,
    count(*)::bigint,
    coalesce(sum(i.discount_paisa), 0)::bigint
  from public.coupon_redemptions r
  join public.invoices i on i.id = r.invoice_id
  where (p_branch_ids is null or i.branch_id = any (p_branch_ids))
    and i.discount_paisa > 0
    and i.discount_reason = 'other'
    and i.discount_note = 'Coupon ' || r.code
    and i.issued_on >= coalesce(p_from, public.org_today(i.org_id) - 30)
    and i.issued_on <= coalesce(p_to, public.org_today(i.org_id))
  group by r.code
  order by coalesce(sum(i.discount_paisa), 0) desc, r.code;
$$;

comment on function public.coupon_discount_report(uuid[], date, date) is
  'Coupon sales inside discount_report''s ''other'' line, by code. Reads invoices, so a re-priced sale counts as finally billed.';

-- 11. Grants -----------------------------------------------------------------

-- New functions are open to every API role by default here.
revoke execute on function
  public.guard_coupon(),
  public.guard_coupon_redemption(),
  public.release_coupon_on_cancel(),
  public.guard_cancelled_coupon_sale(),
  public.coupon_quote(uuid, text, uuid, uuid, uuid),
  public.assert_coupon_sale(uuid, uuid, uuid)
from public, anon, authenticated, service_role;

revoke execute on function
  public.normalise_coupon_code(text),
  public.check_coupon(text, uuid, uuid, uuid),
  public.eligible_coupons(uuid, uuid, uuid),
  public.claim_coupon(text, uuid, uuid, uuid),
  public.record_coupon_use(uuid, uuid),
  public.coupon_discount_report(uuid[], date, date)
from public, anon;

grant execute on function
  public.normalise_coupon_code(text),
  public.check_coupon(text, uuid, uuid, uuid),
  public.eligible_coupons(uuid, uuid, uuid),
  public.claim_coupon(text, uuid, uuid, uuid),
  public.record_coupon_use(uuid, uuid),
  public.coupon_discount_report(uuid[], date, date)
to authenticated, service_role;
