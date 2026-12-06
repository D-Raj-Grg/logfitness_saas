-- SIM phone: a text sender name is never a phone number (security review,
-- 2026-12-06). An SMS can arrive with an alphanumeric sender ("NTC", or one
-- spelled as digits like "9812345678" by a bulk-SMS service). The Edge Function
-- flags those (`alpha`), and they are kept under a key that starts with a
-- letter: they never match a member, never count as STOP/START, and their
-- thread is never merged with the real number's.

-- What an inbound sender is stored as.
create or replace function public.phone_sender_key(p_from text, p_alpha boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_alpha then
      -- Letters first, so normalise_msisdn and the STOP rule never see a number.
      'ID' || coalesce(nullif(left(regexp_replace(coalesce(p_from, ''), '[^0-9A-Za-z]', '', 'g'), 18), ''), 'unknown')
    else coalesce(public.normalise_msisdn(p_from),
                  case when length(regexp_replace(coalesce(p_from, ''), '[^0-9A-Za-z+]', '', 'g')) >= 3
                       then left(regexp_replace(p_from, '[^0-9A-Za-z+]', '', 'g'), 20) end,
                  'unknown')
  end;
$$;

-- A thread key from the console: a number is normalised, a sender name is not.
create or replace function public.phone_thread_key(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_key, '') ~ '[A-Za-z]'
      then nullif(left(regexp_replace(p_key, '[^0-9A-Za-z+]', '', 'g'), 20), '')
    else coalesce(public.normalise_msisdn(p_key),
                  nullif(left(regexp_replace(coalesce(p_key, ''), '[^0-9A-Za-z+]', '', 'g'), 20), ''))
  end;
$$;

revoke all on function public.phone_sender_key(text, boolean) from public, anon, authenticated;
revoke all on function public.phone_thread_key(text) from public, anon, authenticated;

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
      v_from := public.phone_sender_key(it ->> 'from', coalesce((it ->> 'alpha')::boolean, false));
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

create or replace function public.phone_thread(p_msisdn text, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := public.phone_staff_org();
  v_n text := public.phone_thread_key(p_msisdn);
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
     and i.from_msisdn = public.phone_thread_key(p_msisdn);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


revoke all on function public.sms_modem_inbound(text, jsonb) from public, anon, authenticated;
grant execute on function public.sms_modem_inbound(text, jsonb) to service_role;
