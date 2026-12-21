-- A new device key no longer locks the door (2026-12-21).
--
-- Turning the SIM modem switch on, or rotating a key, used to replace the key
-- at once: the reader was refused, wiped its offline card list, and nobody got
-- in until it was re-flashed. On 2026-12-20 that took the front desk down for
-- 20 hours after a 14 second on/off.
--
-- Now a new key WAITS (pending_key_hash). The current key keeps working until
-- the reader first connects with the new one; that request promotes it and
-- ends the old key. replace_device_key_now() is the explicit cut-off for a
-- leaked key or a stolen reader.
--
-- What must stay true: a manager may know a reader's key, and an SMS modem key
-- reads every SMS of the org. So SMS also needs key_owner_only: the current key
-- was issued to an owner. A key a manager has seen opens the door and nothing
-- more, whatever sms_modem says.

alter table public.devices
  add column key_owner_only boolean not null default false,
  add column pending_key_hash text,
  add column pending_key_prefix text,
  add column pending_owner_only boolean,
  add column pending_for text,
  add column pending_since timestamptz,
  add column previous_key_hash text,
  add column key_replaced_at timestamptz,
  add column old_key_seen_at timestamptz,
  add constraint devices_pending_key_check check (
    (pending_key_hash is null and pending_key_prefix is null
      and pending_owner_only is null and pending_for is null and pending_since is null)
    or
    (pending_key_hash is not null and pending_key_prefix is not null
      and pending_owner_only is not null and pending_for is not null
      and pending_for in ('rotate', 'sms') and pending_since is not null)
  );

create unique index devices_pending_key_hash_key
  on public.devices (pending_key_hash) where pending_key_hash is not null;

comment on column public.devices.key_owner_only is
  'The current key was issued to an owner. Required, with sms_modem, before the key may touch SMS.';
comment on column public.devices.pending_key_hash is
  'A new key waiting to be flashed. The first request made with it promotes it to key_hash.';
comment on column public.devices.pending_for is
  'Why a key is waiting: rotate, or sms (the SIM modem needs a key only the owner has seen).';
comment on column public.devices.previous_key_hash is
  'The last key that stopped working. Never accepted; only used to say which reader still sends it.';
comment on column public.devices.old_key_seen_at is
  'When a reader was last refused for sending previous_key_hash.';

-- Every modem key so far was issued to an owner: 20261206120600 replaced the
-- key on enable, and rotating a modem key has been owner only since.
update public.devices set key_owner_only = true where sms_modem;

