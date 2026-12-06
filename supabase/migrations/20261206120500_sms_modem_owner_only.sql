-- SIM SMS gateway: owner-only control (security review, 2026-12-06).
--
-- A SIM modem claims SMS for the WHOLE org (every branch), so whoever holds a
-- modem device's key reads every member message. A manager could register a
-- device (or rotate an existing modem's key), flag it as a modem and receive
-- those bodies. Routing SMS is the same power as choosing the paid gateway,
-- which is owner-only (notification_providers), so:
--   1. set_device_sms_modem / update_sms_modem_settings / queue_device_command
--      now require the owner (all three go through sms_modem_manager_device).
--   2. rotate_device_key refuses a non-owner on a device that is an SMS modem.
-- Managers keep everything else about door readers.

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

  if public.jwt_staff_id() is null or not public.jwt_is_owner() then
    raise exception 'Only the owner can change SMS routing or the SIM modem'
      using errcode = 'insufficient_privilege';
  end if;

  return v_device;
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

  update public.devices d
  set key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex'),
      key_prefix = left(v_key, 8)
  where d.id = v_device.id;

  insert into public.device_qr_secrets (device_id, org_id, qr_secret, rotated_at)
  values (v_device.id, v_device.org_id, extensions.gen_random_bytes(32), now())
  on conflict (device_id) do update
  set qr_secret = excluded.qr_secret, rotated_at = now();

  return jsonb_build_object('device_id', v_device.id, 'key', v_key);
end;
$$;
