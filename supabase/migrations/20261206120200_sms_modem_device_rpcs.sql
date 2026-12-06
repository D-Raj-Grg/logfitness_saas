-- SIM SMS gateway, part 3 of 5: the routing helpers and the device RPCs.
--
-- The modem authenticates exactly like a door reader: the sms-modem Edge
-- Function hashes the x-device-key header and passes only the sha256 hex here.
-- Every device RPC answers {"decision":"deny","reason":"device_unknown" |
-- "device_disabled" | "not_modem"} the way rfid_sync_cards does, and bumps
-- devices.last_seen_at for a known, active device. All four are service_role
-- only.

-- Internal: a jsonb string -> control-free, trimmed, capped text (null otherwise).
create or replace function public.sms_modem_text(p_value jsonb, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_value) = 'string' then
      nullif(left(btrim(regexp_replace(p_value #>> '{}', '[[:cntrl:]]', ' ', 'g')), p_max), '')
  end;
$$;

-- The online SIM modem of an org, or null. Online = device active and flagged
-- sms_modem, modem enabled and not paused, heard from in the last 3 minutes,
-- SIM READY and registered (home or roaming). With several, the one that still
-- has room under its daily limit wins, then the most recently seen.
create or replace function public.sms_modem_online(p_org_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select sm.device_id
  from public.sms_modems sm
  join public.devices d on d.id = sm.device_id and d.org_id = sm.org_id
  where sm.org_id = p_org_id
    and d.sms_modem
    and d.status = 'active'::public.device_status
    and sm.enabled
    and not sm.paused
    and sm.last_seen_at > now() - interval '3 minutes'
    and sm.sim_state = 'READY'
    and sm.reg_state in ('home', 'roaming')
  order by
    (case when sm.sent_day = public.org_today(sm.org_id) then sm.sent_today else 0 end)
      < sm.daily_limit desc,
    sm.last_seen_at desc
  limit 1;
$$;

-- The routing rule. True = send_notification_batch must leave this row alone
-- for the SIM: it is an SMS to a deliverable Nepali mobile, the org has an
-- online modem with room left today, the SIM has not used up its attempts and
-- the row is younger than the modem's fallback window.
create or replace function public.sms_left_for_sim(
  p_org_id uuid,
  p_channel public.notification_channel,
  p_sim_attempts integer,
  p_created_at timestamptz,
  p_to_address text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_channel = 'sms'::public.notification_channel
     and public.normalise_msisdn(p_to_address) is not null
     and exists (
       select 1
       from public.sms_modems sm
       where sm.device_id = public.sms_modem_online(p_org_id)
         and (case when sm.sent_day = public.org_today(sm.org_id) then sm.sent_today else 0 end)
               < sm.daily_limit
         and coalesce(p_sim_attempts, 0) < sm.max_sim_attempts
         and p_created_at > now() - make_interval(mins => sm.fallback_after_min)
     );
$$;

-- Internal: key hash -> device, or the deny reply. Bumps devices.last_seen_at.
create or replace function public.sms_modem_auth(
  p_key_hash text,
  out device_id uuid,
  out org_id uuid,
  out deny jsonb
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_device record;
begin
  select d.id, d.org_id, d.status, d.sms_modem
    into v_device
  from public.devices d
  where d.key_hash = p_key_hash;

  if not found or p_key_hash is null then
    deny := jsonb_build_object('decision', 'deny', 'reason', 'device_unknown');
    return;
  end if;

  if v_device.status = 'disabled'::public.device_status then
    deny := jsonb_build_object('decision', 'deny', 'reason', 'device_disabled');
    return;
  end if;

  update public.devices d set last_seen_at = now() where d.id = v_device.id;

  if not v_device.sms_modem then
    deny := jsonb_build_object('decision', 'deny', 'reason', 'not_modem');
    return;
  end if;

  device_id := v_device.id;
  org_id := v_device.org_id;
end;
$$;

-- Internal: lazy expiry. A command not picked within 10 minutes, or picked and
-- not finished within 10 minutes (a restart_device reboots before it can
-- answer), becomes expired.
create or replace function public.expire_device_commands(p_device_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.device_commands c
     set status = 'expired'::public.device_command_status,
         done_at = now(),
         result = coalesce(c.result,
                    case when c.status = 'queued'::public.device_command_status
                         then 'The device did not pick this up within 10 minutes'
                         else 'The device did not report a result within 10 minutes' end)
   where c.device_id = p_device_id
     and ((c.status = 'queued'::public.device_command_status
           and c.created_at < now() - interval '10 minutes')
       or (c.status = 'picked'::public.device_command_status
           and c.picked_at < now() - interval '10 minutes'));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- heartbeat -----------------------------------------------------------------------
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
    'commands', v_cmds
  );
end;
$$;

-- claim ---------------------------------------------------------------------------
create or replace function public.sms_modem_claim(p_key_hash text, p_limit integer default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_m public.sms_modems%rowtype;
  v_today date;
  v_limit integer;
  v_msgs jsonb;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  select * into v_m from public.sms_modems sm where sm.device_id = a.device_id for update;
  if not found or not v_m.enabled or v_m.paused then
    return jsonb_build_object('decision', 'ok', 'messages', '[]'::jsonb);
  end if;

  v_today := public.org_today(a.org_id);
  if v_m.sent_day is distinct from v_today then
    update public.sms_modems sm
       set sent_today = 0, sent_day = v_today
     where sm.device_id = a.device_id
    returning * into v_m;
  end if;

  v_limit := least(greatest(coalesce(p_limit, 5), 1), 10,
                   greatest(v_m.daily_limit - v_m.sent_today, 0));
  if v_limit = 0 then
    return jsonb_build_object('decision', 'ok', 'messages', '[]'::jsonb);
  end if;

  with due as (
    select m.id
    from public.notification_messages m
    where m.org_id = a.org_id
      and m.channel = 'sms'::public.notification_channel
      and m.status = 'queued'::public.notification_status
      and m.next_attempt_at <= now()
      and m.sim_attempts < v_m.max_sim_attempts
      and m.created_at > now() - make_interval(mins => v_m.fallback_after_min)
      and public.normalise_msisdn(m.to_address) is not null
    order by m.created_at, m.id
    limit v_limit
    for update skip locked
  ),
  claimed as (
    update public.notification_messages m
       set status = 'sending'::public.notification_status,
           provider = 'device_sim'::public.notification_provider,
           route = 'sim',
           device_id = a.device_id,
           sim_attempts = m.sim_attempts + 1,
           attempts = m.attempts + 1,
           sent_at = now()
      from due d
     where m.id = d.id
    returning m.id, m.to_address, m.body, m.created_at
  )
  select coalesce(
           jsonb_agg(jsonb_build_object(
             'id', c.id,
             'to', '977' || public.normalise_msisdn(c.to_address),
             'body', c.body)
             order by c.created_at, c.id),
           '[]'::jsonb)
    into v_msgs
  from claimed c;

  return jsonb_build_object('decision', 'ok', 'messages', v_msgs);
end;
$$;

-- report --------------------------------------------------------------------------
create or replace function public.sms_modem_report(p_key_hash text, p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  r jsonb;
  v_id uuid;
  v_ok boolean;
  v_parts integer;
  v_total_parts integer := 0;
  v_updated integer := 0;
  v_today date;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  if jsonb_typeof(p_results) is distinct from 'array' then
    return jsonb_build_object('decision', 'ok', 'updated', 0);
  end if;

  for r in
    select e.value from jsonb_array_elements(p_results) with ordinality e(value, n)
    order by e.n limit 20
  loop
    if jsonb_typeof(r) <> 'object'
       or coalesce(r ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(r -> 'ok') is distinct from 'boolean' then
      continue;
    end if;
    v_id := (r ->> 'id')::uuid;
    v_ok := (r ->> 'ok')::boolean;
    v_parts := case when jsonb_typeof(r -> 'parts') = 'number'
                    then least(greatest(floor((r ->> 'parts')::numeric)::integer, 1), 10)
                    else 1 end;

    if v_ok then
      update public.notification_messages m
         set status = 'sent'::public.notification_status,
             provider_message_id = public.sms_modem_text(r -> 'ref', 100),
             last_error = null,
             sent_at = now()
       where m.id = v_id
         and m.status = 'sending'::public.notification_status
         and m.provider = 'device_sim'::public.notification_provider
         and m.device_id = a.device_id;
      if found then
        v_updated := v_updated + 1;
        v_total_parts := v_total_parts + v_parts;
      end if;
    else
      -- Back to the queue at once. Below max_sim_attempts the SIM claims it
      -- again; at max_sim_attempts the routing rule hands it to the gateway.
      update public.notification_messages m
         set status = 'queued'::public.notification_status,
             next_attempt_at = now(),
             last_error = coalesce(public.sms_modem_text(r -> 'error', 500),
                                   'The SIM could not send this message')
       where m.id = v_id
         and m.status = 'sending'::public.notification_status
         and m.provider = 'device_sim'::public.notification_provider
         and m.device_id = a.device_id;
      if found then
        v_updated := v_updated + 1;
      end if;
    end if;
  end loop;

  if v_total_parts > 0 then
    v_today := public.org_today(a.org_id);
    update public.sms_modems sm
       set sent_today = case when sm.sent_day = v_today then sm.sent_today else 0 end + v_total_parts,
           sent_day = v_today
     where sm.device_id = a.device_id;
  end if;

  return jsonb_build_object('decision', 'ok', 'updated', v_updated);
end;
$$;

-- command done ----------------------------------------------------------------------
create or replace function public.sms_modem_command_done(
  p_key_hash text,
  p_id uuid,
  p_ok boolean,
  p_result text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_cmd public.device_command_kind;
  v_result text := nullif(left(btrim(regexp_replace(coalesce(p_result, ''), '[[:cntrl:]]', ' ', 'g')), 500), '');
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  -- An expired command still takes a late answer: the result is what happened.
  update public.device_commands c
     set status = case when coalesce(p_ok, false) then 'done'::public.device_command_status
                       else 'failed'::public.device_command_status end,
         result = v_result,
         done_at = now(),
         picked_at = coalesce(c.picked_at, now())
   where c.id = p_id
     and c.device_id = a.device_id
     and c.status in ('queued'::public.device_command_status,
                      'picked'::public.device_command_status,
                      'expired'::public.device_command_status)
  returning c.command into v_cmd;

  if not found then
    return jsonb_build_object('decision', 'ok', 'updated', 0);
  end if;

  if v_cmd = 'check_balance'::public.device_command_kind and coalesce(p_ok, false)
     and v_result is not null then
    update public.sms_modems sm
       set balance_text = left(v_result, 160),
           balance_at = now()
     where sm.device_id = a.device_id;
  end if;

  return jsonb_build_object('decision', 'ok', 'updated', 1);
end;
$$;

-- Grant hygiene ------------------------------------------------------------------------
revoke execute on function public.sms_modem_text(jsonb, integer) from public, anon, authenticated;
revoke execute on function public.sms_modem_online(uuid) from public, anon, authenticated;
revoke execute on function public.sms_left_for_sim(uuid, public.notification_channel, integer, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.sms_modem_auth(text) from public, anon, authenticated;
revoke execute on function public.expire_device_commands(uuid) from public, anon, authenticated;

revoke execute on function public.sms_modem_heartbeat(text, jsonb) from public, anon, authenticated;
revoke execute on function public.sms_modem_claim(text, integer) from public, anon, authenticated;
revoke execute on function public.sms_modem_report(text, jsonb) from public, anon, authenticated;
revoke execute on function public.sms_modem_command_done(text, uuid, boolean, text) from public, anon, authenticated;

grant execute on function public.sms_modem_heartbeat(text, jsonb) to service_role;
grant execute on function public.sms_modem_claim(text, integer) to service_role;
grant execute on function public.sms_modem_report(text, jsonb) to service_role;
grant execute on function public.sms_modem_command_done(text, uuid, boolean, text) to service_role;
