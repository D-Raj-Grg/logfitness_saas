-- SIM phone: what the modem uploads (inbound SMS, delivery reports, calls), the
-- report change that keeps each part's TP-MR, the heartbeat's new fields and the
-- call-forwarding command results. service_role only, like every device RPC.

-- ---------------------------------------------------------------- helpers
-- Who a number belongs to: a member (not archived first), else a visitor.
create or replace function public.phone_match(p_org_id uuid, p_msisdn text,
                                              out member_id uuid, out visitor_id uuid)
returns record
language sql
stable
set search_path = ''
as $$
  select
    (select m.id from public.members m
      where m.org_id = p_org_id and public.normalise_msisdn(m.phone) = p_msisdn
      order by (m.archived_at is null) desc, m.created_at desc limit 1),
    (select v.id from public.visitors v
      where v.org_id = p_org_id and public.normalise_msisdn(v.phone) = p_msisdn
        and not exists (select 1 from public.members m
                         where m.org_id = p_org_id and public.normalise_msisdn(m.phone) = p_msisdn)
      order by v.created_at desc limit 1);
$$;

-- An SMS from the gym that no staff member typed (STOP/START confirmations).
create or replace function public.phone_queue_system_sms(p_org_id uuid, p_to text, p_body text,
                                                         p_member_id uuid, p_dedupe text)
returns void
language sql
set search_path = ''
as $$
  insert into public.notification_messages (org_id, member_id, channel, event, to_address, body, dedupe_key)
  values (p_org_id, p_member_id, 'sms'::public.notification_channel,
          'custom_message'::public.notification_event, p_to, p_body, p_dedupe)
  on conflict (org_id, dedupe_key) do nothing;
$$;

-- Store one whole inbound SMS: match the sender, apply STOP / START.
create or replace function public.phone_store_inbound(p_org_id uuid, p_device_id uuid, p_from text,
                                                      p_body text, p_parts integer, p_at timestamptz)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_m record;
  v_word text := upper(btrim(regexp_replace(coalesce(p_body, ''), '[[:space:][:punct:]]+$', '')));
  v_keyword text;
  v_id uuid;
  v_org text;
begin
  select * into v_m from public.phone_match(p_org_id, p_from);

  if v_word in ('STOP', 'UNSUBSCRIBE', 'BAND', 'STOP ALL') or btrim(p_body) = 'बन्द' then
    v_keyword := 'stop';
  elsif v_word in ('START', 'SUBSCRIBE') then
    v_keyword := 'start';
  end if;

  insert into public.sms_inbound (org_id, device_id, from_msisdn, body, parts, keyword,
                                  member_id, visitor_id, received_at)
  values (p_org_id, p_device_id, p_from, left(coalesce(p_body, ''), 4000), p_parts, v_keyword,
          v_m.member_id, v_m.visitor_id, p_at)
  returning id into v_id;

  -- Keywords count only from a Nepali mobile number we can text back.
  if v_keyword is not null and p_from ~ '^9[0-9]{9}$' then
    select o.name into v_org from public.orgs o where o.id = p_org_id;
    if v_keyword = 'stop' then
      insert into public.sms_opt_outs (org_id, msisdn, source)
      values (p_org_id, p_from, 'sms_stop')
      on conflict (org_id, msisdn) do nothing;
      if found then
        perform public.phone_queue_system_sms(p_org_id, p_from,
          'You will not get offers from ' || coalesce(v_org, 'the gym')
          || ' any more. Reply START to get them again.',
          v_m.member_id, 'phone:stop:' || v_id);
      end if;
    else
      delete from public.sms_opt_outs o where o.org_id = p_org_id and o.msisdn = p_from;
      if found then
        perform public.phone_queue_system_sms(p_org_id, p_from,
          'You will get offers from ' || coalesce(v_org, 'the gym')
          || ' again. Reply STOP to stop them.',
          v_m.member_id, 'phone:start:' || v_id);
      end if;
    end if;
  end if;

  return v_id;
