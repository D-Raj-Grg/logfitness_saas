-- SIM send pacing (fw 8266-1.3.0, docs/sms-modem.md "Send pacing").
--
-- 2026-12-09: the gym SIM sent ~32 SMS in 10 minutes (up to 6 a minute), then
-- Ncell refused every later send with "+CMS ERROR: Network out of order" (CMS
-- 38) for hours, to every network. A plain prepaid SIM that sends in bursts is
-- treated as a spammer. Two owner settings, handed to the board in the
-- heartbeat:
--
--   send_gap_sec       seconds the board waits after one SMS before the next
--                      (and between the parts of a long one). Default 30 s,
--                      i.e. at most 2 a minute / 120 an hour.
--   network_pause_min  after the network refuses a send (CMS 38/41/42/47/...)
--                      the board stops taking work for this long instead of
--                      burning the queue on refusals. 0 = off. Default 30.
--
-- update_sms_modem_settings gains two trailing arguments with defaults, so
-- the old six-argument calls still resolve. The function is dropped first:
-- create or replace cannot add parameters, and an overload would be ambiguous.

alter table public.sms_modems
  add column send_gap_sec integer not null default 30,
  add column network_pause_min integer not null default 30,
  add constraint sms_modems_send_gap check (send_gap_sec between 5 and 300),
  add constraint sms_modems_network_pause check (network_pause_min between 0 and 240);

comment on column public.sms_modems.send_gap_sec is
  'Seconds the SIM waits between SMS (and between parts of one). 5..300, default 30. Sent in the heartbeat.';
comment on column public.sms_modems.network_pause_min is
  'Minutes the SIM stops sending after the network refuses an SMS (CMS 38 etc.). 0 = off, max 240. Sent in the heartbeat.';

-- Console --------------------------------------------------------------------------

drop function public.update_sms_modem_settings(uuid, boolean, integer, integer, integer, text);

create function public.update_sms_modem_settings(
  p_device_id uuid,
  p_enabled boolean default null,
  p_daily_limit integer default null,
  p_fallback_after_min integer default null,
  p_max_sim_attempts integer default null,
  p_balance_ussd text default null,
  p_send_gap_sec integer default null,
  p_network_pause_min integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_before public.sms_modems%rowtype;
  v_after public.sms_modems%rowtype;
  v_ussd text := btrim(p_balance_ussd);
begin
  if not v_device.sms_modem then
    raise exception 'This device is not set up as a SIM modem' using errcode = 'check_violation';
  end if;

  if p_daily_limit is not null and p_daily_limit not between 1 and 2000 then
    raise exception 'The daily SMS limit is 1 to 2000' using errcode = 'check_violation';
  end if;
  if p_fallback_after_min is not null and p_fallback_after_min not between 1 and 1440 then
    raise exception 'The fallback delay is 1 to 1440 minutes' using errcode = 'check_violation';
  end if;
  if p_max_sim_attempts is not null and p_max_sim_attempts not between 1 and 5 then
    raise exception 'SIM attempts are 1 to 5' using errcode = 'check_violation';
  end if;
  if v_ussd is not null and v_ussd <> '' and v_ussd !~ '^[*#0-9]{2,20}$' then
    raise exception 'A balance code is 2 to 20 of * # and digits, like *400#'
      using errcode = 'check_violation';
  end if;
  if p_send_gap_sec is not null and p_send_gap_sec not between 5 and 300 then
    raise exception 'The gap between SMS is 5 to 300 seconds' using errcode = 'check_violation';
  end if;
  if p_network_pause_min is not null and p_network_pause_min not between 0 and 240 then
    raise exception 'The pause after a network refusal is 0 to 240 minutes'
      using errcode = 'check_violation';
  end if;

  insert into public.sms_modems (device_id, org_id)
  values (v_device.id, v_device.org_id)
  on conflict (device_id) do nothing;

  select * into v_before from public.sms_modems sm where sm.device_id = v_device.id for update;

  update public.sms_modems sm
     set enabled = coalesce(p_enabled, sm.enabled),
         daily_limit = coalesce(p_daily_limit, sm.daily_limit),
         fallback_after_min = coalesce(p_fallback_after_min, sm.fallback_after_min),
         max_sim_attempts = coalesce(p_max_sim_attempts, sm.max_sim_attempts),
         balance_ussd = case when v_ussd is null then sm.balance_ussd
                             else nullif(v_ussd, '') end,
         send_gap_sec = coalesce(p_send_gap_sec, sm.send_gap_sec),
         network_pause_min = coalesce(p_network_pause_min, sm.network_pause_min)
   where sm.device_id = v_device.id
  returning * into v_after;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_device.org_id, v_device.branch_id, public.jwt_staff_id(), auth.uid(),
          'UPDATE', 'sms_modems', v_device.id::text,
          jsonb_build_object('enabled', v_before.enabled, 'daily_limit', v_before.daily_limit,
                             'fallback_after_min', v_before.fallback_after_min,
                             'max_sim_attempts', v_before.max_sim_attempts,
                             'balance_ussd', v_before.balance_ussd,
                             'send_gap_sec', v_before.send_gap_sec,
                             'network_pause_min', v_before.network_pause_min),
          jsonb_build_object('enabled', v_after.enabled, 'daily_limit', v_after.daily_limit,
                             'fallback_after_min', v_after.fallback_after_min,
                             'max_sim_attempts', v_after.max_sim_attempts,
                             'balance_ussd', v_after.balance_ussd,
                             'send_gap_sec', v_after.send_gap_sec,
                             'network_pause_min', v_after.network_pause_min));

  return to_jsonb(v_after);
