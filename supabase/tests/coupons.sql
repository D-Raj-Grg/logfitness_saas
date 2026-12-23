-- Gate for coupons (20261223130000): every rule and its boundary day, the two
-- sale functions, limits, giving a use back, what locks after the first use,
-- who may do what, and that one gym can neither see nor spend another's.
--
-- Not covered: two desks taking the last use at once needs two connections.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/coupons.sql

create or replace function pg_temp.act_as(
  p_org uuid, p_staff uuid, p_role text, p_branches uuid[] default '{}'
) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', p_org::text, 'staff_id', p_staff::text, 'staff_role', p_role,
    'branch_ids', to_json(p_branches)
  )::text, true);
  execute 'set local role authenticated';
end;
$f$;

-- 'ok <paisa>' or the reason, in one string.
create or replace function pg_temp.ask(
  p_code text, p_plan uuid, p_branch uuid, p_member uuid default null
) returns text language sql as $f$
  select case when (j ->> 'ok')::boolean then 'ok ' || (j ->> 'discount_paisa')
              else j ->> 'reason' end
  from (select public.check_coupon(p_code, p_plan, p_branch, p_member) as j) x;
$f$;

-- The error a statement raises: '<sqlstate> <message>', or null when it works.
create or replace function pg_temp.err(p_sql text) returns text
language plpgsql as $f$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$f$;

do $$
declare
  org_a uuid := 'c0a00000-0000-0000-0000-00000000000a';
  org_b uuid := 'c0b00000-0000-0000-0000-00000000000b';
  br_1  uuid := 'c0a10000-0000-0000-0000-000000000001';
  br_2  uuid := 'c0a10000-0000-0000-0000-000000000002';
  br_b  uuid := 'c0b10000-0000-0000-0000-000000000001';

  st_own  uuid := 'c0a20000-0000-0000-0000-000000000001';
  st_mgr  uuid := 'c0a20000-0000-0000-0000-000000000002';  -- branch one only
  st_desk uuid := 'c0a20000-0000-0000-0000-000000000003';
  st_tr   uuid := 'c0a20000-0000-0000-0000-000000000004';
  st_b    uuid := 'c0b20000-0000-0000-0000-000000000001';

  p_day    uuid := 'c0a30000-0000-0000-0000-000000000001';  -- 1 day, Rs 300
  p_month  uuid := 'c0a30000-0000-0000-0000-000000000030';  -- 30 days, Rs 2,000
  p_cheap  uuid := 'c0a30000-0000-0000-0000-000000000031';  -- 30 days, Rs 1,999
  p_179    uuid := 'c0a30000-0000-0000-0000-000000000179';  -- 179 days, Rs 9,999.99
  p_half   uuid := 'c0a30000-0000-0000-0000-000000000180';  -- 180 days, Rs 10,560, fee 1,000
  p_pack   uuid := 'c0a30000-0000-0000-0000-000000000010';  -- pack, no length
  p_free   uuid := 'c0a30000-0000-0000-0000-000000000011';
  p_off    uuid := 'c0a30000-0000-0000-0000-000000000012';  -- retired
  p_two    uuid := 'c0a30000-0000-0000-0000-000000000013';  -- branch two only
  p_b      uuid := 'c0b30000-0000-0000-0000-000000000030';

  m_none uuid := 'c0a40000-0000-0000-0000-000000000000';
  m_1    uuid := 'c0a40000-0000-0000-0000-000000000001';
  m_30   uuid := 'c0a40000-0000-0000-0000-000000000030';
  m_31   uuid := 'c0a40000-0000-0000-0000-000000000031';
  m_60   uuid := 'c0a40000-0000-0000-0000-000000000060';
  m_61   uuid := 'c0a40000-0000-0000-0000-000000000061';
  m_live uuid := 'c0a40000-0000-0000-0000-0000000000a1';
  m_up   uuid := 'c0a40000-0000-0000-0000-0000000000a2';  -- lapsed, renewal sold ahead
  m_canc uuid := 'c0a40000-0000-0000-0000-0000000000a3';  -- only ever a cancelled plan
  m_ice  uuid := 'c0a40000-0000-0000-0000-0000000000a4';  -- frozen past its end date
  m_pack uuid := 'c0a40000-0000-0000-0000-0000000000a5';  -- used-up pack, no end date
  m_today uuid := 'c0a40000-0000-0000-0000-0000000000a6'; -- ends today
  m_b    uuid := 'c0b40000-0000-0000-0000-000000000001';

  t date;
  c_id uuid;
  c_b uuid;
  c_mgr uuid;
  sale jsonb;
  ms_id uuid;
  inv_id uuid;
  r record;
  bad record;
  e text;
  got text;
  n integer;