end;
$$;

-- Assemble multipart SMS that are complete, or older than 10 minutes.
create or replace function public.phone_assemble_parts(p_device_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  g record;
  v_n integer := 0;
begin
  for g in
    select p.org_id, p.from_msisdn, p.concat_ref, p.total,
           count(*) as got, min(p.received_at) as first_at,
           string_agg(p.body, '' order by p.seq) as body_complete
    from public.sms_inbound_parts p
    where p.device_id = p_device_id
    group by p.org_id, p.from_msisdn, p.concat_ref, p.total
    having count(*) >= p.total or min(p.received_at) < now() - interval '10 minutes'
  loop
    perform public.phone_store_inbound(
      g.org_id, p_device_id, g.from_msisdn,
      case when g.got >= g.total then g.body_complete
           else (select string_agg(coalesce(p.body, '[part missing]'), '' order by s.seq)
                 from generate_series(1, g.total) s(seq)
                 left join public.sms_inbound_parts p
                   on p.device_id = p_device_id and p.from_msisdn = g.from_msisdn
                  and p.concat_ref = g.concat_ref and p.total = g.total and p.seq = s.seq)
      end,
      g.total, g.first_at);
    delete from public.sms_inbound_parts p
     where p.device_id = p_device_id and p.from_msisdn = g.from_msisdn
       and p.concat_ref = g.concat_ref and p.total = g.total;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.phone_match(uuid, text) from public, anon, authenticated;
revoke all on function public.phone_queue_system_sms(uuid, text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.phone_store_inbound(uuid, uuid, text, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.phone_assemble_parts(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- upload
-- p_items: what the Edge Function decoded, at most 10, each with a `hash`:
--   {k:'sms', hash, from, text, at, concat?:{ref,total,seq}}
--   {k:'dlr', hash, to, mr, st, at}
--   {k:'call', hash, from, at, end, rings}
--   {k:'bad', hash}                         (undecodable: taken, dropped)
create or replace function public.sms_modem_inbound(p_key_hash text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  it jsonb;
  v_k text;
  v_hash text;
  v_at timestamptz;
  v_from text;
  v_to text;
  v_mr integer;
  v_st integer;
  v_total integer;
  v_seq integer;
  v_ref integer;
  v_msg record;
  v_done smallint[];
  v_match record;
  v_forward text;
  v_accepted integer := 0;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    return jsonb_build_object('decision', 'ok', 'accepted', 0);
  end if;

  for it in
    select e.value from jsonb_array_elements(p_items) with ordinality e(value, n)
    order by e.n limit 10
  loop
    if jsonb_typeof(it) <> 'object' then
      continue;
    end if;
    v_k := it ->> 'k';
    v_hash := left(coalesce(it ->> 'hash', ''), 128);
    if v_k not in ('sms', 'dlr', 'call', 'bad') or v_hash = '' then
      continue;
    end if;

    insert into public.sms_modem_receipts (device_id, item_hash)
    values (a.device_id, v_k || ':' || v_hash)
    on conflict do nothing;
    v_accepted := v_accepted + 1;
    if not found then
      continue;  -- already taken on an earlier try
    end if;

    -- The device clock, if it is believable; else now.
    v_at := case when jsonb_typeof(it -> 'at') = 'number'
                  and (it ->> 'at')::numeric between extract(epoch from now() - interval '30 days')
                                                and extract(epoch from now() + interval '1 day')
                 then to_timestamp((it ->> 'at')::numeric) else now() end;

    if v_k = 'sms' then
      v_from := coalesce(public.normalise_msisdn(it ->> 'from'),
                         nullif(left(regexp_replace(coalesce(it ->> 'from', ''), '[^0-9A-Za-z+]', '', 'g'), 20), ''),
                         'unknown');
      if length(v_from) < 3 then v_from := 'unknown'; end if;
      v_total := case when jsonb_typeof(it #> '{concat,total}') = 'number' then (it #>> '{concat,total}')::integer end;
      v_seq := case when jsonb_typeof(it #> '{concat,seq}') = 'number' then (it #>> '{concat,seq}')::integer end;
      v_ref := case when jsonb_typeof(it #> '{concat,ref}') = 'number' then (it #>> '{concat,ref}')::integer end;

      if v_total between 2 and 20 and v_seq between 1 and v_total and v_ref is not null then
        insert into public.sms_inbound_parts (org_id, device_id, from_msisdn, concat_ref, total, seq, body, received_at)
        values (a.org_id, a.device_id, v_from, v_ref, v_total, v_seq,
                left(coalesce(it ->> 'text', ''), 1000), v_at)
        on conflict (device_id, from_msisdn, concat_ref, total, seq) do nothing;
      else
        perform public.phone_store_inbound(a.org_id, a.device_id, v_from,
                                           left(coalesce(it ->> 'text', ''), 4000), 1, v_at);
      end if;

    elsif v_k = 'dlr' then
      v_to := public.normalise_msisdn(it ->> 'to');
      v_mr := case when jsonb_typeof(it -> 'mr') = 'number' then (it ->> 'mr')::integer end;
      v_st := case when jsonb_typeof(it -> 'st') = 'number' then (it ->> 'st')::integer end;
      if v_to is null or v_mr is null or v_st is null or v_st between 32 and 63
         or v_mr not between 0 and 255 then
        continue;  -- unknown, or the network is still trying
      end if;

      select m.id, m.sim_refs, m.sim_refs_done into v_msg
      from public.notification_messages m
      where m.device_id = a.device_id
        and m.route = 'sim'
        and m.sim_refs is not null
        and m.to_address = v_to
        and v_mr::smallint = any (m.sim_refs)
        and m.sent_at > now() - interval '3 days'
        and m.delivery_status is distinct from 'failed'
      order by m.sent_at desc
      limit 1
      for update;
      if not found then
        continue;
      end if;

      if v_st = 0 then
        v_done := array(select distinct x from unnest(v_msg.sim_refs_done || v_mr::smallint) x order by x);
        update public.notification_messages m
           set sim_refs_done = v_done,
               delivery_status = case when v_msg.sim_refs <@ v_done then 'delivered' else 'pending' end,
               delivered_at = case when v_msg.sim_refs <@ v_done then coalesce(m.delivered_at, v_at) else m.delivered_at end
         where m.id = v_msg.id;
      elsif v_st >= 64 then
        update public.notification_messages m
           set delivery_status = 'failed',
               last_error = coalesce(m.last_error, 'Not delivered (network status ' || v_st || ')')
         where m.id = v_msg.id;
      end if;

    elsif v_k = 'call' then
      v_from := coalesce(public.normalise_msisdn(it ->> 'from'),
                         nullif(left(regexp_replace(coalesce(it ->> 'from', ''), '[^0-9+]', '', 'g'), 20), ''));
      select * into v_match from public.phone_match(a.org_id, v_from);
      select case when sm.forward_state = 'on' then sm.forward_number end into v_forward
      from public.sms_modems sm where sm.device_id = a.device_id;
      insert into public.sim_calls (org_id, device_id, from_msisdn, member_id, visitor_id,
                                    started_at, ended_at, rings, forward_to)
      values (a.org_id, a.device_id, v_from, v_match.member_id, v_match.visitor_id, v_at,
              case when jsonb_typeof(it -> 'end') = 'number'
                    and (it ->> 'end')::numeric >= extract(epoch from v_at)
                    and (it ->> 'end')::numeric <= extract(epoch from v_at) + 3600
                   then to_timestamp((it ->> 'end')::numeric) end,
              case when jsonb_typeof(it -> 'rings') = 'number'
                   then least(greatest((it ->> 'rings')::numeric, 0), 1000)::integer else 0 end,
              v_forward);
    end if;
  end loop;

  perform public.phone_assemble_parts(a.device_id);

  -- Receipts only need to outlive the device's retries.
  delete from public.sms_modem_receipts r
   where r.device_id = a.device_id and r.created_at < now() - interval '30 days';

  return jsonb_build_object('decision', 'ok', 'accepted', v_accepted);
end;
$$;

revoke all on function public.sms_modem_inbound(text, jsonb) from public, anon, authenticated;
grant execute on function public.sms_modem_inbound(text, jsonb) to service_role;

-- ---------------------------------------------------------------- report: keep TP-MRs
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
  v_ref text;
  v_refs smallint[];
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
      v_ref := public.sms_modem_text(r -> 'ref', 100);
      -- "12,13,14": each part's TP-MR, for matching delivery reports.
      v_refs := array(
        select btrim(x)::smallint
        from unnest(string_to_array(coalesce(v_ref, ''), ',')) with ordinality t(x, n)
        where btrim(x) ~ '^[0-9]{1,3}$' and btrim(x)::integer between 0 and 255
        order by n limit 10);
      update public.notification_messages m
         set status = 'sent'::public.notification_status,
             provider_message_id = v_ref,
             sim_refs = case when cardinality(v_refs) > 0 then v_refs end,
             sim_refs_done = '{}',
             delivery_status = case when cardinality(v_refs) > 0 then 'pending' end,
             delivered_at = null,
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

-- ---------------------------------------------------------------- heartbeat: new fields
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
    'forward', jsonb_build_object('number', v_m.forward_number,
                                  'after_sec', v_m.forward_after_sec,
                                  'state', v_m.forward_state),
    'commands', v_cmds
  );
end;
$$;

-- ---------------------------------------------------------------- command results
create or replace function public.sms_modem_command_done(p_key_hash text, p_id uuid, p_ok boolean, p_result text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_cmd public.device_command_kind;
  v_result text := nullif(left(btrim(regexp_replace(coalesce(p_result, ''), '[[:cntrl:]]', ' ', 'g')), 500), '');
  v_ok boolean := coalesce(p_ok, false);
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  update public.device_commands c
     set status = case when v_ok then 'done'::public.device_command_status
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

  if v_cmd = 'check_balance'::public.device_command_kind and v_ok and v_result is not null then
    update public.sms_modems sm
       set balance_text = left(v_result, 160),
           balance_at = now()
     where sm.device_id = a.device_id;
  elsif v_cmd = 'set_call_forward'::public.device_command_kind then
    update public.sms_modems sm
       set forward_state = case when v_ok then 'on' else 'failed' end,
           forward_checked_at = now()
     where sm.device_id = a.device_id;
  elsif v_cmd = 'clear_call_forward'::public.device_command_kind then
    update public.sms_modems sm
       set forward_state = case when v_ok then 'off' else 'failed' end,
           forward_checked_at = now()
     where sm.device_id = a.device_id;
  elsif v_cmd = 'check_call_forward'::public.device_command_kind and v_ok then
    update public.sms_modems sm
       set forward_state = case when lower(coalesce(v_result, '')) like 'on%' then 'on' else 'off' end,
           forward_checked_at = now()
     where sm.device_id = a.device_id;
  end if;

  return jsonb_build_object('decision', 'ok', 'updated', 1);
end;
$$;

revoke all on function public.sms_modem_report(text, jsonb) from public, anon, authenticated;
revoke all on function public.sms_modem_heartbeat(text, jsonb) from public, anon, authenticated;
revoke all on function public.sms_modem_command_done(text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.sms_modem_report(text, jsonb) to service_role;
grant execute on function public.sms_modem_heartbeat(text, jsonb) to service_role;
grant execute on function public.sms_modem_command_done(text, uuid, boolean, text) to service_role;
