-- SIM SMS gateway: close a race between a manager's key rotation and the
-- owner turning the same reader into a modem (security review, 2026-12-06).
-- set_device_sms_modem decides under a row lock; rotate_device_key re-checks
-- "not a modem, or owner" inside its UPDATE (which re-reads a row that was
-- changed while it waited), so a manager-held key cannot end up on a modem.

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

  -- Decide under the row lock: a concurrent rotate_device_key (or a second
  -- toggle) waits, and sees sms_modem = true once this commits.
  select * into v_device from public.devices d where d.id = v_device.id for update;
  v_before := v_device.sms_modem;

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

create or replace function public.rotate_device_key(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype;
  v_key text;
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
    raise exception 'Only an owner or manager can rotate a device key'
      using errcode = 'insufficient_privilege';
  end if;

  -- The key of an SMS modem reads every SMS of the org: owner only.
  if v_device.sms_modem and not public.jwt_is_owner() then
    raise exception 'Only the owner can rotate the key of an SMS modem device'
      using errcode = 'insufficient_privilege';
  end if;

  v_key := public.new_device_key();

  -- Re-checked inside the UPDATE: it waits on a concurrent set_device_sms_modem
  -- and re-reads the row, so a key a non-owner gets can never land on a modem.
  update public.devices d
  set key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex'),
      key_prefix = left(v_key, 8)
  where d.id = v_device.id
    and (not d.sms_modem or public.jwt_is_owner());
  if not found then
    raise exception 'Only the owner can rotate the key of an SMS modem device'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.device_qr_secrets (device_id, org_id, qr_secret, rotated_at)
  values (v_device.id, v_device.org_id, extensions.gen_random_bytes(32), now())
  on conflict (device_id) do update
  set qr_secret = excluded.qr_secret, rotated_at = now();

  return jsonb_build_object('device_id', v_device.id, 'key', v_key);
end;
$$;