begin
  ------------------------------------------------------------------ fixtures
  insert into public.orgs (id, name, slug) values
    (org_a, 'Tango Fitness', 'tango-fitness-coupon-test'),
    (org_b, 'Uniform Gym',   'uniform-gym-coupon-test');
  insert into public.branches (id, org_id, name) values
    (br_1, org_a, 'Tango One'), (br_2, org_a, 'Tango Two'), (br_b, org_b, 'Uniform One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_own,  org_a, 'Tango Owner',   'owner@tango.test',   'owner',      '{}',        'active'),
    (st_mgr,  org_a, 'Tango Manager', 'mgr@tango.test',     'manager',    array[br_1], 'active'),
    (st_desk, org_a, 'Tango Desk',    'desk@tango.test',    'front_desk', array[br_1], 'active'),
    (st_tr,   org_a, 'Tango Coach',   'coach@tango.test',   'trainer',    array[br_1], 'active'),
    (st_b,    org_b, 'Uniform Owner', 'owner@uniform.test', 'owner',      '{}',        'active');
  t := public.org_today(org_a);

  insert into public.membership_plans
    (id, org_id, name, plan_type, duration_days, session_count, price_paisa,
     signup_fee_paisa, is_active, branch_ids)
  values
    (p_day,   org_a, 'Day Pass',  'time', 1,    null, 30000,   0,      true,  '{}'),
    (p_month, org_a, 'Monthly',   'time', 30,   null, 200000,  0,      true,  '{}'),
    (p_cheap, org_a, 'Student',   'time', 30,   null, 199900,  0,      true,  '{}'),
    (p_179,   org_a, 'Almost',    'time', 179,  null, 999999,  0,      true,  '{}'),
    (p_half,  org_a, 'Half Year', 'time', 180,  null, 1056000, 100000, true,  '{}'),
    (p_pack,  org_a, 'Pack',      'session_pack', null, 10, 300000, 0, true,  '{}'),
    (p_free,  org_a, 'Free Week', 'time', 7,    null, 0,       0,      true,  '{}'),
    (p_off,   org_a, 'Retired',   'time', 30,   null, 200000,  0,      false, '{}'),
    (p_two,   org_a, 'Two Only',  'time', 30,   null, 200000,  0,      true,  array[br_2]),
    (p_b,     org_b, 'Monthly',   'time', 30,   null, 200000,  0,      true,  '{}');

  insert into public.members (id, org_id, home_branch_id, member_code, full_name, phone, joined_on)
  select v.id, v.org, v.br, v.code, v.code, '98000007' || lpad(v.n::text, 2, '0'), t - 200
  from (values
    (m_none, org_a, br_1, 'C-0000', 10), (m_1,    org_a, br_1, 'C-0001', 11),
    (m_30,   org_a, br_1, 'C-0030', 12), (m_31,   org_a, br_1, 'C-0031', 13),
    (m_60,   org_a, br_1, 'C-0060', 14), (m_61,   org_a, br_1, 'C-0061', 15),
    (m_live, org_a, br_1, 'C-0101', 16), (m_up,   org_a, br_1, 'C-0102', 17),
    (m_canc, org_a, br_1, 'C-0103', 18), (m_ice,  org_a, br_1, 'C-0104', 19),
    (m_pack, org_a, br_1, 'C-0105', 20), (m_today, org_a, br_1, 'C-0106', 21),
    (m_b,    org_b, br_b, 'U-0001', 22)
  ) as v(id, org, br, code, n);

  insert into public.memberships
    (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date,
     price_paisa, status, cancelled_at, frozen_on, frozen_until, created_at)
  select v.org, v.br, v.m, v.p, 'Monthly', 'time', v.s, v.e, 200000,
         v.st::public.membership_status,
         case when v.st = 'cancelled' then now() end,
         case when v.st = 'frozen' then t - 20 end,
         case when v.st = 'frozen' then t + 5 end, now() - interval '100 days'
  from (values
    (org_a, br_1, m_1,    p_month, t - 30, t - 1,  'expired'),
    (org_a, br_1, m_30,   p_month, t - 59, t - 30, 'expired'),
    (org_a, br_1, m_31,   p_month, t - 60, t - 31, 'expired'),
    (org_a, br_1, m_60,   p_month, t - 89, t - 60, 'expired'),
    (org_a, br_1, m_61,   p_month, t - 90, t - 61, 'expired'),
    (org_a, br_1, m_live, p_month, t - 5,  t + 24, 'active'),
    (org_a, br_1, m_up,   p_month, t - 79, t - 50, 'expired'),
    (org_a, br_1, m_up,   p_month, t + 7,  t + 36, 'upcoming'),
    (org_a, br_1, m_canc, p_month, t - 79, t - 50, 'cancelled'),
    (org_a, br_1, m_ice,  p_month, t - 64, t - 35, 'frozen'),
    (org_a, br_1, m_today, p_month, t - 29, t,     'active'),
    (org_b, br_b, m_b,    p_b,     t - 79, t - 50, 'expired')
  ) as v(org, br, m, p, s, e, st);
  insert into public.memberships
    (org_id, branch_id, member_id, plan_id, plan_name, plan_type, start_date, end_date,
     sessions_total, sessions_remaining, price_paisa, status)
  values (org_a, br_1, m_pack, p_pack, 'Pack', 'session_pack', t - 100, null, 10, 0, 300000, 'expired');

  ------------------------------------------------------- the owner makes them
  perform pg_temp.act_as(org_a, st_own, 'owner');

  insert into public.coupons
    (org_id, code, name, kind, amount_paisa, audience, expired_min_days, min_duration_days, min_price_paisa)
  values (org_a, ' comeback 500 ', '  Come back  ', 'fixed', 50000, 'expired', 31, 30, 200000)
  returning * into r;
  assert r.code = 'COMEBACK500' and r.name = 'Come back', 'the code or name was not tidied';
  assert r.starts_on = t and r.max_uses_per_member = 1 and r.is_active, 'wrong defaults';
  assert r.created_by = st_own, 'the coupon does not say who made it';

  insert into public.coupons
    (org_id, code, name, kind, amount_paisa, percent, max_discount_paisa, audience,
     expired_min_days, expired_max_days, min_duration_days, plan_ids, branch_ids,
     starts_on, ends_on, max_uses, max_uses_per_member, is_active)
  select org_a, v.code, v.code, v.kind::public.coupon_kind, v.amt, v.pct, v.cap,
         v.aud::public.coupon_audience, v.lo, v.hi, v.dur, v.plans, v.brs,
         v.s, v.e, v.mx, v.per, v.act
  from (values
    ('COMEBACK1000','fixed', 100000::bigint, null::int, null::bigint, 'expired', 61, null::int, 180, '{}'::uuid[], '{}'::uuid[], t, null::date, null::int, 1, true),
    ('ANY100',   'fixed',   10000,  null, null,   'anyone',   null, null, null, '{}', '{}', t, null, null, null, true),
    ('TENPC',    'percent', null,   10,   null,   'anyone',   null, null, null, '{}', '{}', t, null, null, 1, true),
    ('TENCAP',   'percent', null,   10,   50000,  'anyone',   null, null, null, '{}', '{}', t, null, null, 1, true),
    ('ALLOFF',   'percent', null,   100,  null,   'anyone',   null, null, null, '{}', '{}', t, null, null, 1, true),
    ('BIG9999',  'fixed',   999900, null, null,   'anyone',   null, null, null, '{}', '{}', t, null, null, 1, true),
    ('NEWBIE',   'fixed',   20000,  null, null,   'new',      null, null, null, '{}', '{}', t, null, null, 1, true),
    ('AGAIN',    'fixed',   20000,  null, null,   'renewing', null, null, null, '{}', '{}', t, null, null, 1, true),
    ('EXPANY',   'fixed',   20000,  null, null,   'expired',  null, null, null, '{}', '{}', t, null, null, 1, true),
    ('EXPRANGE', 'fixed',   20000,  null, null,   'expired',  31,   60,   null, '{}', '{}', t, null, null, 1, true),
    ('FUTURE',   'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t + 1, null, null, 1, true),
    ('LASTDAY',  'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t - 9, t, null, 1, true),
    ('GONE',     'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t - 9, t - 1, null, 1, true),
    ('TWOONLY',  'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', array[br_2], t, null, null, 1, true),
    ('MONTHLY',  'fixed',   20000,  null, null,   'anyone',   null, null, null, array[p_month, p_month], '{}', t, null, null, 1, true),
    ('TWOUSES',  'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t, null, 2, null, true),
    ('ONEUSE',   'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t, null, 1, null, true),
    ('TWICE',    'fixed',   20000,  null, null,   'anyone',   null, null, null, '{}', '{}', t, null, null, 2, true)
  ) as v(code, kind, amt, pct, cap, aud, lo, hi, dur, plans, brs, s, e, mx, per, act);

  select cardinality(plan_ids) into n from public.coupons where code = 'MONTHLY';
  assert n = 1, 'a plan listed twice was kept twice';

  ------------------------------------------------------------------ the shape
  for bad in
    select * from (values
      ('kind, amount_paisa, percent', $q$'fixed', 10000, 10$q$, 'fixed with a percent'),
      ('kind, percent', $q$'fixed', 10$q$, 'fixed with no amount'),
      ('kind, amount_paisa, max_discount_paisa', $q$'fixed', 10000, 5000$q$, 'fixed with a cap'),
      ('kind, amount_paisa', $q$'percent', 10000$q$, 'percent with an amount'),
      ('kind, percent', $q$'percent', 0$q$, '0 percent'),
      ('kind, percent', $q$'percent', 101$q$, '101 percent'),
      ('kind, percent, max_discount_paisa', $q$'percent', 10, 0$q$, 'a cap of 0'),
      ('kind, amount_paisa', $q$'fixed', 0$q$, 'an amount of 0'),
      ('kind, amount_paisa', $q$'fixed', 10050$q$, 'half a rupee'),
      ('kind, amount_paisa, expired_min_days', $q$'fixed', 10000, 5$q$, 'days without the expired audience'),
      ('kind, amount_paisa, audience, expired_min_days', $q$'fixed', 10000, 'expired', 0$q$, 'day 0'),
      ('kind, amount_paisa, audience, expired_min_days, expired_max_days', $q$'fixed', 10000, 'expired', 31, 30$q$, 'a range backwards'),
      ('kind, amount_paisa, starts_on, ends_on', $q$'fixed', 10000, '2027-02-02', '2027-02-01'$q$, 'an end before the start'),
      ('kind, amount_paisa, max_uses', $q$'fixed', 10000, 0$q$, 'no uses'),
      ('kind, amount_paisa, max_uses_per_member', $q$'fixed', 10000, 0$q$, 'no uses per member'),
      ('kind, amount_paisa, min_duration_days', $q$'fixed', 10000, 0$q$, 'a length of 0'),
      ('kind, amount_paisa, min_price_paisa', $q$'fixed', 10000, 0$q$, 'a price of 0')
    ) as v(cols, vals, what)
  loop
    e := pg_temp.err(format(
      'insert into public.coupons (org_id, code, name, %s) values (%L, ''SHAPE'', ''x'', %s)',
      bad.cols, org_a, bad.vals));
    assert e like '23514%', format('%s was accepted: %s', bad.what, e);
  end loop;
  foreach got in array array['ABC', 'ABCDEFGHIJKLMNOPQRSTU', 'SAVE-10', ''] loop
    e := pg_temp.err(format(
      'insert into public.coupons (org_id, code, name, kind, amount_paisa) values (%L, %L, ''x'', ''fixed'', 10000)',
      org_a, got));
    assert e like '23%', format('the code "%s" was accepted', got);
  end loop;
  e := pg_temp.err(format(
    'insert into public.coupons (org_id, code, name, kind, amount_paisa) values (%L, ''any100'', ''x'', ''fixed'', 10000)', org_a));
  assert e like '23505%', 'the same code in another case was accepted';
  e := pg_temp.err(format(
    'insert into public.coupons (org_id, code, name, kind, amount_paisa, plan_ids) values (%L, ''CROSS'', ''x'', ''fixed'', 10000, array[%L::uuid])', org_a, p_b));
  assert e like '23503%', 'another gym''s plan was accepted';
  e := pg_temp.err(format(
    'insert into public.coupons (org_id, code, name, kind, amount_paisa, branch_ids) values (%L, ''CROSS'', ''x'', ''fixed'', 10000, array[%L::uuid])', org_a, br_b));
  assert e like '23503%', 'another gym''s branch was accepted';

  -------------------------------------------------- every rule, at the desk
  perform pg_temp.act_as(org_a, st_desk, 'front_desk', array[br_1]);

  for bad in
    select * from (values
      ('nosuch',       p_month, m_1,    'No coupon with that code'),
      ('',             p_month, m_1,    'No coupon with that code'),
      ('any100',       p_month, m_1,    'ok 10000'),
      (' Any 100 ',    p_month, m_1,    'ok 10000'),
      ('ANY100',       p_month, null,   'ok 10000'),
      ('FUTURE',       p_month, m_1,    'Starts on ' || to_char(t + 1, 'FMDD Mon YYYY')),
      ('LASTDAY',      p_month, m_1,    'ok 20000'),
      ('GONE',         p_month, m_1,    'Ended on ' || to_char(t - 1, 'FMDD Mon YYYY')),
      ('TWOONLY',      p_month, m_1,    'Not for this branch. Only at: Tango Two'),
      ('MONTHLY',      p_month, m_1,    'ok 20000'),
      ('MONTHLY',      p_half,  m_1,    'Not for this plan. Only for: Monthly'),
      ('ANY100',       p_off,   m_1,    'This plan is no longer on sale'),
      ('ANY100',       p_two,   m_1,    'This plan is not sold at this branch'),
      -- money: whole rupees down, the cap, never more than the plan, never the fee
      ('TENPC',        p_month, m_1,    'ok 20000'),
      ('TENPC',        p_cheap, m_1,    'ok 19900'),
      ('TENPC',        p_179,   m_1,    'ok 99900'),
      ('TENPC',        p_half,  null,   'ok 105600'),
      ('TENCAP',       p_month, m_1,    'ok 20000'),
      ('TENCAP',       p_half,  m_1,    'ok 50000'),
      ('ALLOFF',       p_half,  null,   'ok 1056000'),
      ('BIG9999',      p_day,   m_1,    'ok 30000'),
      ('ANY100',       p_free,  m_1,    'Takes nothing off the price of this plan'),
      -- who
      ('NEWBIE',       p_month, null,   'ok 20000'),
      ('NEWBIE',       p_month, m_none, 'ok 20000'),
      ('NEWBIE',       p_month, m_canc, 'ok 20000'),
      ('NEWBIE',       p_month, m_1,    'Only for new members. This member has had a plan before'),
      ('AGAIN',        p_month, null,   'Only for renewing members. This one has never had a plan'),
      ('AGAIN',        p_month, m_canc, 'Only for renewing members. This one has never had a plan'),
      ('AGAIN',        p_month, m_1,    'ok 20000'),
      ('AGAIN',        p_month, m_live, 'ok 20000'),
      ('EXPANY',       p_month, m_1,    'ok 20000'),
      ('EXPANY',       p_month, m_today,'Only for expired members. This member''s plan has not ended'),
      ('EXPANY',       p_month, m_live, 'Only for expired members. This member''s plan has not ended'),
      ('EXPANY',       p_month, m_up,   'Only for expired members. This member has already renewed'),
      ('EXPANY',       p_month, m_ice,  'Only for expired members. This member''s plan is frozen'),
      ('EXPANY',       p_month, m_pack, 'Only for expired members. This member''s last plan has no end date'),
      ('EXPANY',       p_month, m_none, 'Only for expired members. This one has never had a plan'),
      ('EXPANY',       p_month, null,   'Only for expired members. This one has never had a plan'),
      ('EXPRANGE',     p_month, m_30,   'Only for members expired 31 to 60 days. This member: 30'),
      ('EXPRANGE',     p_month, m_31,   'ok 20000'),
      ('EXPRANGE',     p_month, m_60,   'ok 20000'),
      ('EXPRANGE',     p_month, m_61,   'Only for members expired 31 to 60 days. This member: 61'),
      -- the two win-back offers
      ('COMEBACK500',  p_month, m_30,   'Only for members expired 31 days or more. This member: 30'),
      ('COMEBACK500',  p_month, m_31,   'ok 50000'),
      ('COMEBACK500',  p_month, m_61,   'ok 50000'),
      ('COMEBACK500',  p_cheap, m_31,   'Needs a plan price of Rs 2,000 or more'),
      ('COMEBACK500',  p_day,   m_31,   'Needs a plan of 30 days or longer'),
      ('COMEBACK500',  p_pack,  m_31,   'Needs a plan of 30 days or longer'),
      ('COMEBACK1000', p_half,  m_60,   'Only for members expired 61 days or more. This member: 60'),
      ('COMEBACK1000', p_half,  m_61,   'ok 100000'),
      ('COMEBACK1000', p_179,   m_61,   'Needs a plan of 180 days or longer')
    ) as v(code, plan, member, expected)
  loop
    got := pg_temp.ask(bad.code, bad.plan, br_1, bad.member);
    assert got = bad.expected, format('%s: got "%s", expected "%s"', bad.code, got, bad.expected);
  end loop;

  -- The buttons: what check_coupon would accept, biggest first.
  select string_agg(ec.code, ',' order by ec.ord) into got
  from (select code, ord from public.eligible_coupons(p_half, br_1, m_61)
        with ordinality as x(code, name, discount_paisa, ord)) ec
  where ec.code like 'COMEBACK%' or ec.code = 'ANY100';
  assert got = 'COMEBACK1000,COMEBACK500,ANY100', format('the buttons are %s', got);
  assert not exists (
    select 1 from public.eligible_coupons(p_half, br_1, m_61) ec
    where ec.code in ('GONE', 'FUTURE', 'TWOONLY', 'MONTHLY', 'NEWBIE', 'EXPRANGE')
  ), 'a coupon that does not apply is offered';
  select count(*) into n from public.eligible_coupons(p_month, br_1) ec where ec.code = 'NEWBIE';
  assert n = 1, 'a new member is not offered the new member coupon';

  -------------------------------------------------------- the sale: renewing
  sale := public.renew_membership(
    p_member_id => m_61, p_plan_id => p_half, p_branch_id => br_1,
    p_amount_paid_paisa => 500000, p_coupon_code => 'comeback1000');
  select * into r from public.memberships where id = (sale ->> 'membership_id')::uuid;
  assert r.discount_paisa = 100000 and r.discount_reason = 'other'
     and r.discount_note = 'Coupon COMEBACK1000', 'the membership does not carry the coupon';
  assert r.previous_membership_id is null or r.start_date = t, 'the sale dates moved';
  select * into r from public.invoices where id = (sale ->> 'invoice_id')::uuid;
  assert r.subtotal_paisa = 1056000 and r.discount_paisa = 100000 and r.total_paisa = 956000
     and r.discount_note = 'Coupon COMEBACK1000', 'the invoice does not carry the coupon';
  assert (sale ->> 'due_paisa')::bigint = 456000, 'the due came out wrong';
  select * into r from public.coupon_redemptions where membership_id = (sale ->> 'membership_id')::uuid;
  assert r.code = 'COMEBACK1000' and r.discount_paisa = 100000 and r.redeemed_by = st_desk
     and r.member_id = m_61 and r.branch_id = br_1 and r.invoice_id = (sale ->> 'invoice_id')::uuid
     and r.released_at is null, 'the use was recorded wrongly';

  assert pg_temp.ask('COMEBACK1000', p_half, br_1, m_61)
         = 'Already used by this member on ' || to_char(t, 'FMDD Mon YYYY'),
    'a second use is not refused by name and date';
  -- The other win-back no longer fits either: they have come back.
  assert pg_temp.ask('COMEBACK500', p_month, br_1, m_61) like '%has not ended',
    'a member who came back is still expired';

  -- The sale says the same as the form, and leaves nothing behind.
  select count(*) into n from public.memberships where member_id = m_30;
  begin
    perform public.renew_membership(m_30, p_month, br_1, p_coupon_code => 'COMEBACK500');
    assert false, 'the sale took a coupon the form refuses';
  exception when check_violation then
    assert sqlerrm = 'Coupon: Only for members expired 31 days or more. This member: 30',
      format('the sale refused with "%s"', sqlerrm);
  end;
  assert n = (select count(*) from public.memberships where member_id = m_30),
    'a refused coupon still sold the plan';

  -- Never both, however the typed discount is written.
  foreach got in array array[
    'p_discount_paisa => 5000, p_discount_reason => ''festival''',
    'p_discount_paisa => 5000', 'p_discount_reason => ''festival'''] loop
    e := pg_temp.err(format(
      'select public.renew_membership(%L, %L, %L, p_coupon_code => ''ANY100'', %s)',
      m_30, p_month, br_1, got));
    assert e = '23514 Use a coupon or a typed discount, not both', format('%s gave %s', got, e);
  end loop;

  -- The payment is checked against the price after the coupon.
  e := pg_temp.err(format(
    'select public.renew_membership(%L, %L, %L, p_amount_paid_paisa => 200000, p_coupon_code => ''ANY100'')',
    m_30, p_month, br_1));
  assert e = '23514 Payment cannot exceed the amount due', format('overpaying gave %s', e);

  -- With a split payment.
  sale := public.renew_membership(m_31, p_month, br_1, p_coupon_code => 'COMEBACK500',
    p_payments => '[{"amount_paisa":100000,"method":"cash"},
                    {"amount_paisa":50000,"method":"fonepay","reference_no":"T1"}]');
  assert (sale ->> 'due_paisa')::bigint = 0 and (sale ->> 'total_paisa')::bigint = 150000,
    'a coupon and a split payment do not add up';

  ------------------------------------------------------- the sale: registering
  sale := public.register_member(
    p_full_name => 'Fresh Face', p_phone => '9800000790', p_home_branch_id => br_1,
    p_plan_id => p_half, p_coupon_code => 'NEWBIE');
  -- Price 10,560 and a fee of 1,000; the coupon comes off, the fee stays.
  assert (sale ->> 'total_paisa')::bigint = 1056000 + 100000 - 20000,
    format('registering with a coupon came to %s', sale ->> 'total_paisa');
  select count(*) into n from public.coupon_redemptions
   where member_id = (sale ->> 'member_id')::uuid and code = 'NEWBIE';
  assert n = 1, 'registering did not record the use';

  sale := public.register_member(
    p_full_name => 'All Off', p_phone => '9800000791', p_home_branch_id => br_1,
    p_plan_id => p_half, p_coupon_code => 'ALLOFF');
  assert (sale ->> 'total_paisa')::bigint = 100000, 'a coupon discounted the registration fee';

  begin
    perform public.register_member('No Plan', '9800000792', br_1, p_coupon_code => 'NEWBIE');
    assert false, 'a coupon without a plan was accepted';
  exception when check_violation then
    get stacked diagnostics got = pg_exception_hint;
    assert got = 'sale' and sqlerrm = 'Pick a plan before using a coupon', sqlerrm;
  end;
  begin
    perform public.register_member('Not New', '9800000793', br_1, p_plan_id => p_month,
      p_coupon_code => 'AGAIN');
    assert false, 'a new member used a renewing coupon';
  exception when check_violation then
    get stacked diagnostics got = pg_exception_hint;
    assert got = 'sale'
       and sqlerrm = 'Coupon: Only for renewing members. This one has never had a plan', sqlerrm;
  end;
  assert not exists (select 1 from public.members where phone in ('9800000792', '9800000793')),
    'a refused coupon left a member behind';

  ---------------------------------------------------------------- old callers
  -- Positional, as register_member itself used to call it, and named without
  -- the code, as Gym Tross sends it.
  sale := public.renew_membership(m_1, p_month, br_1, null, 10000, 0, 'cash', null, null, 'festival', null);
  assert (sale ->> 'total_paisa')::bigint = 190000, 'a typed discount stopped working';
  sale := public.renew_membership(m_1, p_month, br_1, null, 10000, 0, 'cash', null, null, 'other', 'Loyal', null);
  select discount_note into got from public.memberships where id = (sale ->> 'membership_id')::uuid;
  assert got = 'Loyal', 'the typed note was lost';
  sale := public.renew_membership(p_member_id => m_1, p_plan_id => p_month, p_branch_id => br_1,
    p_coupon_code => '  ');
  assert (sale ->> 'total_paisa')::bigint = 200000, 'an empty code changed the sale';
  sale := public.register_member(p_full_name => 'Old Way', p_phone => '9800000794',
    p_home_branch_id => br_1, p_plan_id => p_month, p_amount_paid_paisa => 200000);
  assert (sale ->> 'due_paisa')::bigint = 0, 'an old-style registration stopped working';
  assert not exists (
    select 1 from public.coupon_redemptions r2 where r2.member_id in (m_1, (sale ->> 'member_id')::uuid)
  ), 'a sale without a coupon recorded a use';

  -------------------------------------------------- limits and giving it back
  sale := public.renew_membership(m_none, p_month, br_1, p_coupon_code => 'TWOUSES');
  ms_id := (sale ->> 'membership_id')::uuid;
  assert pg_temp.ask('TWOUSES', p_month, br_1, m_none) = 'ok 20000', 'no per-member limit still limits';
  perform public.renew_membership(m_30, p_month, br_1, p_coupon_code => 'TWOUSES');
  assert pg_temp.ask('TWOUSES', p_month, br_1, m_60) = 'All 2 uses are gone', 'the limit is not kept';
  e := pg_temp.err(format(
    'select public.renew_membership(%L, %L, %L, p_coupon_code => ''TWOUSES'')', m_60, p_month, br_1));
  assert e = '23514 Coupon: All 2 uses are gone', format('the sale went past the limit: %s', e);
  assert not exists (select 1 from public.eligible_coupons(p_month, br_1, m_60) ec where ec.code = 'TWOUSES'),
    'a used-up coupon is offered';

  perform public.cancel_membership(ms_id, 'changed their mind');
  assert (select released_at from public.coupon_redemptions where membership_id = ms_id) = now(),
    'cancelling did not give the use back';
  assert pg_temp.ask('TWOUSES', p_month, br_1, m_60) = 'ok 20000', 'the use given back cannot be used';
  perform public.renew_membership(m_60, p_month, br_1, p_coupon_code => 'TWOUSES');
  assert pg_temp.ask('TWOUSES', p_month, br_1, m_none) = 'All 2 uses are gone', 'the count drifted';

  perform public.renew_membership(m_none, p_month, br_1, p_coupon_code => 'ONEUSE');
  assert pg_temp.ask('ONEUSE', p_month, br_1, m_30) = 'Its only use is gone', 'one use wording';

  perform public.renew_membership(m_none, p_month, br_1, p_coupon_code => 'TWICE');
  assert pg_temp.ask('TWICE', p_month, br_1, m_none) = 'ok 20000', 'twice stopped at once';
  sale := public.renew_membership(m_none, p_month, br_1, p_coupon_code => 'TWICE');
  assert pg_temp.ask('TWICE', p_month, br_1, m_none) = 'Already used 2 times by this member',
    'the per-member limit of two is not kept';
  perform public.cancel_membership((sale ->> 'membership_id')::uuid, 'test');
  assert pg_temp.ask('TWICE', p_month, br_1, m_none) = 'ok 20000', 'a cancelled use still counts';
  got := pg_temp.err(format('update public.memberships set status = %L, cancelled_at = null where id = %L',
    'active', sale ->> 'membership_id'));
  assert got like '%cannot be reopened%', 'a cancelled coupon sale was reopened: ' || coalesce(got, 'no error');

  ------------------------------------------------ recording a use on one's own
  -- An ordinary sale in this very transaction, its discount dressed up.
  sale := public.renew_membership(m_live, p_month, br_1, p_discount_paisa => 10000,
    p_discount_reason => 'other', p_discount_note => 'Coupon ANY100');
  ms_id := (sale ->> 'membership_id')::uuid;
  inv_id := (sale ->> 'invoice_id')::uuid;
  e := pg_temp.err(format('select public.record_coupon_use(%L, %L)', ms_id, inv_id));
  assert e like '42501 A coupon use is recorded by the sale itself%', format('recorded with no claim: %s', e);

  -- With a claim in hand it still takes only the sale that was judged.
  perform public.claim_coupon('ANY100', p_month, br_1, m_30);
  e := pg_temp.err(format('select public.record_coupon_use(%L, %L)', ms_id, inv_id));
  assert e like '42501 This sale does not match%', 'another member''s claim was accepted';
  perform public.claim_coupon('TENPC', p_month, br_1, m_live);
  e := pg_temp.err(format('select public.record_coupon_use(%L, %L)', ms_id, inv_id));
  assert e like '42501 This sale does not match%', 'another coupon''s claim was accepted';
  perform public.claim_coupon('ANY100', p_month, br_1, m_1);
  select id into ms_id from public.memberships where member_id = m_1 and created_at < now();
  e := pg_temp.err(format('select public.record_coupon_use(%L, %L)', ms_id, inv_id));
  assert e like '42501 This sale does not match%', 'an old membership was accepted';
  -- A real use, a second time.
  select r2.membership_id, r2.invoice_id into ms_id, inv_id
  from public.coupon_redemptions r2 where r2.code = 'TWOUSES' and r2.member_id = m_60;
  perform public.claim_coupon('ANY100', p_month, br_1, m_60);
  e := pg_temp.err(format('select public.record_coupon_use(%L, %L)', ms_id, inv_id));
  assert e like '42501 This sale does not match%', 'one sale was recorded twice';
  perform set_config('app.coupon_claim', '', true);

  ------------------------------------------------ the desk uses, never manages
  select count(*) into n from public.coupons;
  assert n = 0, 'the desk can read the coupons table';
  e := pg_temp.err(format(
    'insert into public.coupons (org_id, code, name, kind, amount_paisa, branch_ids) values (%L, ''DESK'', ''x'', ''fixed'', 10000, array[%L::uuid])', org_a, br_1));
  assert e like '42501%', 'the desk created a coupon';
  update public.coupons set is_active = false;
  get diagnostics n = row_count;
  assert n = 0, 'the desk switched coupons off';
  select count(*) into n from public.coupon_redemptions;
  assert n > 0, 'the desk cannot see the uses at its branch';
  foreach got in array array[
    'insert into public.coupon_redemptions select * from public.coupon_redemptions',
    'update public.coupon_redemptions set released_at = null',
    'delete from public.coupon_redemptions',
    'truncate public.coupon_redemptions'] loop
    e := pg_temp.err(got);
    assert e like '42501%', format('the desk could %s: %s', got, e);
  end loop;
  e := pg_temp.err(format('select public.check_coupon(''ANY100'', %L, %L)', p_month, br_2));
  assert e like '42501%', 'the desk priced a sale at another branch';
  e := pg_temp.err(format('select * from public.eligible_coupons(%L, %L)', p_month, br_2));
  assert e like '42501%', 'the desk listed coupons at another branch';
  e := pg_temp.err(format('select * from public.coupon_quote(%L, ''ANY100'', %L, %L, null)', org_a, p_month, br_1));
  assert e like '42501%', 'the quote is open to the desk';

  -- Without "take payments" there is nothing to price.
  execute 'reset role';
  delete from public.staff_role_permissions rp using public.staff s
   where s.id = st_desk and rp.role_id = s.role_id and rp.permission_key = 'payments.collect';
  perform pg_temp.act_as(org_a, st_desk, 'front_desk', array[br_1]);
  e := pg_temp.err(format('select public.check_coupon(''ANY100'', %L, %L)', p_month, br_1));
  assert e like '42501%', 'a role without payments.collect checked a code';
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  insert into public.staff_role_permissions (role_id, permission_key)
  select role_id, 'payments.collect' from public.staff where id = st_desk;

  perform pg_temp.act_as(org_a, st_tr, 'trainer', array[br_1]);
  foreach got in array array[
    format('select public.check_coupon(''ANY100'', %L, %L)', p_month, br_1),
    format('select * from public.eligible_coupons(%L, %L)', p_month, br_1),
    format('select public.claim_coupon(''ANY100'', %L, %L, %L)', p_month, br_1, m_1),
    format('select public.renew_membership(%L, %L, %L, p_coupon_code => ''ANY100'')', m_1, p_month, br_1)] loop
    e := pg_temp.err(got);
    assert e like '42501%', format('a trainer ran %s: %s', got, e);
  end loop;
  select (select count(*) from public.coupons) + (select count(*) from public.coupon_redemptions)
       + (select count(*) from public.coupon_discount_report()) into n;
  assert n = 0, 'a trainer read coupons, uses or the report';

  ------------------------------------------------------- a manager's branches
  perform pg_temp.act_as(org_a, st_mgr, 'manager', array[br_1]);
  select count(*) into n from public.coupons;
  assert n = 19, format('the manager sees %s coupons, expected all 19', n);
  foreach got in array array[
    'array[]::uuid[]', format('array[%L::uuid]', br_2), format('array[%L::uuid, %L::uuid]', br_1, br_2)] loop
    e := pg_temp.err(format(
      'insert into public.coupons (org_id, code, name, kind, amount_paisa, branch_ids) values (%L, ''MGRX'', ''x'', ''fixed'', 10000, %s)', org_a, got));
    assert e like '42501%', format('a manager created a coupon for %s', got);
  end loop;
  insert into public.coupons (org_id, code, name, kind, amount_paisa, branch_ids)
  values (org_a, 'MGRONE', 'Branch one', 'fixed', 10000, array[br_1]) returning id into c_mgr;
  e := pg_temp.err(format('update public.coupons set branch_ids = ''{}'' where id = %L', c_mgr));
  assert e like '42501%', 'a manager widened a coupon to every branch';
  update public.coupons set name = 'Mine' where id = c_mgr;
  get diagnostics n = row_count;
  assert n = 1, 'a manager cannot edit a coupon of their branch';
  update public.coupons set is_active = false where code in ('ANY100', 'TWOONLY');
  get diagnostics n = row_count;
  assert n = 0, 'a manager changed a coupon outside their branches';
  delete from public.coupons where code in ('GONE', 'TWOONLY');
  get diagnostics n = row_count;
  assert n = 0, 'a manager deleted a coupon outside their branches';
  delete from public.coupons where id = c_mgr;
  get diagnostics n = row_count;
  assert n = 1, 'a manager cannot delete an unused coupon of their branch';
  -- Unpaid, so the staff row can be deleted below.
  perform public.renew_membership(m_live, p_month, br_1, p_coupon_code => 'TENCAP');

  -------------------------------------------------- once used, the offer locks
  perform pg_temp.act_as(org_a, st_own, 'owner');
  select id into c_id from public.coupons where code = 'COMEBACK500';
  foreach got in array array[
    'code = ''OTHER''', 'kind = ''percent'', amount_paisa = null, percent = 5', 'amount_paisa = 60000',
    'audience = ''anyone'', expired_min_days = null', 'expired_min_days = 30', 'expired_max_days = 90',
    format('plan_ids = array[%L::uuid]', p_month), 'min_duration_days = 31', 'min_duration_days = null',
    format('branch_ids = array[%L::uuid]', br_1), 'min_price_paisa = null'] loop
    e := pg_temp.err(format('update public.coupons set %s where id = %L', got, c_id));
    assert e = '23514 This coupon has been used. Duplicate it to change the offer.',
      format('a used coupon took "%s": %s', got, e);
  end loop;
  -- These stay open, also when the form sends the locked values back unchanged.
  update public.coupons
     set name = 'Win back', ends_on = t + 30, max_uses = 1, max_uses_per_member = 2,
         is_active = true, code = 'comeback500', plan_ids = '{}'
   where id = c_id;
  select * into r from public.coupon_overview where id = c_id;
  assert r.name = 'Win back' and r.state = 'used_up' and r.uses = 1 and r.ever_used
     and r.discount_given_paisa = 50000 and r.collected_paisa = 150000,
    format('the overview says %s', to_jsonb(r));
  update public.coupons set created_by = st_mgr, created_at = now() - interval '9 days', org_id = org_b
   where id = c_id;
  select * into r from public.coupons where id = c_id;
  assert r.created_by = st_own and r.org_id = org_a and r.created_at = now(),
    'who, where or when was rewritten';
  e := pg_temp.err(format('delete from public.coupons where id = %L', c_id));
  assert e like '23503 This coupon has been used%', format('deleting a used coupon gave %s', e);

  -- Given back is still used.
  sale := public.renew_membership(m_none, p_month, br_1, p_coupon_code => 'LASTDAY');
  perform public.cancel_membership((sale ->> 'membership_id')::uuid, 'test');
  select * into r from public.coupon_overview where code = 'LASTDAY';
  assert r.uses = 0 and r.ever_used and r.discount_given_paisa = 0 and r.collected_paisa = 0
     and r.state = 'on', 'a use given back is still counted';
  e := pg_temp.err('update public.coupons set amount_paisa = 100 where code = ''LASTDAY''');
  assert e like '23514 This coupon has been used%', 'a use given back unlocked the offer';

  -- Unused: anything goes, and it can be deleted.
  update public.coupons set amount_paisa = 30000 where code = 'FUTURE';
  delete from public.coupons where code = 'GONE';
  get diagnostics n = row_count;
  assert n = 1, 'an unused coupon cannot be deleted';

  update public.coupons set is_active = false where code = 'TWICE';
  assert pg_temp.ask('TWICE', p_month, br_1, m_60) = 'Switched off', 'off is not off';
  for bad in select * from (values ('FUTURE', 'scheduled'), ('TWICE', 'off'), ('TWOUSES', 'used_up'),
                                   ('ANY100', 'on')) as v(code, state) loop
    select state into got from public.coupon_overview where code = bad.code;
    assert got = bad.state, format('%s is %s, expected %s', bad.code, got, bad.state);
  end loop;
  update public.coupons set starts_on = t - 3, ends_on = t - 1 where code = 'TWOUSES';
  select state into got from public.coupon_overview where code = 'TWOUSES';
  assert got = 'ended', 'ended does not come before used up';
  assert pg_temp.ask('TWOONLY', p_month, br_2, m_1) = 'ok 20000', 'the right branch is refused';

  ----------------------------------------------------------------- the report
  select * into r from public.coupon_discount_report(array[br_1], t, t) x where x.code = 'COMEBACK500';
  assert r.uses = 1 and r.discount_paisa = 50000, format('the report says %s', to_jsonb(r));
  -- No more than the line it explains, and not the look-alike typed discounts.
  assert (select sum(x.discount_paisa) from public.coupon_discount_report() x)
         < (select sum(d.discount_paisa) from public.discount_report() d where d.reason = 'other'),
    'the coupon rows and the ''other'' line do not agree';
  assert not exists (select 1 from public.coupon_discount_report() x where x.code = 'ANY100'),
    'a typed discount passed for a coupon';
  assert not exists (select 1 from public.coupon_discount_report(array[br_2])), 'the branch filter leaks';
  assert not exists (select 1 from public.coupon_discount_report(null, t - 9, t - 1)), 'the dates leak';

  -- Re-priced for another reason: no longer the coupon's. The use keeps its amount.
  sale := public.renew_membership(m_30, p_month, br_1, p_coupon_code => 'BIG9999');
  sale := public.renew_membership(m_30, p_month, br_1, p_coupon_code => 'ANY100');
  assert exists (select 1 from public.coupon_discount_report() x where x.code = 'ANY100'), 'missing sale';
  perform public.adjust_membership_discount(
    (sale ->> 'membership_id')::uuid, 30000, 'festival', 'agreed with the member');
  assert not exists (select 1 from public.coupon_discount_report() x where x.code = 'ANY100'),
    'a re-priced sale is still the coupon''s';
  assert (select discount_paisa from public.coupon_redemptions
          where membership_id = (sale ->> 'membership_id')::uuid) = 10000, 'the use changed its amount';

  -- Naming another gym's branch gets an owner nowhere: has_branch_access alone
  -- says yes to any id.
  foreach got in array array[
    format('select public.check_coupon(''ANY100'', %L, %L)', p_month, br_b),
    format('select public.check_coupon(''ANY100'', %L, %L)', p_b, br_1),
    format('select public.check_coupon(''ANY100'', %L, %L, %L)', p_month, br_1, m_b),
    format('select * from public.eligible_coupons(%L, %L, %L)', p_month, br_1, m_b),
    format('select public.claim_coupon(''ANY100'', %L, %L, %L)', p_month, br_1, m_b)] loop
    assert pg_temp.err(got) is not null, format('another gym''s id was accepted: %s', got);
  end loop;

  -------------------------------------------------------------- the other gym
  perform pg_temp.act_as(org_b, st_b, 'owner');
  select (select count(*) from public.coupons) + (select count(*) from public.coupon_redemptions)
       + (select count(*) from public.coupon_overview) + (select count(*) from public.coupon_discount_report())
    into n;
  assert n = 0, 'org B reads org A''s coupons';
  assert pg_temp.ask('ANY100', p_b, br_b, m_b) = 'No coupon with that code', 'org B spent org A''s coupon';
  e := pg_temp.err(format('select public.renew_membership(%L, %L, %L, p_coupon_code => ''ANY100'')', m_b, p_b, br_b));
  assert e = '23514 Coupon: No coupon with that code', 'org B sold with org A''s coupon';
  assert not exists (select 1 from public.eligible_coupons(p_b, br_b, m_b)), 'org B is offered org A''s';
  e := pg_temp.err(format('select public.check_coupon(''ANY100'', %L, %L)', p_month, br_1));
  assert e like '42501%', 'org B priced a sale at org A';
  update public.coupons set is_active = false where id = c_id;
  get diagnostics n = row_count;
  assert n = 0, 'org B switched off org A''s coupon';
  delete from public.coupons where id = c_id;
  get diagnostics n = row_count;
  assert n = 0, 'org B deleted org A''s coupon';
  e := pg_temp.err(format(
    'insert into public.coupons (org_id, code, name, kind, amount_paisa) values (%L, ''PLANT'', ''x'', ''fixed'', 10000)', org_a));
  assert e like '42501%', 'org B planted a coupon in org A';
  -- The same code is free in another gym.
  insert into public.coupons (org_id, code, name, kind, amount_paisa)
  values (org_b, 'ANY100', 'Ours', 'fixed', 30000) returning id into c_b;
  assert pg_temp.ask('ANY100', p_b, br_b, m_b) = 'ok 30000', 'org B got org A''s amount';

  --------------------------------------------- a use never changes, bar one way
  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);
  select id into c_b from public.coupon_redemptions where released_at is not null limit 1;
  foreach got in array array['released_at = null', 'discount_paisa = 100', 'code = ''X''', 'coupon_id = gen_random_uuid()'] loop
    e := pg_temp.err(format('update public.coupon_redemptions set %s where id = %L', got, c_b));
    assert e like '42501%', format('a use took "%s": %s', got, e);
  end loop;
  e := pg_temp.err(format('delete from public.coupon_redemptions where id = %L', c_b));
  assert e like '42501%', 'a use was deleted on its own';
  select count(*) into n from public.audit_log
   where org_id = org_a and entity in ('coupons', 'coupon_redemptions');
  assert n > 25, format('only %s audit rows', n);

  ------------------------------------------------------------ grants and shape
  assert not has_table_privilege('anon', 'public.coupons', 'select, insert, update, delete')
     and not has_table_privilege('anon', 'public.coupon_redemptions', 'select')
     and not has_table_privilege('anon', 'public.coupon_overview', 'select'),
    'a signed-out caller can reach the tables';
  assert not has_table_privilege('authenticated', 'public.coupon_redemptions', 'insert, update, delete, truncate')
     and not has_table_privilege('authenticated', 'public.coupons', 'truncate'),
    'the app can write uses, or truncate';
  for r in
    select p.oid::regprocedure as sig, p.proname as fn from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and (p.proname like '%coupon%' or p.proname in ('renew_membership', 'register_member'))
  loop
    assert not has_function_privilege('anon', r.sig, 'execute'), format('anon can run %s', r.sig);
    if r.fn in ('coupon_quote', 'assert_coupon_sale', 'guard_coupon', 'guard_coupon_redemption',
                'release_coupon_on_cancel', 'guard_cancelled_coupon_sale') then
      assert not has_function_privilege('authenticated', r.sig, 'execute')
         and not has_function_privilege('service_role', r.sig, 'execute'), format('%s is open', r.sig);
    else
      assert has_function_privilege('authenticated', r.sig, 'execute'), format('%s is closed', r.sig);
    end if;
  end loop;
  for bad in select * from (values ('renew_membership', 13), ('register_member', 22)) as v(fn, args) loop
    select count(*) into n from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = bad.fn;
    assert n = 1, format('%s versions of %s', n, bad.fn);
    select p.pronargs into n from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = bad.fn;
    assert n = bad.args, format('%s takes %s arguments', bad.fn, n);
  end loop;

  select string_agg(sr.base_role::text, ',' order by sr.base_role) into got
  from public.staff_role_permissions rp join public.staff_roles sr on sr.id = rp.role_id
  where sr.org_id = org_a and rp.permission_key = 'coupons.manage';
  assert got = 'owner,manager', format('a new gym gave coupons.manage to %s', got);

  ------------------------------------------------------------------ teardown
  -- A member deleted for good takes their uses along; the coupon stays.
  delete from public.members where id = m_31;
  assert not exists (select 1 from public.coupon_redemptions where member_id = m_31), 'a use outlived its member';
  -- The staff row goes, the record stays.
  delete from public.staff where id = st_mgr;
  assert exists (select 1 from public.coupon_redemptions
                 where member_id = m_live and code = 'TENCAP' and redeemed_by is null),
    'deleting staff did not clear who used it';
  delete from public.orgs where id in (org_a, org_b);
  assert not exists (select 1 from public.coupons where org_id in (org_a, org_b)), 'a coupon outlived its gym';

  raise notice 'coupons.sql: all assertions passed';
end $$;