end;
$$;

revoke execute on function public.update_sms_modem_settings(uuid, boolean, integer, integer, integer, text, integer, integer)
  from public, anon;
grant execute on function public.update_sms_modem_settings(uuid, boolean, integer, integer, integer, text, integer, integer)
  to authenticated, service_role;

-- Device: the heartbeat hands both settings to the board -------------------------

create or replace function public.sms_modem_heartbeat(p_key_hash text, p_status jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_s jsonb := case when jsonb_typeof(p_status) = 'object' then p_status else '{}'::jsonb end;
  v_today date;
  v_csq integer;
  v_paused boolean;
  v_balance text;
  v_has_err boolean;
  v_m public.sms_modems%rowtype;
  v_cmds jsonb;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  v_today := public.org_today(a.org_id);

  if jsonb_typeof(v_s -> 'csq') = 'number' then
    v_csq := floor((v_s ->> 'csq')::numeric)::integer;
    if not (v_csq between 0 and 31 or v_csq = 99) then
      v_csq := 99;
    end if;
  end if;
  v_paused := case when jsonb_typeof(v_s -> 'paused') = 'boolean' then (v_s ->> 'paused')::boolean end;
  v_balance := public.sms_modem_text(v_s -> 'balance_text', 160);
  v_has_err := v_s ? 'last_error';

  insert into public.sms_modems as sm (
    device_id, org_id, last_seen_at, fw, csq, operator, sim_state, reg_state,
    paused, last_error, balance_text, balance_at, sent_today, sent_day
  )
  values (
    a.device_id, a.org_id, now(),
    public.sms_modem_text(v_s -> 'fw', 40),
    v_csq,
    public.sms_modem_text(v_s -> 'operator', 40),
    public.sms_modem_text(v_s -> 'sim_state', 20),
    public.sms_modem_text(v_s -> 'reg_state', 20),
    coalesce(v_paused, false),
    public.sms_modem_text(v_s -> 'last_error', 200),
    v_balance,
    case when v_balance is not null then now() end,
    0, v_today
  )
  on conflict (device_id) do update
     set last_seen_at = now(),
         fw = excluded.fw,
         csq = excluded.csq,
         operator = excluded.operator,
         sim_state = excluded.sim_state,
         reg_state = excluded.reg_state,
         paused = coalesce(v_paused, sm.paused),
         last_error = case when v_has_err then excluded.last_error else sm.last_error end,
         balance_text = coalesce(v_balance, sm.balance_text),
         balance_at = case when v_balance is not null then now() else sm.balance_at end,
         sent_today = case when sm.sent_day = v_today then sm.sent_today else 0 end,
         sent_day = v_today
  returning * into v_m;

  perform public.expire_device_commands(a.device_id);

  with picked as (
    select c.id
    from public.device_commands c
    where c.device_id = a.device_id
      and c.status = 'queued'::public.device_command_status
    order by c.created_at, c.id
    limit 5
    for update skip locked
  ),
  upd as (
    update public.device_commands c
       set status = 'picked'::public.device_command_status,
           picked_at = now()
      from picked p
     where c.id = p.id
    returning c.id, c.command, c.args, c.created_at
  )
  select coalesce(
           jsonb_agg(jsonb_build_object('id', u.id, 'command', u.command, 'args', u.args)
                     order by u.created_at, u.id),
           '[]'::jsonb)
    into v_cmds
  from upd u;

  return jsonb_build_object(
    'decision', 'ok',
    'enabled', v_m.enabled,
    'daily_limit', v_m.daily_limit,
    'sent_today', v_m.sent_today,
    'balance_ussd', v_m.balance_ussd,
    'server_time', floor(extract(epoch from now()))::bigint,
    'delivery_reports', v_m.delivery_reports,
    'send_gap_sec', v_m.send_gap_sec,
    'network_pause_min', v_m.network_pause_min,
    'forward', jsonb_build_object('number', v_m.forward_number,
                                  'after_sec', v_m.forward_after_sec,
                                  'state', v_m.forward_state),
    'commands', v_cmds
  );
end;
$$;

revoke all on function public.sms_modem_heartbeat(text, jsonb) from public, anon, authenticated;
grant execute on function public.sms_modem_heartbeat(text, jsonb) to service_role;
