-- SIM SMS gateway: a device becomes a modem only with a key nobody else saw
-- (security review, 2026-12-06).
--
-- Managers register door readers and see their keys. If the owner later flags
-- such a reader as an SMS modem, that manager would still hold a key that now
-- reads every SMS of the org. So turning sms_modem ON (false -> true) replaces
-- the key and the door-QR secret, and returns the new key to the owner (the
-- only role allowed to call this, see 20261206120500). The device must be
-- re-flashed with that key; until then it is refused (door taps included).
-- Turning it OFF keeps the key. No device had sms_modem = true when this was
-- applied, so no existing modem key needs a one-off rotation.

create or replace function public.set_device_sms_modem(p_device_id uuid, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_before boolean := v_device.sms_modem;
  v_key text;
  v_out jsonb;
begin
  if p_on is null then
    raise exception 'Say whether the device carries a SIM' using errcode = 'invalid_parameter_value';
  end if;

  if p_on and not v_before then
    v_key := public.new_device_key();
    update public.devices d
    set sms_modem = true,
        key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex'),
        key_prefix = left(v_key, 8)
    where d.id = v_device.id
    returning * into v_device;

    insert into public.device_qr_secrets (device_id, org_id, qr_secret, rotated_at)
    values (v_device.id, v_device.org_id, extensions.gen_random_bytes(32), now())
    on conflict (device_id) do update
    set qr_secret = excluded.qr_secret, rotated_at = now();
  else
    update public.devices d set sms_modem = p_on where d.id = v_device.id
    returning * into v_device;
  end if;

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
            jsonb_build_object('sms_modem', v_before),
            jsonb_build_object('sms_modem', p_on, 'key_rotated', v_key is not null));
  end if;

  v_out := to_jsonb(v_device) - 'key_hash';
  if v_key is not null then
    v_out := v_out || jsonb_build_object('key', v_key);
  end if;
  return v_out;
end;
$$;
