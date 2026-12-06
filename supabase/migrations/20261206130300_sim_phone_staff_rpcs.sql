-- SIM phone: what the console's Phone page calls. Reading and replying is for the
-- owner and managers; call forwarding, delivery reports and opt-out edits are
-- owner-only (the same rule as every other SIM modem setting).

create or replace function public.phone_staff_org()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
begin
  if public.jwt_staff_id() is null or public.jwt_org_id() is null
     or not (public.jwt_is_owner() or public.jwt_staff_role() = 'manager'::public.staff_role) then
    raise exception 'Only the owner or a manager can use the phone'
      using errcode = 'insufficient_privilege';
  end if;
  return public.jwt_org_id();
end;
$$;
revoke all on function public.phone_staff_org() from public, anon;
grant execute on function public.phone_staff_org() to authenticated;

-- ---------------------------------------------------------------- conversations
-- One row per number that wrote to the gym or got a message typed on the phone
-- page; reminders and announcements alone do not open a conversation.
create or replace function public.phone_conversations(p_search text default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_digits text := nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]', '', 'g'), '');
  v_out jsonb;
begin
  with msgs as (
    select i.from_msisdn as n, i.received_at as at, i.body, 'in'::text as dir,
           null::text as status, null::text as delivery_status
    from public.sms_inbound i
    where i.org_id = v_org
    union all
    select m.to_address, m.created_at, m.body, 'out', m.status::text, m.delivery_status
    from public.notification_messages m
    where m.org_id = v_org and m.channel = 'sms'::public.notification_channel
      and m.to_address in (
        select i.from_msisdn from public.sms_inbound i where i.org_id = v_org
        union
        select m2.to_address from public.notification_messages m2
        where m2.org_id = v_org and m2.channel = 'sms'::public.notification_channel
          and m2.event = 'custom_message'::public.notification_event
          and m2.dedupe_key like 'phone:%')
  ),
  last_msg as (
    select distinct on (n) n, at, body, dir, status, delivery_status
    from msgs order by n, at desc
  ),
  convo as (
    select l.*,
           (select count(*) from public.sms_inbound i
             where i.org_id = v_org and i.from_msisdn = l.n and i.read_at is null) as unread,
           pm.member_id, pm.visitor_id
    from last_msg l
    left join lateral public.phone_match(v_org, l.n) pm on true
  ),
  named as (
    select c.*, mem.full_name as member_name, vis.full_name as visitor_name
    from convo c
    left join public.members mem on mem.id = c.member_id
    left join public.visitors vis on vis.id = c.visitor_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'msisdn', x.n,
           'member_id', x.member_id, 'member_name', x.member_name,
           'visitor_id', x.visitor_id, 'visitor_name', x.visitor_name,
           'last_at', x.at, 'last_body', left(x.body, 160), 'last_dir', x.dir,
           'last_status', x.status, 'last_delivery', x.delivery_status,
           'unread', x.unread) order by x.at desc), '[]'::jsonb)
    into v_out
  from (
    select * from named nm
    where v_q is null
       or (v_digits is not null and nm.n like '%' || v_digits || '%')
       or nm.member_name ilike '%' || v_q || '%'
       or nm.visitor_name ilike '%' || v_q || '%'
    order by nm.at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) x;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- one thread
