-- Staff roles & permissions (2026-12-10).
--
-- Every role -- the four built-in ones and any custom role an owner makes --
-- sits on one of the four base roles (public.staff_role). The base role stays
-- the ceiling: RLS and the JWT keep checking it, and a role can only carry a
-- permission whose allowed_roles include its base role. Permissions narrow
-- access inside that ceiling; they never widen it.
--
-- staff.role_id points at the role; staff.role is kept equal to that role's
-- base_role by a trigger, so nothing that reads staff.role changes.

-- 1. The catalogue -------------------------------------------------------------

create table public.permissions (
  key           text primary key,
  grp           text not null,
  label         text not null,
  description   text,
  sort          integer not null default 0,
  -- The ceiling AND the default: a built-in role starts with exactly the keys
  -- its base role is allowed, so day one behaves as the fixed roles did.
  allowed_roles public.staff_role[] not null
);

alter table public.permissions enable row level security;

create policy "staff read the permission catalogue"
  on public.permissions for select to authenticated
  using (public.jwt_is_staff());

insert into public.permissions (key, grp, label, sort, allowed_roles) values
  -- Check-in & visitors
  ('checkin.view',            'Check-in & visitors', 'Open the check-in screen',              10, '{owner,manager,front_desk,trainer}'),
  ('checkin.use',             'Check-in & visitors', 'Check members in and out',              20, '{owner,manager,front_desk}'),
  ('visitors.view',           'Check-in & visitors', 'See visitors and visit requests',       30, '{owner,manager,front_desk,trainer}'),
  ('visitors.manage',         'Check-in & visitors', 'Mark visitors arrived and message them',40, '{owner,manager,front_desk}'),
  -- Members
  ('members.view',            'Members', 'See members and their records',                    100, '{owner,manager,front_desk}'),
  ('members.edit',            'Members', 'Add, edit, archive and restore members',           110, '{owner,manager,front_desk}'),
  ('members.delete',          'Members', 'Delete members permanently',                       120, '{owner}'),
  ('members.message',         'Members', 'Send messages to members',                         130, '{owner,manager,front_desk}'),
  ('members.pin',             'Members', 'Reset member app PINs',                            140, '{owner,manager,front_desk}'),
  ('members.app_invite',      'Members', 'Invite a member to the app',                       150, '{owner,manager,front_desk}'),
  ('members.app_invite_bulk', 'Members', 'Invite members to the app in bulk',                160, '{owner,manager}'),
  -- Money
  ('payments.view',           'Payments & memberships', 'See payments',                      200, '{owner,manager,front_desk}'),
  ('payments.collect',        'Payments & memberships', 'Renew memberships and take payments',210, '{owner,manager,front_desk}'),
  ('payments.refund',         'Payments & memberships', 'Refund payments',                   220, '{owner,manager,front_desk}'),
  ('payments.reverse',        'Payments & memberships', 'Reverse payments',                  230, '{owner,manager}'),
  ('memberships.freeze',      'Payments & memberships', 'Freeze and unfreeze memberships',   240, '{owner,manager,front_desk}'),
  ('memberships.cancel',      'Payments & memberships', 'Cancel memberships',                250, '{owner,manager,front_desk}'),
  ('memberships.adjust',      'Payments & memberships', 'Adjust membership dates and discounts', 260, '{owner,manager}'),
  -- Cards
  ('cards.view',              'Cards', 'Card stock, link and assign cards',                  300, '{owner,manager,front_desk}'),
  ('cards.numbering',         'Cards', 'Create card number ranges',                          310, '{owner,manager}'),
  ('cards.designer',          'Cards', 'Card designer and print files',                      320, '{owner,manager}'),
  -- Classes & plans
  ('classes.view',            'Classes & plans', 'See the class timetable',                  400, '{owner,manager,front_desk,trainer}'),
  ('classes.book',            'Classes & plans', 'Book members into classes',                410, '{owner,manager,front_desk}'),
  ('classes.manage',          'Classes & plans', 'Create, edit and reschedule classes',      420, '{owner,manager}'),
  ('pt.view',                 'Classes & plans', 'PT sessions',                              430, '{owner,manager,front_desk,trainer}'),
  ('trainer_sessions.view',   'Classes & plans', 'My sessions (trainer view)',               440, '{owner,manager,trainer}'),
  ('plans.create',            'Classes & plans', 'Create membership plans',                  450, '{owner,manager,front_desk}'),
  ('plans.manage',            'Classes & plans', 'See, edit and retire plans',               460, '{owner,manager}'),
  -- Reports
  ('reports.view',            'Reports', 'Reports and CSV exports',                          500, '{owner,manager}'),
  -- Messaging
  ('announcements.send',      'Messaging', 'Send announcements',                             600, '{owner,manager,front_desk}'),
  ('notifications.view',      'Messaging', 'Notification log and retries',                   610, '{owner,manager}'),
  ('phone.view',              'Messaging', 'Read the gym phone inbox and calls',             620, '{owner,manager}'),
  ('phone.send',              'Messaging', 'Send SMS and manage the gym phone',              630, '{owner}'),
  -- Team
  ('staff.view',              'Team', 'See staff',                                           700, '{owner,manager}'),
  ('staff.edit',              'Team', 'Invite and edit staff, assign roles',                 710, '{owner,manager}'),
  ('roles.manage',            'Team', 'Create and edit roles and permissions',               720, '{owner}'),
  -- Settings
  ('branches.manage',         'Settings', 'Branches',                                        800, '{owner}'),
  ('settings.general',        'Settings', 'Gym profile and general settings',                810, '{owner}'),
  ('settings.fees',           'Settings', 'Fees',                                            820, '{owner}'),
  ('settings.notifications',  'Settings', 'Notification settings and SMS modem',             830, '{owner}'),
  ('settings.schedule',       'Settings', 'Gym schedule',                                    840, '{owner,manager}'),
  ('settings.devices',        'Settings', 'Door readers and devices',                        850, '{owner,manager}');

