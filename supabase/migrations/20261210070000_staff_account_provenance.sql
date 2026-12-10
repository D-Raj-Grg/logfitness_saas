-- staff.account_link: HOW a staff row came to be linked to its auth user.
--
-- The hole this closes ("adopt then reset"). staff.email is writable by a
-- manager on every row they cover, and link_staff_account_by_email adopts ANY
-- existing auth user whose email matches and who has no staff row. So:
--
--   1. a manager sets a covered front-desk row's email to the email of an auth
--      user nobody has linked to staff (a member app login, a stray sign-up);
--   2. "Reset password" adopts that user (the row is now linked to them);
--   3. a second "Reset password" passes the account check -- the email matches
--      and no other staff or member row references the user -- and WRITES a
--      password the manager chose. The manager now signs in as that person.
--
-- The account check (lib/staff-account.ts, Edge Function staff-password-reset)
-- can't tell step 3 from a legitimate reset: it only sees "linked, email
-- matches, exclusive". What it needs is PROVENANCE, and only the database can
-- vouch for it, because every writer of auth_user_id is a SECURITY DEFINER
-- function (migration 20261210060000 made sure of that).
--
--   account_link   meaning                                      password write?
--   'self'         the account holder linked themselves:        yes
--                  link_staff_account claimed an invitation
--                  for an account CREATED AFTER the email was
--                  put on the row (see below), or
--                  create_org_with_owner founded the org
--   'created'      the console / Edge Function created the     yes
--                  account itself during a password reset,
--                  for this very row, and it has never been
--                  anyone else's
--   'adopted'      link_staff_account_by_email attached a       NO -- a reset
--                  PRE-EXISTING auth user to the row on a       sends a password
--                  manager's say-so, or link_staff_account      reset EMAIL
--                  claimed an invitation for an account that
--                  already existed when the email was put on
--                  the row
--   null           not linked (or unknown)                      NO
--
-- "Claimed an invitation" is not consent by itself. /auth/link calls
-- link_staff_account() for ANY signed-in console user without a staff row, so a
-- manager could invite (or retarget an unlinked row to) the email of a
-- pre-existing login -- abandoned onboarding, an ex-colleague whose row was
-- deleted -- and the next time that person opened the console the claim would be
-- labelled 'self' and the manager could reset their password. So link_staff_account
-- labels the claim 'self' only when the auth user was created AFTER the email was
-- put on the row, i.e. the person signed up in answer to the invitation; an older
-- account is linked as 'adopted' (reset email only). The clock is the new
-- staff.email_attached_at, set by the database on insert and whenever the email
-- changes. It is NOT staff.invited_at / created_at: managers can write those
-- (they are in the authenticated grant list), so they would let a manager
-- back-date a row and turn an adoption into a 'self'.
--
-- Member logins are never adopted as staff. link_staff_account_by_email refuses
-- an auth user that a member row references, and any staff email ending in
-- @members.invalid (the synthetic logins the members' app mints), including
-- before such a login exists: pre-creating one under that address would make the
-- member's own PIN login fail.
--
-- Not client-writable. The table-level INSERT/UPDATE grants on public.staff were
-- revoked in 20261210060000 and only an explicit column list was granted back,
-- so a column added now has NO insert/update grant for anon or authenticated;
-- the DO block at the end asserts it. Only the SECURITY DEFINER writers below
-- and the service role (which marks 'created') write it. Do NOT add
-- account_link or email_attached_at to the authenticated grant list.
--
-- Backfill (existing linked rows). Provenance of old links can't be known for
-- sure, so each row gets the safest label the data supports:
--   * the account has signed in            -> 'self'    (a real, in-use login;
--                                                          this is what an
--                                                          invited person or a
--                                                          founder looks like)
--   * never signed in, auth user created
--     at/after the staff row               -> 'created' (the console "Create
--                                                          account" flow: the
--                                                          user is made seconds
--                                                          after the row exists)
--   * never signed in, auth user older
--     than the staff row                   -> 'adopted' (a pre-existing account
--                                                          attached afterwards;
--                                                          recovery email only)
-- Production on 2026-12-10: 11 linked rows -> 8 'self', 3 'created', 0 'adopted'.
-- The residual assumption: a row that was ALREADY adopted-by-attack and whose
-- victim had signed in would be labelled 'self'. No such row exists today (no
-- auth user is unreferenced by staff/members), so the assumption holds now.
--
-- Email of a linked row is frozen for everyone but its holder. Clearing the link
-- on an email change would silently log the person out of the staff app (and let
-- a manager do that to a covered colleague), so a linked row's email can't be
-- edited by anyone signed in except the account holder; unlinked rows (invite
-- typos) stay editable. The service role and SECURITY DEFINER code are not
-- signed-in users and are unaffected. A holder changing their own staff email
-- keeps their login; the account check's email comparison then refuses password
-- resets of that row until the two match again, which is the safe direction.
--
-- Also here: link_staff_account / link_staff_account_by_email /
-- create_org_with_owner are recreated to set the column. Their bodies are the
-- live definitions plus the account_link assignments (create_org_with_owner
-- existed in production only and is now in the repo). Their ACLs are restated:
-- no public/anon, authenticated and service_role may call them.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the Edge Function version
-- that selects account_link (until then it would fail every reset with 500).
--
-- Test: supabase/tests/staff_account_provenance.sql

-- 1. the column ---------------------------------------------------------------------
alter table public.staff
  add column account_link text
  constraint staff_account_link_check
  check (account_link is null or account_link in ('self', 'created', 'adopted'));

-- When the CURRENT email was put on this row: insert, or the last change of the
-- email (case and padding ignored). Server-maintained (default now() + the guard
-- trigger below); not client-writable. Existing rows get the migration time,
-- which errs on the safe side: anyone who already has an account when this ships
-- is linked as 'adopted' through an old invitation, not 'self'.
alter table public.staff
  add column email_attached_at timestamptz not null default now();

comment on column public.staff.email_attached_at is
  'When the current email was put on this row (insert or last change of the email). Server-maintained, not client-writable. link_staff_account labels a claimed invitation self only for an auth user created after this moment.';

comment on column public.staff.account_link is
  'How auth_user_id came to be linked: self (the account holder linked themselves), created (the password-reset flow created the account for this row), adopted (an owner/manager attached a pre-existing auth user by email). Password writes are allowed only for self/created; adopted rows get a reset email. Null when not linked or unknown. Not client-writable: set by link_staff_account, link_staff_account_by_email, create_org_with_owner and (created) the service role.';

-- 2. backfill (without audit noise or updated_at churn) -----------------------------
alter table public.staff disable trigger staff_audit;
alter table public.staff disable trigger staff_set_updated_at;

update public.staff s
set account_link = case
  when u.last_sign_in_at is not null then 'self'
  when u.created_at >= s.created_at then 'created'
  else 'adopted'
end
from auth.users u
where u.id = s.auth_user_id
  and s.account_link is null;

alter table public.staff enable trigger staff_audit;
alter table public.staff enable trigger staff_set_updated_at;

-- 3. the writers set it -------------------------------------------------------------

-- A signed-in person claims the invitation that was waiting for their email.
-- 'self' only when they signed up AFTER the email was put on the row (an answer
-- to the invitation); an account that already existed is 'adopted'. The
-- early return for an already-linked caller is left alone on purpose (it runs for
-- whoever is linked, so it must not be able to upgrade an 'adopted' row).
create or replace function public.link_staff_account()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_user_created timestamptz;
  v_staff_id uuid;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  select id into v_staff_id from public.staff where auth_user_id = v_user_id;
  if v_staff_id is not null then
    return v_staff_id;
  end if;

  select lower(email), created_at into v_email, v_user_created
  from auth.users where id = v_user_id;
  if v_email is null then
    raise exception 'Account has no email address' using errcode = 'check_violation';
  end if;

  -- Any unlinked row for this email is the invitation, whatever status a
  -- reactivate toggle may have left on it. A deactivated row stays that way:
  -- linking it only records who the account is, current_staff() still
  -- requires `active`.
  update public.staff
  set auth_user_id = v_user_id,
      account_link = case
        when v_user_created > email_attached_at then 'self'
        else 'adopted'
      end,
      status = case
        when status = 'inactive'::public.staff_status then status
        else 'active'::public.staff_status
      end,
      accepted_at = coalesce(accepted_at, now())
  where lower(email) = v_email
    and auth_user_id is null
  returning id into v_staff_id;

  if v_staff_id is null then
    raise exception 'No pending invitation for this email address'
      using errcode = 'no_data_found';
  end if;

  return v_staff_id;
end;
$$;

-- An owner / manager attaches the auth user that already exists for a staff
-- row's email. That auth user did not choose this row: 'adopted'. A member's
-- login is never attached (and nor is an @members.invalid address, before or
-- after such a login exists).
create or replace function public.link_staff_account_by_email(p_staff_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff%rowtype;
  v_user_id uuid;
begin
  if public.jwt_staff_role() not in ('owner'::public.staff_role, 'manager'::public.staff_role) then
    raise exception 'Only an owner or manager can link a staff account'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_staff
  from public.staff
  where id = p_staff_id
    and org_id = public.jwt_org_id();

  if v_staff.id is null then
    raise exception 'Staff member not found' using errcode = 'no_data_found';
  end if;

  if public.jwt_staff_role() = 'manager'::public.staff_role
     and v_staff.role not in ('front_desk'::public.staff_role, 'trainer'::public.staff_role) then
    raise exception 'A manager cannot link an owner or another manager'
      using errcode = 'insufficient_privilege';
  end if;

  if v_staff.auth_user_id is not null then
    return v_staff.auth_user_id;
  end if;

  if lower(btrim(v_staff.email)) like '%@members.invalid' then
    raise exception 'That email address cannot be used for a staff account.'
      using errcode = 'check_violation';
  end if;

  select id into v_user_id
  from auth.users
  where lower(email) = lower(v_staff.email)
  order by created_at
  limit 1;

  if v_user_id is null then
    return null;
  end if;

  if exists (select 1 from public.members where auth_user_id = v_user_id) then
    raise exception 'That email already signs in to the members'' app, so it cannot be linked as a staff login. Use a different email for this staff member.'
      using errcode = 'check_violation';
  end if;

  if exists (select 1 from public.staff where auth_user_id = v_user_id) then
    raise exception 'That email already signs in as staff somewhere else. They can link it themselves by signing in.'
      using errcode = 'check_violation';
  end if;

  update public.staff
  set auth_user_id = v_user_id,
      account_link = 'adopted',
      accepted_at = coalesce(accepted_at, now())
  where id = v_staff.id;

  return v_user_id;
end;
$$;

-- Onboarding: the signed-in founder becomes the first owner of a new org.
create or replace function public.create_org_with_owner(
  p_org_name text,
  p_branch_name text,
  p_owner_name text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_org_id uuid;
  v_slug text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  if exists (select 1 from public.staff where auth_user_id = v_user_id) then
    raise exception 'This account already belongs to an organization'
      using errcode = 'unique_violation';
  end if;

  select email into v_email from auth.users where id = v_user_id;

  if v_email is null then
    raise exception 'Account has no email address' using errcode = 'check_violation';
  end if;

  v_slug := regexp_replace(lower(btrim(p_org_name)), '[^a-z0-9]+', '-', 'g');
  v_slug := btrim(v_slug, '-');
  if v_slug = '' then
    v_slug := 'gym';
  end if;
  v_slug := left(v_slug, 40) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  insert into public.orgs (name, slug)
  values (btrim(p_org_name), v_slug)
  returning id into v_org_id;

  insert into public.branches (org_id, name)
  values (v_org_id, btrim(p_branch_name));

  insert into public.staff (
    org_id, auth_user_id, account_link, full_name, email, role, status, accepted_at
  )
  values (
    v_org_id,
    v_user_id,
    'self',
    btrim(p_owner_name),
    lower(v_email),
    'owner'::public.staff_role,
    'active'::public.staff_status,
    now()
  );

  return v_org_id;
end;
$$;

-- CREATE OR REPLACE keeps the existing ACLs; restate them so a fresh database
-- (supabase db reset) ends up the same as production.
revoke execute on function public.link_staff_account() from public, anon;
revoke execute on function public.link_staff_account_by_email(uuid) from public, anon;
revoke execute on function public.create_org_with_owner(text, text, text) from public, anon;
grant execute on function public.link_staff_account() to authenticated, service_role;
grant execute on function public.link_staff_account_by_email(uuid) to authenticated, service_role;
grant execute on function public.create_org_with_owner(text, text, text) to authenticated, service_role;

-- 4. a linked row's identity is not editable by anyone but its holder ----------------
create or replace function public.guard_staff_linked_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- No login, no provenance. Also covers auth.users deletion, whose
  -- ON DELETE SET NULL cascade nulls auth_user_id.
  if new.auth_user_id is null then
    new.account_link := null;
  end if;

  -- The clock link_staff_account judges an invitation by: restarted whenever the
  -- email changes, whoever changes it (case and padding are not a change).
  if lower(btrim(new.email)) is distinct from lower(btrim(old.email)) then
    new.email_attached_at := now();
  end if;

  -- Direct writes from a signed-in client (PostgREST runs as authenticated /
  -- anon). SECURITY DEFINER code (postgres) and the service role are not
  -- affected. The account holder may still edit their own email.
  if current_user in ('authenticated', 'anon')
     and old.auth_user_id is not null
     and lower(btrim(new.email)) is distinct from lower(btrim(old.email))
     and old.auth_user_id is distinct from auth.uid() then
    raise exception 'The email of someone who has already signed up cannot be changed here.'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_staff_linked_identity() from public, anon, authenticated;

create trigger staff_guard_linked_identity
  before update on public.staff
  for each row
  execute function public.guard_staff_linked_identity();

-- 5. self-check: the new column is NOT client-writable ------------------------------
do $$
begin
  assert not has_column_privilege('authenticated', 'public.staff', 'account_link', 'INSERT'),
    'authenticated can INSERT staff.account_link';
  assert not has_column_privilege('authenticated', 'public.staff', 'account_link', 'UPDATE'),
    'authenticated can UPDATE staff.account_link';
  assert not has_column_privilege('anon', 'public.staff', 'account_link', 'INSERT'),
    'anon can INSERT staff.account_link';
  assert not has_column_privilege('anon', 'public.staff', 'account_link', 'UPDATE'),
    'anon can UPDATE staff.account_link';
  assert has_column_privilege('authenticated', 'public.staff', 'account_link', 'SELECT'),
    'authenticated cannot SELECT staff.account_link';

  assert not has_column_privilege('authenticated', 'public.staff', 'email_attached_at', 'INSERT'),
    'authenticated can INSERT staff.email_attached_at';
  assert not has_column_privilege('authenticated', 'public.staff', 'email_attached_at', 'UPDATE'),
    'authenticated can UPDATE staff.email_attached_at';
  assert not has_column_privilege('anon', 'public.staff', 'email_attached_at', 'INSERT'),
    'anon can INSERT staff.email_attached_at';
  assert not has_column_privilege('anon', 'public.staff', 'email_attached_at', 'UPDATE'),
    'anon can UPDATE staff.email_attached_at';
end $$;
