-- SIM SMS gateway, part 2 of 4: the tables (docs/sms-modem.md is the contract).
--
-- A door board that also carries a SIM800L is a `devices` row with
-- sms_modem = true and one `sms_modems` row holding its settings and its last
-- reported radio state. The modem pulls work through the `sms-modem` Edge
-- Function; Postgres never calls it. `device_commands` is the little queue the
-- console uses to ask a modem to restart its SIM, check its balance or send a
-- test SMS; the modem picks commands up with its heartbeat.
--
-- Writes to both new tables go only through security definer RPCs (part 3 for
-- the device, part 4 for the console). Staff read their org's rows.

-- devices -----------------------------------------------------------------------

alter table public.devices
  add column if not exists sms_modem boolean not null default false;

comment on column public.devices.sms_modem is
  'This reader also carries a SIM that sends the org''s SMS first (paid gateway is the fallback). Set by set_device_sms_modem.';

-- sms_modems ----------------------------------------------------------------------

create table public.sms_modems (
  device_id uuid primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  enabled boolean not null default true,
  daily_limit integer not null default 300,
  fallback_after_min integer not null default 10,
  max_sim_attempts integer not null default 2,
  balance_ussd text,
  last_seen_at timestamptz,
  fw text,
  csq integer,
  operator text,
  sim_state text,
  reg_state text,
  balance_text text,
  balance_at timestamptz,
  sent_today integer not null default 0,
  sent_day date,
  last_error text,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint sms_modems_device_fkey
    foreign key (device_id, org_id) references public.devices (id, org_id)
    on delete cascade,
  constraint sms_modems_daily_limit check (daily_limit between 1 and 2000),
  constraint sms_modems_fallback check (fallback_after_min between 1 and 1440),
  constraint sms_modems_max_sim_attempts check (max_sim_attempts between 1 and 5),
  constraint sms_modems_balance_ussd check (balance_ussd is null or balance_ussd ~ '^[*#0-9]{2,20}$'),
  constraint sms_modems_csq check (csq is null or csq between 0 and 31 or csq = 99),
  constraint sms_modems_sent_today check (sent_today >= 0),
  constraint sms_modems_text_len check (
    coalesce(length(fw), 0) <= 40
    and coalesce(length(operator), 0) <= 40
    and coalesce(length(sim_state), 0) <= 20
    and coalesce(length(reg_state), 0) <= 20
    and coalesce(length(balance_text), 0) <= 160
    and coalesce(length(last_error), 0) <= 200
  )
);

create index sms_modems_org_idx on public.sms_modems (org_id);

create trigger sms_modems_set_updated_at
  before update on public.sms_modems
  for each row execute function public.set_updated_at();

comment on table public.sms_modems is
  'One row per SIM-carrying device: console settings (enabled, daily_limit, fallback_after_min, max_sim_attempts, balance_ussd) plus the radio state the modem reports in its heartbeat. Written only by definer RPCs.';
comment on column public.sms_modems.sent_today is
  'SMS parts sent on org day sent_day, counted server-side from sms_modem_report. A stale sent_day means 0.';

-- device_commands --------------------------------------------------------------------

create type public.device_command_kind as enum (
  'restart_sim', 'restart_device', 'check_balance', 'test_sms'
);

create type public.device_command_status as enum (
  'queued', 'picked', 'done', 'failed', 'expired'
);

create table public.device_commands (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  device_id uuid not null,
  command public.device_command_kind not null,
  args jsonb not null default '{}'::jsonb,
  status public.device_command_status not null default 'queued',
  result text,
  created_by uuid,
  created_at timestamptz not null default now(),
  picked_at timestamptz,
  done_at timestamptz,

  constraint device_commands_device_fkey
    foreign key (device_id, org_id) references public.devices (id, org_id)
    on delete cascade,
  constraint device_commands_created_by_fkey
    foreign key (created_by, org_id) references public.staff (id, org_id)
    on delete set null (created_by),
  constraint device_commands_args_object check (jsonb_typeof(args) = 'object'),
  constraint device_commands_result_len check (result is null or length(result) <= 500)
);

create index device_commands_device_idx
  on public.device_commands (device_id, status, created_at);
create index device_commands_org_idx
  on public.device_commands (org_id, created_at desc);
create index device_commands_created_by_idx
  on public.device_commands (created_by) where created_by is not null;

comment on table public.device_commands is
  'Console -> device commands (restart_sim, restart_device, check_balance, test_sms). Inserted only by queue_device_command; picked by sms_modem_heartbeat; a command not picked (or not finished) within 10 min becomes expired.';

-- notification_messages -----------------------------------------------------------------

alter table public.notification_messages
  add column if not exists route text,
  add column if not exists device_id uuid,
  add column if not exists sim_attempts integer not null default 0;

alter table public.notification_messages
  add constraint notification_messages_route check (route in ('sim', 'gateway')),
  add constraint notification_messages_sim_attempts check (sim_attempts >= 0),
  add constraint notification_messages_device_fk
    foreign key (device_id, org_id) references public.devices (id, org_id)
    on delete set null (device_id);

create index notification_messages_device_idx
  on public.notification_messages (device_id) where device_id is not null;

comment on column public.notification_messages.route is
  'sim = claimed by a door board''s SIM (sms_modem_claim); gateway = claimed by send_notification_batch. Null until claimed.';
comment on column public.notification_messages.device_id is
  'The SIM modem that last claimed this message.';
comment on column public.notification_messages.sim_attempts is
  'How many times a SIM modem has claimed this message. At sms_modems.max_sim_attempts the paid gateway takes it.';

-- RLS ------------------------------------------------------------------------------

alter table public.sms_modems enable row level security;
alter table public.device_commands enable row level security;

create policy "staff read sms modems in their org"
  on public.sms_modems for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff());

create policy "staff read device commands in their org"
  on public.device_commands for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff());

-- No write policies: every write is a definer RPC. Belt and braces on the
-- table grants too, so a future permissive policy cannot open a write path.
revoke all on table public.sms_modems from anon, authenticated;
revoke all on table public.device_commands from anon, authenticated;
grant select on table public.sms_modems to authenticated;
grant select on table public.device_commands to authenticated;
