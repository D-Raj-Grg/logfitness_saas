-- The SIM's SMS centre number: read it, and change it if it is wrong.
alter table public.sms_modems add column smsc text;
alter table public.sms_modems add column smsc_checked_at timestamptz;

-- Both functions are patched in place, from their live definitions, so nothing
-- added to them since they were written is lost.
do $patch$
declare
  v_def text;
  v_new text;
begin
  -- queue_device_command: set_smsc is owner only (a wrong number stops every
  -- SMS) and takes a Nepali number, passed to the device as digits.
  v_def := pg_get_functiondef('public.queue_device_command(uuid, public.device_command_kind, jsonb)'::regprocedure);
  v_new := replace(v_def, $a$  end if;

  perform public.expire_device_commands(v_device.id);$a$, $b$  elsif p_command = 'set_smsc'::public.device_command_kind then
    if not public.jwt_is_owner() then
      raise exception 'Only the owner can change the SMS centre number'
        using errcode = 'insufficient_privilege';
    end if;
    v_to := regexp_replace(
      case when jsonb_typeof(p_args -> 'number') = 'string' then p_args ->> 'number' else '' end,
      '[\s+-]', '', 'g');
    if v_to !~ '^977\d{9,10}$' then
      raise exception 'Enter the SMS centre number with +977, like +9779800009000'
        using errcode = 'check_violation';
    end if;
    v_args := jsonb_build_object('number', v_to);
  end if;

  perform public.expire_device_commands(v_device.id);$b$);
  if v_new = v_def then
    raise exception 'queue_device_command did not match the patch';
  end if;
  execute v_new;

  -- sms_modem_command_done: keep what the SIM says it holds.
  v_def := pg_get_functiondef('public.sms_modem_command_done(text, uuid, boolean, text)'::regprocedure);
  v_new := replace(v_def, $a$  elsif v_cmd = 'set_call_forward'::public.device_command_kind then$a$,
    $b$  elsif v_cmd in ('check_smsc'::public.device_command_kind, 'set_smsc'::public.device_command_kind)
        and v_ok and v_result ~ '^\+?\d{7,15}$' then
    update public.sms_modems sm
       set smsc = v_result,
           smsc_checked_at = now()
     where sm.device_id = a.device_id;
  elsif v_cmd = 'set_call_forward'::public.device_command_kind then$b$);
  if v_new = v_def then
    raise exception 'sms_modem_command_done did not match the patch';
  end if;
  execute v_new;
end;
$patch$;