create or replace function public.phone_thread(p_msisdn text, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_n text := coalesce(public.normalise_msisdn(p_msisdn),
                       nullif(left(regexp_replace(coalesce(p_msisdn, ''), '[^0-9A-Za-z+]', '', 'g'), 20), ''));
  v_match record;
  v_msgs jsonb;
begin
  if v_n is null then
    raise exception 'Unknown number' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_match from public.phone_match(v_org, v_n);

  select coalesce(jsonb_agg(t.j order by t.at), '[]'::jsonb) into v_msgs
  from (
    select x.at, x.j from (
      select i.received_at as at, jsonb_build_object(
               'id', i.id, 'dir', 'in', 'body', i.body, 'at', i.received_at,
               'parts', i.parts, 'keyword', i.keyword, 'read', i.read_at is not null) as j
      from public.sms_inbound i
      where i.org_id = v_org and i.from_msisdn = v_n
      union all
      select m.created_at, jsonb_build_object(
               'id', m.id, 'dir', 'out', 'body', m.body, 'at', m.created_at,
               'sent_at', m.sent_at, 'status', m.status, 'delivery_status', m.delivery_status,
               'delivered_at', m.delivered_at, 'route', m.route, 'provider', m.provider,
               'event', m.event, 'last_error', m.last_error)
      from public.notification_messages m
      where m.org_id = v_org and m.channel = 'sms'::public.notification_channel
        and m.to_address = v_n
    ) x
    order by x.at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ) t;

  return jsonb_build_object(
    'msisdn', v_n,
    'member', (select jsonb_build_object('id', m.id, 'name', m.full_name, 'code', m.member_code)
               from public.members m where m.id = v_match.member_id),
    'visitor', (select jsonb_build_object('id', v.id, 'name', v.full_name)
                from public.visitors v where v.id = v_match.visitor_id),
    'opted_out', exists (select 1 from public.sms_opt_outs o where o.org_id = v_org and o.msisdn = v_n),
    'messages', v_msgs);
end;
$$;

-- ---------------------------------------------------------------- read state
create or replace function public.phone_mark_read(p_msisdn text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_n integer;
begin
  update public.sms_inbound i
     set read_at = now(), read_by = public.jwt_staff_id()
   where i.org_id = v_org and i.read_at is null
     and i.from_msisdn = coalesce(public.normalise_msisdn(p_msisdn), p_msisdn);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.phone_mark_calls_seen()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_n integer;
begin
  update public.sim_calls c
     set seen_at = now(), seen_by = public.jwt_staff_id()
   where c.org_id = v_org and c.seen_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.phone_unread_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
begin
  return jsonb_build_object(
    'sms', (select count(*) from public.sms_inbound i where i.org_id = v_org and i.read_at is null),
    'calls', (select count(*) from public.sim_calls c where c.org_id = v_org and c.seen_at is null));
end;
$$;

-- ---------------------------------------------------------------- send
create or replace function public.phone_send(p_to text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_to text := public.normalise_msisdn(p_to);
  v_body text := btrim(coalesce(p_body, ''));
  v_match record;
  v_msg public.notification_messages%rowtype;
begin
  if v_to is null then
    raise exception 'Enter a Nepali mobile number (98XXXXXXXX)' using errcode = 'check_violation';
  end if;
  if length(v_body) < 1 then
    raise exception 'Write a message first' using errcode = 'check_violation';
  end if;
  if length(v_body) > 1000 then
    raise exception 'A message is at most 1000 characters' using errcode = 'check_violation';
  end if;

  select * into v_match from public.phone_match(v_org, v_to);

  insert into public.notification_messages (org_id, member_id, visitor_id, channel, event,
                                            to_address, body, dedupe_key, created_by)
  values (v_org, v_match.member_id, v_match.visitor_id, 'sms'::public.notification_channel,
          'custom_message'::public.notification_event, v_to, v_body,
          'phone:' || gen_random_uuid(), public.jwt_staff_id())
  returning * into v_msg;

  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_org, null, public.jwt_staff_id(), auth.uid(), 'INSERT', 'notification_messages',
          v_msg.id::text, null,
          jsonb_build_object('channel', 'sms', 'to', v_to, 'via', 'phone', 'member_id', v_match.member_id));

  -- Replying counts as reading.
  update public.sms_inbound i
     set read_at = now(), read_by = public.jwt_staff_id()
   where i.org_id = v_org and i.from_msisdn = v_to and i.read_at is null;

  return jsonb_build_object('id', v_msg.id, 'status', v_msg.status, 'to', v_to);
end;
$$;

-- ---------------------------------------------------------------- owner settings
-- Commands: argument checks for the call-forwarding kinds.
create or replace function public.queue_device_command(p_device_id uuid, p_command public.device_command_kind,
                                                       p_args jsonb default '{}'::jsonb)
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
  v_after integer;
  v_open integer;
  v_cmd public.device_commands%rowtype;
begin
  if p_command is null then
    raise exception 'Pick a command' using errcode = 'invalid_parameter_value';
  end if;

  if v_device.status <> 'active'::public.device_status then
    raise exception 'This device is disabled' using errcode = 'check_violation';
  end if;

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
  elsif p_command = 'set_call_forward'::public.device_command_kind then
    v_to := public.normalise_msisdn(
      case when jsonb_typeof(p_args -> 'number') = 'string' then p_args ->> 'number' end);
    if v_to is null then
      raise exception 'Enter the Nepali mobile number to forward calls to (98XXXXXXXX)'
        using errcode = 'check_violation';
    end if;
    v_after := case when jsonb_typeof(p_args -> 'after_sec') = 'number'
                    then floor((p_args ->> 'after_sec')::numeric)::integer else 15 end;
    if v_after not between 5 and 30 then
      raise exception 'Ring for 5 to 30 seconds before forwarding' using errcode = 'check_violation';
    end if;
    v_args := jsonb_build_object('number', v_to, 'after_sec', v_after);
  end if;
  -- clear_call_forward, check_call_forward, restart_*: no arguments.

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

-- Save forwarding and tell the SIM. An empty number turns forwarding off.
create or replace function public.set_call_forwarding(p_device_id uuid, p_number text, p_after_sec integer default 15)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
  v_to text := public.normalise_msisdn(p_number);
  v_cmd jsonb;
begin
  if nullif(btrim(coalesce(p_number, '')), '') is not null and v_to is null then
    raise exception 'Enter a Nepali mobile number (98XXXXXXXX)' using errcode = 'check_violation';
  end if;

  if v_to is null then
    v_cmd := public.queue_device_command(v_device.id, 'clear_call_forward'::public.device_command_kind, '{}'::jsonb);
  else
    v_cmd := public.queue_device_command(v_device.id, 'set_call_forward'::public.device_command_kind,
               jsonb_build_object('number', v_to, 'after_sec', coalesce(p_after_sec, 15)));
  end if;

  update public.sms_modems sm
     set forward_number = v_to,
         forward_after_sec = case when v_to is null then sm.forward_after_sec
                                  else coalesce(p_after_sec, 15) end,
         forward_state = 'pending',
         updated_at = now()
   where sm.device_id = v_device.id;

  return v_cmd;
end;
$$;

create or replace function public.set_sms_delivery_reports(p_device_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype := public.sms_modem_manager_device(p_device_id);
begin
  update public.sms_modems sm
     set delivery_reports = coalesce(p_on, true), updated_at = now()
   where sm.device_id = v_device.id;
end;
$$;

-- Opt-outs: the owner can add or remove a number by hand.
create or replace function public.phone_set_opt_out(p_msisdn text, p_out boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_n text := public.normalise_msisdn(p_msisdn);
begin
  if not public.jwt_is_owner() then
    raise exception 'Only the owner can change who gets offers' using errcode = 'insufficient_privilege';
  end if;
  if v_n is null then
    raise exception 'Enter a Nepali mobile number (98XXXXXXXX)' using errcode = 'check_violation';
  end if;
  if coalesce(p_out, true) then
    insert into public.sms_opt_outs (org_id, msisdn, source) values (v_org, v_n, 'staff')
    on conflict (org_id, msisdn) do nothing;
  else
    delete from public.sms_opt_outs o where o.org_id = v_org and o.msisdn = v_n;
  end if;
  insert into public.audit_log (org_id, branch_id, actor_staff_id, actor_auth_user_id,
                                action, entity, entity_id, before, after)
  values (v_org, null, public.jwt_staff_id(), auth.uid(),
          case when coalesce(p_out, true) then 'INSERT' else 'DELETE' end,
          'sms_opt_outs', v_n, null, jsonb_build_object('opted_out', coalesce(p_out, true)));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.phone_conversations(text, integer)',
    'public.phone_thread(text, integer)',
    'public.phone_mark_read(text)',
    'public.phone_mark_calls_seen()',
    'public.phone_unread_counts()',
    'public.phone_send(text, text)',
    'public.queue_device_command(uuid, public.device_command_kind, jsonb)',
    'public.set_call_forwarding(uuid, text, integer)',
    'public.set_sms_delivery_reports(uuid, boolean)',
    'public.phone_set_opt_out(text, boolean)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