-- 2. Roles ---------------------------------------------------------------------

create table public.staff_roles (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  description text check (description is null or length(description) <= 200),
  color       text not null default 'slate' check (color ~ '^[a-z]{3,12}$'),
  base_role   public.staff_role not null,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, name),
  unique (id, org_id)
);

-- One built-in role per base role per org.
create unique index staff_roles_one_system_per_base
  on public.staff_roles (org_id, base_role) where is_system;

create table public.staff_role_permissions (
  role_id        uuid not null references public.staff_roles(id) on delete cascade,
  permission_key text not null references public.permissions(key) on delete cascade,
  primary key (role_id, permission_key)
);

create index staff_role_permissions_key_idx on public.staff_role_permissions (permission_key);

alter table public.staff add column role_id uuid references public.staff_roles(id) on delete set null;
create index staff_role_id_idx on public.staff (role_id);

create trigger staff_roles_set_updated_at
  before update on public.staff_roles
  for each row execute function public.set_updated_at();

create trigger staff_roles_audit
  after insert or delete or update on public.staff_roles
  for each row execute function public.audit_row();

-- 3. Invariants ----------------------------------------------------------------

-- A built-in role keeps its name and base role, and cannot be deleted; a
-- role's base role never changes (people on it would silently change rank).
create or replace function public.guard_staff_role_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system and current_setting('app.allow_system_role_delete', true) is distinct from 'on' then
      raise exception 'Built-in roles cannot be deleted.' using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.base_role is distinct from old.base_role then
      raise exception 'A role''s base role cannot change. Make a new role instead.'
        using errcode = 'check_violation';
    end if;
    if new.org_id is distinct from old.org_id or new.is_system is distinct from old.is_system then
      raise exception 'A role cannot move between gyms or change kind.' using errcode = 'check_violation';
    end if;
    if old.is_system and new.name is distinct from old.name then
      raise exception 'Built-in roles keep their name.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

create trigger guard_staff_role_row
  before update or delete on public.staff_roles
  for each row execute function public.guard_staff_role_row();

-- A role can only carry permissions its base role is allowed.
create or replace function public.guard_staff_role_permission()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_base public.staff_role;
begin
  select r.base_role into v_base from public.staff_roles r where r.id = new.role_id;
  if not exists (
    select 1 from public.permissions p
    where p.key = new.permission_key and v_base = any (p.allowed_roles)
  ) then
    raise exception 'The permission % is not available to a role based on %.', new.permission_key, v_base
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger guard_staff_role_permission
  before insert or update on public.staff_role_permissions
  for each row execute function public.guard_staff_role_permission();

