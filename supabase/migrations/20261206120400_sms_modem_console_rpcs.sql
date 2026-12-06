-- SIM SMS gateway, part 5 of 5: the console RPCs.
--
-- Owner, or a manager who reaches the device's branch -- the same gate as
-- update_device. Every change writes an audit_log row by hand (devices_audit
-- only fires on the human-edited key/name/status columns, and sms_modems /
-- device_commands have no id-keyed audit trigger).

-- Internal: the caller's device, or an exception.
create or replace function public.sms_modem_manager_device(p_device_id uuid)
returns public.devices
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_device public.devices%rowtype;
begin
  select * into v_device
  from public.devices d
  where d.id = p_device_id and d.org_id = public.jwt_org_id();

  if not found or not public.has_branch_access(v_device.branch_id) then
    raise exception 'Device not found' using errcode = 'no_data_found';
  end if;

  if public.jwt_staff_id() is null
     or not (
       public.jwt_is_owner()
       or public.jwt_staff_role() = 'manager'::public.staff_role
     )
  then
    raise exception 'Only an owner or manager can change a device'
      using errcode = 'insufficient_privilege';
  end if;

  return v_device;
end;
$$;

-- Toggle "this reader carries a SIM". Turning it on creates the sms_modems row
-- with defaults; turning it off keeps the row (settings survive a re-enable)
-- but routing ignores a device whose sms_modem is false.
create or replace function public.set_device_sms_modem(p_device_id uuid, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_before boolean := v_device.sms_modem;
begin
  if p_on is null then
    raise exception 'Say whether the device carries a SIM' using errcode = 'invalid_parameter_value';
  end if;

  update public.devices d set sms_modem = p_on where d.id = v_device.id
  returning * into v_device;

  if p_on then
    insert into public.sms_modems (device_id, org_id)
    values (v_device.id, v_device.org_id)
    on conflict (device_id) do nothing;
  end if;

  if v_before is distinct from p_on then
    insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                  action, entity, entity_id, before, after)
    values (v_device.org_id, v_device.branch_id, public.jwt_staff_id(), auth.uid(),
            'UPDATE', 'devices', v_device.id::text,
            jsonb_build_object('sms_modem', v_before), jsonb_build_object('sms_modem', p_on));
  end if;

  return to_jsonb(v_device) - 'key_hash';
end;
$$;

-- Modem settings. A null argument means "leave as is"; p_balance_ussd = ''
-- clears the USSD code.
create or replace function public.update_sms_modem_settings(
  p_device_id uuid,
  p_enabled boolean default null,
  p_daily_limit integer default null,
  p_fallback_after_min integer default null,
  p_max_sim_attempts integer default null,
  p_balance_ussd text default null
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
                             else nullif(v_ussd, '') end
   where sm.device_id = v_device.id
  returning * into v_after;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_device.org_id, v_device.branch_id, public.jwt_staff_id(), auth.uid(),
          'UPDATE', 'sms_modems', v_device.id::text,
          jsonb_build_object('enabled', v_before.enabled, 'daily_limit', v_before.daily_limit,
                             'fallback_after_min', v_before.fallback_after_min,
                             'max_sim_attempts', v_before.max_sim_attempts,
                             'balance_ussd', v_before.balance_ussd),
          jsonb_build_object('enabled', v_after.enabled, 'daily_limit', v_after.daily_limit,
                             'fallback_after_min', v_after.fallback_after_min,
                             'max_sim_attempts', v_after.max_sim_attempts,
                             'balance_ussd', v_after.balance_ussd));

  return to_jsonb(v_after);
end;
$$;

-- Queue a command for the modem's next heartbeat (within ~60 s).
create or replace function public.queue_device_command(
  p_device_id uuid,
  p_command public.device_command_kind,
  p_args jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_modem public.sms_modems%rowtype;
  v_args jsonb := '{}'::jsonb;
  v_to text;
  v_body text;
  v_open integer;
  v_cmd public.device_commands%rowtype;
begin
  if p_command is null then
    raise exception 'Pick a command' using errcode = 'invalid_parameter_value';
  end if;

  if v_device.status <> 'active'::public.device_status then
    raise exception 'This device is disabled' using errcode = 'check_violation';
  end if;

  -- Commands reach a device only through sms_modem_heartbeat, so every kind
  -- needs a SIM modem device.
  if not v_device.sms_modem then
    raise exception 'This device is not set up as a SIM modem' using errcode = 'check_violation';
  end if;

  select * into v_modem from public.sms_modems sm where sm.device_id = v_device.id;

  if p_command = 'test_sms'::public.device_command_kind then
    v_to := public.normalise_msisdn(
      case when jsonb_typeof(p_args -> 'to') = 'string' then p_args ->> 'to' end);
    if v_to is null then
      raise exception 'Enter a Nepali mobile number (98XXXXXXXX)' using errcode = 'check_violation';
    end if;
    v_body := case when jsonb_typeof(p_args -> 'body') = 'string'
                   then nullif(btrim(p_args ->> 'body'), '') end;
    if v_body is null then
      v_body := 'Test SMS from ' || coalesce(
        (select o.name from public.orgs o where o.id = v_device.org_id), 'your gym');
    end if;
    if length(v_body) > 320 then
      raise exception 'A test SMS is at most 320 characters' using errcode = 'check_violation';
    end if;
    v_args := jsonb_build_object('to', v_to, 'body', v_body);
  elsif p_command = 'check_balance'::public.device_command_kind then
    if v_modem.balance_ussd is null then
      raise exception 'Set the balance USSD code (like *400#) first' using errcode = 'check_violation';
    end if;
    v_args := jsonb_build_object('ussd', v_modem.balance_ussd);
  end if;

  perform public.expire_device_commands(v_device.id);

  select count(*) into v_open
  from public.device_commands c
  where c.device_id = v_device.id
    and c.status in ('queued'::public.device_command_status, 'picked'::public.device_command_status);
  if v_open >= 5 then
    raise exception 'Five commands are already waiting for this device' using errcode = 'check_violation';
  end if;

  insert into public.device_commands (org_id, device_id, command, args, created_by)
  values (v_device.org_id, v_device.id, p_command, v_args, public.jwt_staff_id())
  returning * into v_cmd;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_device.org_id, v_device.branch_id, public.jwt_staff_id(), auth.uid(),
          'INSERT', 'device_commands', v_cmd.id::text, null, to_jsonb(v_cmd));

  return to_jsonb(v_cmd);
end;
$$;

revoke execute on function public.sms_modem_manager_device(uuid) from public, anon, authenticated;
revoke execute on function public.set_device_sms_modem(uuid, boolean) from public, anon;
revoke execute on function public.update_sms_modem_settings(uuid, boolean, integer, integer, integer, text) from public, anon;
revoke execute on function public.queue_device_command(uuid, public.device_command_kind, jsonb) from public, anon;

grant execute on function public.set_device_sms_modem(uuid, boolean) to authenticated;
grant execute on function public.update_sms_modem_settings(uuid, boolean, integer, integer, integer, text) to authenticated;
grant execute on function public.queue_device_command(uuid, public.device_command_kind, jsonb) to authenticated;