-- ---------------------------------------------------------------------------
-- Called first by every device RPC. Afterwards "key_hash = p_key_hash" is the
-- whole truth, so the RPCs' own lookups stay as they were.
create function public.device_use_key(p_key_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_org_id uuid;
begin
  if p_key_hash is null
     or exists (select 1 from public.devices d where d.key_hash = p_key_hash) then
    return;
  end if;

  update public.devices d
  set previous_key_hash = d.key_hash,
      key_hash = d.pending_key_hash,
      key_prefix = d.pending_key_prefix,
      key_owner_only = d.pending_owner_only,
      key_replaced_at = now(),
      old_key_seen_at = null,
      pending_key_hash = null, pending_key_prefix = null, pending_owner_only = null,
      pending_for = null, pending_since = null
  where d.pending_key_hash = p_key_hash
  returning d.id, d.org_id into v_id, v_org_id;

  if found then
    -- Whoever knew the old key could have read the door-QR secret.
    insert into public.device_qr_secrets (device_id, org_id, qr_secret, rotated_at)
    values (v_id, v_org_id, extensions.gen_random_bytes(32), now())
    on conflict (device_id) do update
    set qr_secret = excluded.qr_secret, rotated_at = now();
    return;
  end if;

  update public.devices d
  set old_key_seen_at = now()
  where d.previous_key_hash = p_key_hash
    and (d.old_key_seen_at is null or d.old_key_seen_at < now() - interval '1 minute');
end;
$$;

revoke execute on function public.device_use_key(text) from public, anon, authenticated;
grant execute on function public.device_use_key(text) to service_role;

-- The bodies are long and otherwise unchanged, so patch the live definitions
-- and stop if one does not look as expected.
do $patch$
declare
  v_fn regprocedure;
  v_def text;
  v_new text;
begin
  foreach v_fn in array array[
    'public.rfid_check_in(text, text, timestamptz)',
    'public.rfid_log_offline(text, jsonb)',
    'public.rfid_poll_unlock(text)',
    'public.rfid_qr_config(text)',
    'public.rfid_sync_cards(text, text, integer)',
    'public.sms_modem_auth(text)'
  ]::regprocedure[] loop
    v_def := pg_get_functiondef(v_fn);
    v_new := regexp_replace(v_def, E'\nbegin\n',
      E'\nbegin\n  perform public.device_use_key(p_key_hash);\n\n');
    if v_new = v_def then raise exception 'could not patch %', v_fn; end if;
    execute v_new;
  end loop;

  -- SMS needs a key only an owner has seen.
  v_def := pg_get_functiondef('public.sms_modem_auth(text)'::regprocedure);
  v_new := replace(v_def, 'd.status, d.sms_modem', 'd.status, (d.sms_modem and d.key_owner_only) as sms_modem');
  if v_new = v_def then raise exception 'could not patch sms_modem_auth'; end if;
  execute v_new;

  -- Until the owner-only key is flashed the SIM cannot send, so an org without
  -- an explicit route must stay on the gateway.
  v_def := pg_get_functiondef('public.sms_route(uuid)'::regprocedure);
  v_new := replace(v_def, 'and d.sms_modem', 'and d.sms_modem and d.key_owner_only');
  if v_new = v_def then raise exception 'could not patch sms_route'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.register_device(uuid, text)'::regprocedure);
  v_new := replace(v_def, 'key_hash, key_prefix, created_by', 'key_hash, key_prefix, key_owner_only, created_by');
  if v_new = v_def then raise exception 'could not patch register_device'; end if;
  v_def := v_new;
  v_new := replace(v_def, 'left(v_key, 8),', E'left(v_key, 8),\n      public.jwt_is_owner(),');
  if v_new = v_def then raise exception 'could not patch register_device'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.update_device(uuid, text, public.device_status)'::regprocedure);
  v_new := replace(v_def, 'to_jsonb(v_device) - ''key_hash''',
    'to_jsonb(v_device) - array[''key_hash'', ''pending_key_hash'', ''previous_key_hash'']');
  if v_new = v_def then raise exception 'could not patch update_device'; end if;
  execute v_new;
end;
$patch$;

-- ---------------------------------------------------------------------------
-- The device, locked, for someone who may change its key.
create function public.lock_device_for_key(p_device_id uuid)
returns public.devices
language plpgsql
set search_path = ''
as $$
declare
  v_device public.devices%rowtype;
begin
  select * into v_device
  from public.devices d
  where d.id = p_device_id and d.org_id = public.jwt_org_id()
  for update;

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

  return v_device;
end;
$$;

revoke execute on function public.lock_device_for_key(uuid) from public, anon, authenticated;

-- Put a new key in waiting and return its plaintext. The caller holds the lock
-- and has checked the role. An earlier waiting key stops being usable.
create function public.set_pending_device_key(p_device public.devices, p_for text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_key text := public.new_device_key();
begin
  update public.devices d
  set previous_key_hash = coalesce(d.pending_key_hash, d.previous_key_hash),
      old_key_seen_at = case when d.pending_key_hash is null then d.old_key_seen_at end,
      pending_key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex'),
      pending_key_prefix = left(v_key, 8),
      pending_owner_only = public.jwt_is_owner(),
      pending_for = p_for,
      pending_since = now()
  where d.id = p_device.id;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (p_device.org_id, p_device.branch_id, public.jwt_staff_id(), auth.uid(),
          'UPDATE', 'devices', p_device.id::text,
          jsonb_build_object('pending_key_prefix', p_device.pending_key_prefix),
          jsonb_build_object('pending_key_prefix', left(v_key, 8), 'pending_for', p_for));
  return v_key;
end;
$$;

revoke execute on function public.set_pending_device_key(public.devices, text) from public, anon, authenticated;

create or replace function public.rotate_device_key(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.lock_device_for_key(p_device_id);
  v_key text;
begin
  -- A modem still waiting for its owner-only key goes on waiting for that.
  v_key := public.set_pending_device_key(
    v_device,
    case when v_device.sms_modem and not v_device.key_owner_only then 'sms' else 'rotate' end
  );
  return jsonb_build_object('device_id', v_device.id, 'key', v_key, 'pending', true);
end;
$$;

-- The cut-off: the current key, and any waiting one, stop now. The door stays
-- shut to cards until the reader is flashed with the returned key.
create function public.replace_device_key_now(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.lock_device_for_key(p_device_id);
  v_key text := public.new_device_key();
begin
  update public.devices d
  set previous_key_hash = d.key_hash,
      key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex'),
      key_prefix = left(v_key, 8),
      key_owner_only = public.jwt_is_owner(),
      key_replaced_at = now(),
      old_key_seen_at = null,
      pending_key_hash = null, pending_key_prefix = null, pending_owner_only = null,
      pending_for = null, pending_since = null
  where d.id = v_device.id;

  insert into public.device_qr_secrets (device_id, org_id, qr_secret, rotated_at)
  values (v_device.id, v_device.org_id, extensions.gen_random_bytes(32), now())
  on conflict (device_id) do update
  set qr_secret = excluded.qr_secret, rotated_at = now();

  return jsonb_build_object('device_id', v_device.id, 'key', v_key, 'pending', false);
end;
$$;

-- Drop a waiting key. If it was for the SIM, the SIM switch goes off with it.
create function public.cancel_pending_device_key(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.lock_device_for_key(p_device_id);
  v_sms boolean := v_device.pending_for = 'sms';
begin
  if v_device.pending_key_hash is null then
    raise exception 'No new key is waiting: the reader may already be using it'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  update public.devices d
  set previous_key_hash = d.pending_key_hash,
      old_key_seen_at = null,
      sms_modem = d.sms_modem and not v_sms,
      pending_key_hash = null, pending_key_prefix = null, pending_owner_only = null,
      pending_for = null, pending_since = null
  where d.id = v_device.id;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_device.org_id, v_device.branch_id, public.jwt_staff_id(), auth.uid(),
          'UPDATE', 'devices', v_device.id::text,
          jsonb_build_object('pending_key_prefix', v_device.pending_key_prefix,
                             'pending_for', v_device.pending_for,
                             'sms_modem', v_device.sms_modem),
          jsonb_build_object('pending_key_prefix', null,
                             'sms_modem', v_device.sms_modem and not v_sms));

  return jsonb_build_object('device_id', v_device.id,
                            'sms_modem', v_device.sms_modem and not v_sms);
end;
$$;

-- On: a key only the owner has seen is needed. If the current one qualifies
-- nothing changes at the door; otherwise a new one waits and SMS starts once it
-- is flashed. Off: a key still waiting for the SIM is dropped.
create or replace function public.set_device_sms_modem(p_device_id uuid, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_before boolean;
  v_key text;
  v_out jsonb;
begin
  if p_on is null then
    raise exception 'Say whether the device carries a SIM' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_device from public.devices d where d.id = v_device.id for update;
  v_before := v_device.sms_modem;

  if p_on and not v_before then
    if not v_device.key_owner_only then
      v_key := public.set_pending_device_key(v_device, 'sms');
    elsif v_device.pending_owner_only is false then
      -- A manager's waiting key would take SMS away again when flashed.
      update public.devices d
      set previous_key_hash = d.pending_key_hash,
          old_key_seen_at = null,
          pending_key_hash = null, pending_key_prefix = null, pending_owner_only = null,
          pending_for = null, pending_since = null
      where d.id = v_device.id;
    end if;
  elsif not p_on and v_device.pending_for = 'sms' then
    update public.devices d
    set previous_key_hash = d.pending_key_hash,
        old_key_seen_at = null,
        pending_key_hash = null, pending_key_prefix = null, pending_owner_only = null,
        pending_for = null, pending_since = null
    where d.id = v_device.id;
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
            jsonb_build_object('sms_modem', v_before),
            jsonb_build_object('sms_modem', p_on, 'new_key_waiting', v_key is not null));
  end if;

  v_out := to_jsonb(v_device) - array['key_hash', 'pending_key_hash', 'previous_key_hash'];
  if v_key is not null then
    v_out := v_out || jsonb_build_object('key', v_key);
  end if;
  return v_out;
end;
$$;

revoke execute on function public.replace_device_key_now(uuid) from public, anon;
revoke execute on function public.cancel_pending_device_key(uuid) from public, anon;
grant execute on function public.replace_device_key_now(uuid) to authenticated;
grant execute on function public.cancel_pending_device_key(uuid) to authenticated;