-- 4. Seeding -------------------------------------------------------------------

create or replace function public.seed_system_staff_roles(_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.staff_roles (org_id, name, description, color, base_role, is_system)
  values
    (_org, 'Owner',          'Runs the gym. Always keeps access to the team and roles.', 'red',    'owner',      true),
    (_org, 'Branch manager', 'Runs a branch day to day.',                                 'blue',   'manager',    true),
    (_org, 'Front desk',     'Members, payments and check-in at the desk.',               'green',  'front_desk', true),
    (_org, 'Trainer',        'Classes, PT and the check-in screen.',                       'orange', 'trainer',    true)
  on conflict do nothing;

  insert into public.staff_role_permissions (role_id, permission_key)
  select r.id, p.key
  from public.staff_roles r
  join public.permissions p on r.base_role = any (p.allowed_roles)
  where r.org_id = _org and r.is_system
  on conflict do nothing;
end $$;

revoke execute on function public.seed_system_staff_roles(uuid) from public, anon, authenticated;

create or replace function public.orgs_seed_staff_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.seed_system_staff_roles(new.id);
  return new;
end $$;

revoke execute on function public.orgs_seed_staff_roles() from public, anon, authenticated;

create trigger orgs_seed_staff_roles
  after insert on public.orgs
  for each row execute function public.orgs_seed_staff_roles();

-- 5. Keeping staff.role and staff.role_id together -----------------------------
--
-- Named a_* so it fires before guard_staff_assignment and friends (BEFORE
-- triggers fire in name order): they then judge the derived staff.role.

create or replace function public.a_staff_sync_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.staff_roles%rowtype;
begin
  if tg_op = 'UPDATE' and new.role_id is distinct from old.role_id and new.role_id is not null then
    -- Picking a role is a staff.edit decision, and never one you make for yourself.
    if public.jwt_staff_id() is not null then
      if new.id = public.jwt_staff_id() then
        raise exception 'You cannot change your own role.' using errcode = 'check_violation';
      end if;
      if not public.has_permission('staff.edit') then
        raise exception 'You do not have permission to assign roles.' using errcode = 'insufficient_privilege';
      end if;
    end if;
  end if;

  if new.role_id is not null
     and (tg_op = 'INSERT' or new.role_id is distinct from old.role_id) then
    select * into v_role from public.staff_roles r where r.id = new.role_id;
    if v_role.org_id is distinct from new.org_id then
      raise exception 'That role belongs to another gym.' using errcode = 'check_violation';
    end if;
    new.role := v_role.base_role;
  elsif new.role_id is null
     or (tg_op = 'UPDATE' and new.role is distinct from old.role) then
    -- No role picked, or the base role was changed directly: fall back to the
    -- built-in role for that base role.
    select r.id into new.role_id
    from public.staff_roles r
    where r.org_id = new.org_id and r.base_role = new.role and r.is_system;
  end if;

  return new;
end $$;

revoke execute on function public.a_staff_sync_role() from public, anon, authenticated;

-- 6. Resolution ----------------------------------------------------------------

-- The signed-in staff member's permission keys. Read live from the tables, so
-- an edit to a role applies on the next request, no token refresh needed.
create or replace function public.get_my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select s.role, s.org_id,
           coalesce(
             s.role_id,
             (select r.id from public.staff_roles r
              where r.org_id = s.org_id and r.base_role = s.role and r.is_system)
           ) as role_id
    from public.staff s
    where s.id = public.jwt_staff_id()
      and s.org_id = public.jwt_org_id()
      and s.status = 'active'::public.staff_status
  )
  select coalesce(array_agg(distinct p.key order by p.key), '{}')
  from me
  join public.permissions p on me.role = any (p.allowed_roles)
  where exists (
          select 1 from public.staff_role_permissions rp
          where rp.role_id = me.role_id and rp.permission_key = p.key
        )
     -- An owner can never lock the gym out of its own team screen.
     or (me.role = 'owner'::public.staff_role and p.key in ('staff.view', 'staff.edit', 'roles.manage'));
$$;

