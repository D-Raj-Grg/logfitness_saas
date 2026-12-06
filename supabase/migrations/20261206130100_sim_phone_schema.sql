-- SIM phone (2026-12-06): inbound SMS, call log, opt-outs, delivery reports and
-- call forwarding on the gym's own SIM modem. Contract: docs/sms-modem.md § Phone.
-- Owner + manager read everything here; nothing is written by a client: every
-- write goes through a security-definer RPC.

-- ---------------------------------------------------------------- modem settings
alter table public.sms_modems
  add column forward_number text,
  add column forward_after_sec integer not null default 15,
  add column forward_state text not null default 'off',
  add column forward_checked_at timestamptz,
  add column delivery_reports boolean not null default true,
  add constraint sms_modems_forward_number check (forward_number is null or forward_number ~ '^9[0-9]{9}$'),
  add constraint sms_modems_forward_after check (forward_after_sec between 5 and 30),
  add constraint sms_modems_forward_state check (forward_state in ('off', 'pending', 'on', 'failed'));

-- ---------------------------------------------------------------- delivery reports
alter table public.notification_messages
  add column sim_refs smallint[],
  add column sim_refs_done smallint[] not null default '{}',
  add column delivery_status text,
  add column delivered_at timestamptz,
  add constraint notification_messages_delivery_status
    check (delivery_status is null or delivery_status in ('pending', 'delivered', 'failed'));

-- Delivery reports match the newest SIM message to a number.
create index notification_messages_sim_dlr_idx
  on public.notification_messages (device_id, to_address, sent_at desc)
  where route = 'sim' and sim_refs is not null;

-- Threads: every SMS to one number, newest first.
create index notification_messages_sms_thread_idx
  on public.notification_messages (org_id, to_address, created_at desc)
  where channel = 'sms';

-- ---------------------------------------------------------------- matching numbers
create index members_org_msisdn_idx on public.members (org_id, public.normalise_msisdn(phone));
create index visitors_org_msisdn_idx on public.visitors (org_id, public.normalise_msisdn(phone));

-- ---------------------------------------------------------------- inbound SMS
create table public.sms_inbound (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  device_id uuid,
  from_msisdn text not null,
  body text not null,
  parts integer not null default 1,
  keyword text,
  member_id uuid,
  visitor_id uuid,
  received_at timestamptz not null default now(),
  read_at timestamptz,
  read_by uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sms_inbound_device_fk foreign key (device_id, org_id)
    references public.devices (id, org_id) on delete set null (device_id),
  constraint sms_inbound_member_fk foreign key (member_id, org_id)
    references public.members (id, org_id) on delete set null (member_id),
  constraint sms_inbound_visitor_fk foreign key (visitor_id, org_id)
    references public.visitors (id, org_id) on delete set null (visitor_id),
  constraint sms_inbound_from_len check (length(from_msisdn) between 3 and 20),
  constraint sms_inbound_body_len check (length(body) <= 4000),
  constraint sms_inbound_parts check (parts between 1 and 20),
  constraint sms_inbound_keyword check (keyword is null or keyword in ('stop', 'start'))
);
create index sms_inbound_thread_idx on public.sms_inbound (org_id, from_msisdn, received_at desc);
create index sms_inbound_unread_idx on public.sms_inbound (org_id) where read_at is null;
create index sms_inbound_member_idx on public.sms_inbound (member_id) where member_id is not null;
create index sms_inbound_visitor_idx on public.sms_inbound (visitor_id) where visitor_id is not null;
create index sms_inbound_device_idx on public.sms_inbound (device_id) where device_id is not null;
create index sms_inbound_read_by_idx on public.sms_inbound (read_by) where read_by is not null;

-- Parts of a multipart SMS until all have arrived (or 10 minutes pass).
create table public.sms_inbound_parts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  device_id uuid not null,
  from_msisdn text not null,
  concat_ref integer not null,
  total integer not null,
  seq integer not null,
  body text not null,
  received_at timestamptz not null default now(),
  constraint sms_inbound_parts_device_fk foreign key (device_id, org_id)
    references public.devices (id, org_id) on delete cascade,
  constraint sms_inbound_parts_seq check (total between 2 and 20 and seq between 1 and total),
  constraint sms_inbound_parts_unique unique (device_id, from_msisdn, concat_ref, total, seq)
);
create index sms_inbound_parts_org_idx on public.sms_inbound_parts (org_id);

