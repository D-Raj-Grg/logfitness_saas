-- Forgot PIN requests (2026-12-09). A signed-out member taps "Forgot your PIN?"
-- in the members' app; the pin-reset Edge Function files a request here through
-- public_pin_reset_request (service role, next migration). The desk sees it,
-- like a renewal request, and texts a new PIN or hands one over at the counter.
--
-- One pending row per member: asking again bumps request_count and
-- last_requested_at. Any new PIN for the member closes the pending row (trigger
-- in the next migration); the desk can also dismiss it. Rows are written only
-- by security definer functions; staff read their org's rows at the branches
-- they reach, exactly like renewal_requests.

create type public.pin_reset_request_status as enum ('pending', 'done', 'rejected');

create table public.pin_reset_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  member_id uuid not null,
  status public.pin_reset_request_status not null default 'pending',
  request_count integer not null default 1,
  requested_at timestamptz not null default now(),
  last_requested_at timestamptz not null default now(),
  -- how the request was closed: 'sms' (a new PIN was texted) or 'desk'
  delivery text,
  handled_by uuid,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint pin_reset_requests_count_check check (request_count >= 1),
  constraint pin_reset_requests_delivery_check check (delivery is null or delivery in ('sms', 'desk')),
  constraint pin_reset_requests_handled_check
    check ((status = 'pending'::public.pin_reset_request_status) = (handled_at is null)),
  constraint pin_reset_requests_member_fkey
    foreign key (member_id, org_id) references public.members (id, org_id)
    on delete cascade,
  constraint pin_reset_requests_handled_by_fkey
    foreign key (handled_by, org_id) references public.staff (id, org_id)
    on delete set null (handled_by)
);

create unique index pin_reset_requests_one_pending_key
  on public.pin_reset_requests (member_id)
  where status = 'pending'::public.pin_reset_request_status;

create index pin_reset_requests_org_status_idx
  on public.pin_reset_requests (org_id, status, last_requested_at desc);

comment on table public.pin_reset_requests is
  'A member asked for a new app PIN from the login screen. One pending row per member; any new PIN closes it. Written only by security definer functions.';

create trigger pin_reset_requests_set_updated_at
  before update on public.pin_reset_requests
  for each row execute function public.set_updated_at();

create trigger pin_reset_requests_audit
  after insert or delete or update on public.pin_reset_requests
  for each row execute function public.audit_row();

alter table public.pin_reset_requests enable row level security;

create policy "staff read pin reset requests at their branches"
  on public.pin_reset_requests for select to authenticated
  using (
    public.is_org_member(org_id)
    and public.jwt_is_staff()
    and (
      public.jwt_is_owner()
      or exists (
        select 1 from public.members m
        where m.id = member_id
          and public.has_branch_access(m.home_branch_id)
      )
    )
  );

revoke insert, update, delete on public.pin_reset_requests from anon, authenticated;

-- The console's live toast and sidebar badge listen for these rows.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pin_reset_requests'
  ) then
    alter publication supabase_realtime add table public.pin_reset_requests;
  end if;
end;
$$;