create or replace function public.has_permission(_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select _key = any (public.get_my_permissions());
$$;

revoke execute on function public.get_my_permissions() from public, anon;
revoke execute on function public.has_permission(text) from public, anon;
grant execute on function public.get_my_permissions() to authenticated;
grant execute on function public.has_permission(text) to authenticated;

-- 7. Backfill + triggers on staff -----------------------------------------------

select public.seed_system_staff_roles(o.id) from public.orgs o;

update public.staff s
set role_id = r.id
from public.staff_roles r
where r.org_id = s.org_id and r.base_role = s.role and r.is_system and s.role_id is null;

create trigger a_staff_sync_role
  before insert or update of role, role_id on public.staff
  for each row execute function public.a_staff_sync_role();

-- guard_staff_assignment must also see a role_id-only update (the sync
-- trigger turns it into a role change).
drop trigger guard_staff_assignment on public.staff;
create trigger guard_staff_assignment
  before update of role, role_id, branch_ids, status on public.staff
  for each row execute function public.guard_staff_assignment();

-- 8. RLS -----------------------------------------------------------------------

alter table public.staff_roles enable row level security;
alter table public.staff_role_permissions enable row level security;

create policy "staff read their gym's roles"
  on public.staff_roles for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff());

create policy "role managers add roles"
  on public.staff_roles for insert to authenticated
  with check (public.is_org_member(org_id) and not is_system and public.has_permission('roles.manage'));

create policy "role managers edit roles"
  on public.staff_roles for update to authenticated
  using (public.is_org_member(org_id) and public.has_permission('roles.manage'))
  with check (public.is_org_member(org_id) and public.has_permission('roles.manage'));

create policy "role managers delete custom roles"
  on public.staff_roles for delete to authenticated
  using (public.is_org_member(org_id) and not is_system and public.has_permission('roles.manage'));

create policy "staff read their gym's role permissions"
  on public.staff_role_permissions for select to authenticated
  using (exists (
    select 1 from public.staff_roles r
    where r.id = role_id and public.is_org_member(r.org_id) and public.jwt_is_staff()
  ));

create policy "role managers grant permissions"
  on public.staff_role_permissions for insert to authenticated
  with check (public.has_permission('roles.manage') and exists (
    select 1 from public.staff_roles r where r.id = role_id and public.is_org_member(r.org_id)
  ));

create policy "role managers revoke permissions"
  on public.staff_role_permissions for delete to authenticated
  using (public.has_permission('roles.manage') and exists (
    select 1 from public.staff_roles r where r.id = role_id and public.is_org_member(r.org_id)
  ));

grant select on public.permissions to authenticated;
grant select, insert, update, delete on public.staff_roles to authenticated;
grant select, insert, delete on public.staff_role_permissions to authenticated;

-- 9. RPCs ----------------------------------------------------------------------

-- Create or update a role and replace its permission set in one go.
-- _id null = create. Keys outside the base role's ceiling are refused by the
-- guard trigger; the owner-pinned keys are added back for owner-based roles.
create or replace function public.save_staff_role(
  _id uuid,
  _name text,
  _description text,
  _color text,
  _base_role public.staff_role,
  _permission_keys text[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := _id;
  v_org uuid := public.jwt_org_id();
begin
  if not public.has_permission('roles.manage') then
    raise exception 'You do not have permission to manage roles.' using errcode = '42501';
  end if;

  if v_id is null then
    insert into public.staff_roles (org_id, name, description, color, base_role)
    values (v_org, btrim(_name), nullif(btrim(coalesce(_description, '')), ''), _color, _base_role)
    returning id into v_id;
  else
    update public.staff_roles r
    set name = case when r.is_system then r.name else btrim(_name) end,
        description = nullif(btrim(coalesce(_description, '')), ''),
        color = _color
    where r.id = v_id and r.org_id = v_org;
    if not found then
      raise exception 'Role not found.' using errcode = 'no_data_found';
    end if;
    delete from public.staff_role_permissions where role_id = v_id;
  end if;

  insert into public.staff_role_permissions (role_id, permission_key)
  select v_id, k
  from (
    select unnest(coalesce(_permission_keys, '{}')) as k
    union
    select unnest(array['staff.view', 'staff.edit', 'roles.manage'])
    where (select base_role from public.staff_roles where id = v_id) = 'owner'
  ) keys
  on conflict do nothing;

  return v_id;
end $$;

revoke execute on function public.save_staff_role(uuid, text, text, text, public.staff_role, text[]) from public, anon;
grant execute on function public.save_staff_role(uuid, text, text, text, public.staff_role, text[]) to authenticated;