-- ---------------------------------------------------------------- call log
create table public.sim_calls (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  device_id uuid,
  from_msisdn text,
  member_id uuid,
  visitor_id uuid,
  started_at timestamptz not null,
  ended_at timestamptz,
  rings integer not null default 0,
  forward_to text,
  seen_at timestamptz,
  seen_by uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sim_calls_device_fk foreign key (device_id, org_id)
    references public.devices (id, org_id) on delete set null (device_id),
  constraint sim_calls_member_fk foreign key (member_id, org_id)
    references public.members (id, org_id) on delete set null (member_id),
  constraint sim_calls_visitor_fk foreign key (visitor_id, org_id)
    references public.visitors (id, org_id) on delete set null (visitor_id),
  constraint sim_calls_rings check (rings between 0 and 1000),
  constraint sim_calls_from_len check (from_msisdn is null or length(from_msisdn) between 1 and 20)
);
create index sim_calls_org_idx on public.sim_calls (org_id, started_at desc);
create index sim_calls_unseen_idx on public.sim_calls (org_id) where seen_at is null;
create index sim_calls_member_idx on public.sim_calls (member_id) where member_id is not null;
create index sim_calls_visitor_idx on public.sim_calls (visitor_id) where visitor_id is not null;
create index sim_calls_device_idx on public.sim_calls (device_id) where device_id is not null;
create index sim_calls_seen_by_idx on public.sim_calls (seen_by) where seen_by is not null;

-- ---------------------------------------------------------------- opt-outs
create table public.sms_opt_outs (
  org_id uuid not null references public.orgs (id) on delete cascade,
  msisdn text not null,
  source text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, msisdn),
  constraint sms_opt_outs_msisdn check (msisdn ~ '^9[0-9]{9}$'),
  constraint sms_opt_outs_source check (source in ('sms_stop', 'staff'))
);

-- ---------------------------------------------------------------- upload dedupe
-- The device retries a batch until it gets a 200; each item is taken once.
create table public.sms_modem_receipts (
  device_id uuid not null references public.devices (id) on delete cascade,
  item_hash text not null,
  created_at timestamptz not null default now(),
  primary key (device_id, item_hash)
);

-- ---------------------------------------------------------------- RLS
alter table public.sms_inbound enable row level security;
alter table public.sms_inbound_parts enable row level security;
alter table public.sim_calls enable row level security;
alter table public.sms_opt_outs enable row level security;
alter table public.sms_modem_receipts enable row level security;

create policy "owner and manager read inbound sms" on public.sms_inbound
  for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff()
         and (public.jwt_is_owner() or public.jwt_staff_role() = 'manager'::public.staff_role));

create policy "owner and manager read sim calls" on public.sim_calls
  for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff()
         and (public.jwt_is_owner() or public.jwt_staff_role() = 'manager'::public.staff_role));

create policy "owner and manager read sms opt outs" on public.sms_opt_outs
  for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff()
         and (public.jwt_is_owner() or public.jwt_staff_role() = 'manager'::public.staff_role));
-- sms_inbound_parts and sms_modem_receipts: no policy, server-only.

revoke all on public.sms_inbound, public.sim_calls, public.sms_opt_outs from anon;
revoke insert, update, delete, truncate on public.sms_inbound, public.sim_calls, public.sms_opt_outs from authenticated;
revoke all on public.sms_inbound_parts, public.sms_modem_receipts from anon, authenticated;

-- ---------------------------------------------------------------- realtime
alter publication supabase_realtime add table public.sms_inbound;
alter publication supabase_realtime add table public.sim_calls;

-- ---------------------------------------------------------------- opt-out on send
-- An announcement SMS to an opted-out number is written as skipped. Reminders,
-- receipts and staff replies are not marketing and still go.
create or replace function public.notification_messages_apply_opt_out()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.channel = 'sms'::public.notification_channel
     and new.event = 'announcement'::public.notification_event
     and new.status = 'queued'::public.notification_status
     and exists (select 1 from public.sms_opt_outs o
                 where o.org_id = new.org_id
                   and o.msisdn = public.normalise_msisdn(new.to_address)) then
    new.status := 'skipped'::public.notification_status;
    new.last_error := 'opted out';
  end if;
  return new;
end;
$$;
revoke all on function public.notification_messages_apply_opt_out() from public, anon, authenticated;

create trigger notification_messages_opt_out
  before insert on public.notification_messages
  for each row execute function public.notification_messages_apply_opt_out();
