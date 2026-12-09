-- SMS: one route per gym, no fallback (2026-12-10).
--
-- Why: outbound SMS had two consumers on one queue -- the SIM modem
-- (sms_modem_claim) and the per-minute paid-gateway batch
-- (send_notification_batch). sms_left_for_sim kept a row for the SIM only while
-- the modem was online, the row was younger than fallback_after_min and under
-- max_sim_attempts; otherwise the gateway took it. A real welcome SMS went to
-- Sparrow (no token -> skipped) because the SIM was off for one minute, and
-- "Send again" never returned a row to the SIM because it did not reset
-- created_at / sim_attempts / route / provider.
--
-- The owner decided: NO FALLBACK. One org setting picks the route:
--   orgs.settings.sms_route         'sim' | 'gateway'
--   orgs.settings.sms_retry_max     1..10, default 4  (tries before 'failed')
--   orgs.settings.sms_give_up_hours 1..72, default 24 (queued this long -> 'failed')
-- all written only through set_org_setting (owner only).
--
-- A SIM-route SMS waits for the SIM however long it is off, up to the give-up
-- window; a gateway-route SMS never touches the SIM. sms_modems.fallback_after_min
-- and max_sim_attempts stay (update_sms_modem_settings keeps its signature) but
-- nothing reads them any more.
--
-- Contract: docs/sms-modem.md "Routing".

-- 1. The retry window --------------------------------------------------------------
-- created_at is history; the give-up clock needs to restart on "Send again".
alter table public.notification_messages
  add column retry_window_started_at timestamptz not null default now();

-- Backfill without bumping updated_at on every historic row.
alter table public.notification_messages disable trigger notification_messages_set_updated_at;
update public.notification_messages set retry_window_started_at = created_at;
alter table public.notification_messages enable trigger notification_messages_set_updated_at;

comment on column public.notification_messages.retry_window_started_at is
  'Start of the give-up window (orgs.settings.sms_give_up_hours). created_at at insert; reset by retry_notification.';

-- 2. Settings readers --------------------------------------------------------------

-- The org's SMS route. The stored setting wins; when absent, 'sim' if the org
-- has an enabled modem on an active device flagged sms_modem, else 'gateway'.
-- SECURITY INVOKER on purpose: orgs, sms_modems and devices are RLS-protected
-- (staff read their own org only), so staff of another org get NULL -- the
-- orgs row is invisible to them. Definer callers (batch, claim, report) run as
-- the owner and see every org.
create or replace function public.sms_route(p_org_id uuid)
returns text
language sql
stable
security invoker
set search_path to ''
as $$
  select case
           when o.settings ->> 'sms_route' in ('sim', 'gateway') then o.settings ->> 'sms_route'
           when exists (
             select 1
             from public.sms_modems sm
             join public.devices d on d.id = sm.device_id and d.org_id = sm.org_id
             where sm.org_id = o.id
               and sm.enabled
               and d.sms_modem
               and d.status = 'active'::public.device_status
           ) then 'sim'
           else 'gateway'
         end
  from public.orgs o
  where o.id = p_org_id;
$$;

revoke execute on function public.sms_route(uuid) from public, anon;
grant execute on function public.sms_route(uuid) to authenticated, service_role;

-- Tries before an SMS is marked failed. Clamped, so a hand-edited value cannot
-- make the queue spin or give up at 0.
create or replace function public.sms_retry_max(p_org_id uuid)
returns integer
language sql
stable
set search_path to ''
as $$
  select coalesce((
    select case
             when jsonb_typeof(o.settings -> 'sms_retry_max') = 'number'
                  and (o.settings ->> 'sms_retry_max') ~ '^[0-9]{1,4}$'
             then least(greatest((o.settings ->> 'sms_retry_max')::integer, 1), 10)
           end
    from public.orgs o where o.id = p_org_id), 4);
$$;

-- Hours a queued SMS waits (from retry_window_started_at) before it is failed.
create or replace function public.sms_give_up_hours(p_org_id uuid)
returns integer
language sql
stable
set search_path to ''
as $$
  select coalesce((
    select case
             when jsonb_typeof(o.settings -> 'sms_give_up_hours') = 'number'
                  and (o.settings ->> 'sms_give_up_hours') ~ '^[0-9]{1,4}$'
             then least(greatest((o.settings ->> 'sms_give_up_hours')::integer, 1), 72)
           end
    from public.orgs o where o.id = p_org_id), 24);
$$;

revoke execute on function public.sms_retry_max(uuid) from public, anon, authenticated;
revoke execute on function public.sms_give_up_hours(uuid) from public, anon, authenticated;
grant execute on function public.sms_retry_max(uuid) to service_role;
grant execute on function public.sms_give_up_hours(uuid) to service_role;

-- Wait before the next try of an SMS that has had p_attempts tries:
-- 1, 5, 15, 60 minutes, then 60.
create or replace function public.sms_retry_backoff(p_attempts integer)
returns interval
language sql
immutable
set search_path to ''
as $$
  select case
           when coalesce(p_attempts, 0) <= 1 then interval '1 minute'
           when p_attempts = 2 then interval '5 minutes'
           when p_attempts = 3 then interval '15 minutes'
           else interval '60 minutes'
         end;
$$;

-- A failure no retry can fix: the number itself is wrong or refused. Matched
-- case-insensitively against the modem's error text:
--   'invalid number', 'invalid phone', 'unassigned', 'barred',
--   '+CMS ERROR: 1'  (3GPP 27.005: unassigned (unallocated) number),
--   '+CMS ERROR: 21' (short message transfer rejected).
-- Anything else (no carrier, network timeout, +CMS ERROR: 500 ...) is retried.
create or replace function public.sms_error_is_permanent(p_error text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select coalesce(
    p_error ~* '(invalid (phone )?number|invalid phone|unassigned|barred)'
    or p_error ~* '\+CMS ERROR:\s*(1|21)([^0-9]|$)',
    false);
$$;

revoke execute on function public.sms_retry_backoff(integer) from public, anon, authenticated;
revoke execute on function public.sms_error_is_permanent(text) from public, anon, authenticated;
grant execute on function public.sms_retry_backoff(integer) to service_role;
grant execute on function public.sms_error_is_permanent(text) to service_role;

-- 3. Routing helpers (signatures kept for compatibility) ------------------------------

-- True iff the row is the SIM's: an SMS of a sim-route org. No dependence on
-- the modem being online, the row's age or its attempts any more -- the
-- gateway batch never takes a SIM-route SMS, and the SIM never takes a
-- gateway-route one. The other arguments are unused (kept for callers).
create or replace function public.sms_left_for_sim(
  p_org_id uuid, p_channel public.notification_channel, p_sim_attempts integer,
  p_created_at timestamptz, p_to_address text)
returns boolean
language sql
stable
set search_path to ''
as $$
  select p_channel = 'sms'::public.notification_channel
     and coalesce(public.sms_route(p_org_id) = 'sim', false);
$$;

-- Kept for compatibility; now just "the route is the SIM".
create or replace function public.sms_sim_only(p_org_id uuid)
returns boolean
language sql
stable
set search_path to ''
as $$
  select coalesce(public.sms_route(p_org_id) = 'sim', false);
$$;

-- Can this org send on this channel at all? For SMS only the chosen route
-- counts: route sim -> an enabled modem on an active device; route gateway ->
-- an active sms provider row (token semantics unchanged: a provider without a
-- token still counts here and its messages end 'skipped'). Other channels are
-- unchanged. p_channel null = any channel.
create or replace function public.org_can_send(p_org_id uuid, p_channel public.notification_channel)
returns boolean
language sql
stable
set search_path to ''
as $$
  with sms as (
    select case
             when public.sms_route(p_org_id) = 'sim' then exists (
               select 1
               from public.sms_modems sm
               join public.devices d on d.id = sm.device_id and d.org_id = sm.org_id
               where sm.org_id = p_org_id
                 and sm.enabled
                 and d.sms_modem
                 and d.status = 'active'::public.device_status)
             else exists (
               select 1 from public.notification_providers np
               where np.org_id = p_org_id
                 and np.channel = 'sms'::public.notification_channel
                 and np.is_active)
           end as ok
  )
  select case
           when p_channel = 'sms'::public.notification_channel then (select ok from sms)
           else exists (
                  select 1 from public.notification_providers np
                  where np.org_id = p_org_id
                    and np.channel <> 'sms'::public.notification_channel
                    and (p_channel is null or np.channel = p_channel)
                    and np.is_active)
                or (p_channel is null and (select ok from sms))
         end;
$$;

-- 4. Sweeps ----------------------------------------------------------------------------
-- Run at the start of every send_notification_batch (the per-minute cron job),
-- so the cron command itself is unchanged.
--   * invalid number: a queued SMS whose number normalise_msisdn rejects can
--     never be delivered by either route -> failed now.
--   * give up: a queued SMS whose window (retry_window_started_at +
--     sms_give_up_hours) has passed -> failed, saying why.
create or replace function public.sweep_sms_give_up()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_a integer;
  v_b integer;
begin
  update public.notification_messages m
     set status = 'failed'::public.notification_status,
         last_error = 'Not a valid phone number'
   where m.status = 'queued'::public.notification_status
     and m.channel = 'sms'::public.notification_channel
     and public.normalise_msisdn(m.to_address) is null;
  get diagnostics v_a = row_count;

  with h as (
    select m.id, public.sms_give_up_hours(m.org_id) as hours,
           public.sms_route(m.org_id) as route,
           public.sms_modem_online(m.org_id) as modem
    from public.notification_messages m
    where m.status = 'queued'::public.notification_status
      and m.channel = 'sms'::public.notification_channel
      and m.retry_window_started_at <= now() - interval '1 hour'
  )
  update public.notification_messages m
     set status = 'failed'::public.notification_status,
         last_error = case
                        when h.route = 'sim' and h.modem is null
                          then format('SIM offline for %s hours', h.hours)
                        else format('Gave up after %s hours', h.hours)
                      end
    from h
   where m.id = h.id
     and now() >= m.retry_window_started_at + make_interval(hours => h.hours);
  get diagnostics v_b = row_count;

  return v_a + v_b;
end;
$$;

revoke execute on function public.sweep_sms_give_up() from public, anon, authenticated;
grant execute on function public.sweep_sms_give_up() to service_role;

-- 5. Settings writer: three new keys ----------------------------------------------------
-- Copied from 20261209120000_freeze_seven_days.sql (the live definition); the
-- only change is the sms_route / sms_retry_max / sms_give_up_hours branches.
create or replace function public.set_org_setting(_key text, _value jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_org uuid := public.jwt_org_id();
  v_int integer;
  v_text text;
  v_days integer[];
  v_result jsonb;
begin
  if v_org is null
     or not (
       coalesce(public.jwt_is_owner(), false)
       or (_key = 'weekly_off'
           and coalesce(public.jwt_staff_role() = 'manager'::public.staff_role, false))
     )
  then
    raise exception 'Only the owner can change gym preferences'
      using errcode = '42501';
  end if;

  if _key = 'class_cancellation_window_minutes' then
    if _value is null or jsonb_typeof(_value) <> 'number'
       or (_value #>> '{}') !~ '^[0-9]+$' then
      raise exception 'class_cancellation_window_minutes must be a whole number of minutes'
        using errcode = '22023';
    end if;
    v_int := (_value #>> '{}')::integer;
    if v_int < 0 or v_int > 10080 then
      raise exception 'class_cancellation_window_minutes must be between 0 and 10080'
        using errcode = '22023';
    end if;
  elsif _key = 'notification_locale' then
    if _value is null or jsonb_typeof(_value) <> 'string'
       or (_value #>> '{}') not in ('en', 'ne') then
      raise exception 'notification_locale must be "en" or "ne"'
        using errcode = '22023';
    end if;
  elsif _key in ('track_check_out', 'freeze_enabled') then
    if _value is null or jsonb_typeof(_value) <> 'boolean' then
      raise exception '% must be true or false', _key
        using errcode = '22023';
    end if;
  elsif _key = 'balance_url' then
    if _value is not null and jsonb_typeof(_value) <> 'null' then
      if jsonb_typeof(_value) <> 'string' then
        raise exception 'balance_url must be a link or null' using errcode = '22023';
      end if;
      v_text := btrim(_value #>> '{}');
      if length(v_text) > 200
         or (v_text !~ '^https://[^\s]+$' and v_text !~ '^http://localhost(:[0-9]+)?(/[^\s]*)?$')
      then
        raise exception 'balance_url must be an https:// link of at most 200 characters'
          using errcode = '22023';
      end if;
      if v_text ~ '[?&](card_no|c)=' then
        raise exception 'balance_url must not carry c= or card_no= itself; each card''s token is added to it'
          using errcode = '22023';
      end if;
      _value := to_jsonb(v_text);
    else
      _value := 'null'::jsonb;
    end if;
  elsif _key = 'weekly_off' then
    if _value is null or jsonb_typeof(_value) <> 'array' then
      raise exception 'weekly_off must be a list of weekdays, each 1 (Monday) to 7 (Sunday)'
        using errcode = '22023';
    end if;
    if jsonb_array_length(_value) > 7
       or exists (
         select 1 from jsonb_array_elements(_value) e
         where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[1-7]$'
       )
    then
      raise exception 'weekly_off must be a list of weekdays, each 1 (Monday) to 7 (Sunday)'
        using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct (e #>> '{}')::integer order by (e #>> '{}')::integer), '{}')
      into v_days
    from jsonb_array_elements(_value) e;
    _value := to_jsonb(v_days);
  elsif _key = 'sms_route' then
    if _value is null or jsonb_typeof(_value) <> 'string'
       or (_value #>> '{}') not in ('sim', 'gateway') then
      raise exception 'sms_route must be "sim" or "gateway"'
        using errcode = '22023';
    end if;
  elsif _key in ('sms_retry_max', 'sms_give_up_hours') then
    if _value is null or jsonb_typeof(_value) <> 'number'
       or (_value #>> '{}') !~ '^[0-9]{1,4}$' then
      raise exception '% must be a whole number', _key
        using errcode = '22023';
    end if;
    v_int := (_value #>> '{}')::integer;
    if _key = 'sms_retry_max' and (v_int < 1 or v_int > 10) then
      raise exception 'sms_retry_max must be between 1 and 10'
        using errcode = '22023';
    end if;
    if _key = 'sms_give_up_hours' and (v_int < 1 or v_int > 72) then
      raise exception 'sms_give_up_hours must be between 1 and 72'
        using errcode = '22023';
    end if;
    _value := to_jsonb(v_int);
  else
    raise exception 'Unknown setting: %', _key using errcode = '22023';
  end if;

  update public.orgs
     set settings = jsonb_set(coalesce(settings, '{}'::jsonb), array[_key], _value, true)
   where id = v_org
  returning settings into v_result;

  return v_result;
end;
$function$;

-- 6. The paid-gateway batch -----------------------------------------------------------
-- Unchanged for email/viber and gateway-route SMS. Changes: the sweeps run
-- first, and a SIM-route SMS is never claimed (sms_left_for_sim is now just
-- "route = sim"). The device_sim -> null provider swap stays: it is no longer
-- a fallback, but a row the SIM tried before the owner switched the route to
-- 'gateway' still carries provider device_sim, and the "No gateway configured"
-- path would otherwise leave that stale value on a skipped row.
create or replace function public.send_notification_batch(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r record;
  v_provider record;
  v_secret text;
  v_req jsonb;
  v_request_id bigint;
  v_sent integer := 0;
begin
  perform public.sweep_sms_give_up();

  for r in
    with claimed as (
      select q.id from public.notification_messages q
      where q.status = 'queued'::public.notification_status
        and q.next_attempt_at <= now()
        -- One route per gym, no fallback: a SIM-route SMS is the modem's alone.
        and not public.sms_left_for_sim(q.org_id, q.channel, q.sim_attempts, q.created_at, q.to_address)
      order by q.next_attempt_at, q.id
      limit greatest(coalesce(p_limit, 50), 1)
      for update skip locked
    )
    update public.notification_messages m
       set status = 'sending'::public.notification_status,
           attempts = m.attempts + 1,
           sent_at = now(),
           route = 'gateway',
           provider = case when m.provider = 'device_sim'::public.notification_provider
                           then null else m.provider end
      from claimed c
     where m.id = c.id
    returning m.id, m.org_id, m.channel, m.to_address, m.subject, m.body
  loop
    -- One bad row must not roll the batch back: a rollback would also cancel
    -- every net.wake() at-commit callback and silently un-send the rest.
    begin
      select np.* into v_provider
      from public.notification_providers np
      where np.org_id = r.org_id and np.channel = r.channel and np.is_active
      limit 1;

      if v_provider.id is null then
        update public.notification_messages
           set status = 'skipped', last_error = 'No gateway configured for ' || r.channel::text
         where id = r.id;
        continue;
      end if;

      v_secret := public.notification_credential(v_provider.id);

      if v_provider.provider <> 'log_only'::public.notification_provider
         and (v_secret is null or length(btrim(v_secret)) = 0) then
        update public.notification_messages
           set status = 'skipped',
               provider = v_provider.provider,
               last_error = 'No gateway token has been set for ' || r.channel::text
         where id = r.id;
        continue;
      end if;

      v_req := public.notification_request(
        v_provider.provider, v_provider.config, v_provider.endpoint_url,
        v_secret, v_provider.sender_id, r.to_address, r.subject, r.body
      );

      if v_req ->> 'method' = 'none' then
        update public.notification_messages
           set status = 'sent', provider = v_provider.provider,
               provider_message_id = 'log-only', provider_status = 200,
               sent_at = now(), last_error = null
         where id = r.id;
        v_sent := v_sent + 1;
        continue;
      elsif v_req ->> 'method' = 'GET' then
        v_request_id := net.http_get(
          url := v_req ->> 'url',
          params := coalesce(v_req -> 'params', '{}'::jsonb),
          headers := coalesce(v_req -> 'headers', '{}'::jsonb),
          timeout_milliseconds := 15000
        );
      else
        v_request_id := net.http_post(
          url := v_req ->> 'url',
          body := coalesce(v_req -> 'body', '{}'::jsonb),
          params := '{}'::jsonb,
          headers := coalesce(v_req -> 'headers', '{"Content-Type": "application/json"}'::jsonb),
          timeout_milliseconds := 15000
        );
      end if;

      -- Committed atomically with the queued request: pg_net only fires its
      -- wake callback at COMMIT, so there can never be a request in flight
      -- whose id this row does not hold.
      update public.notification_messages
         set request_id = v_request_id, provider = v_provider.provider
       where id = r.id;

      v_sent := v_sent + 1;
    exception when others then
      -- sqlerrm only. A url or header built from the token must never reach a
      -- log line or cron.job_run_details.
      update public.notification_messages
         set status = 'failed', last_error = left(sqlerrm, 500)
       where id = r.id;
    end;
  end loop;

  return v_sent;
end;
$function$;

-- 7. Gateway responses + stale rows -----------------------------------------------------
-- SMS rows now give up after the org's sms_retry_max tries (default 4, the old
-- fixed value) with the SMS backoff (1, 5, 15, 60 min). Email and Viber keep
-- the fixed 4 tries and 5/25/125-minute backoff: the owner's setting is about
-- SMS only.
create or replace function public.reap_notification_responses(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_n integer := 0;
begin
  with claimed as (
    select id, org_id, channel, request_id, provider, attempts
    from public.notification_messages
    where status = 'sending'::public.notification_status
      and request_id is not null
    order by sent_at
    limit greatest(coalesce(p_limit, 200), 1)
    for update skip locked
  ),
  resp as (
    -- net._http_response has no unique index on id, so pick one row per id.
    select distinct on (h.id) h.id, h.status_code, h.content, h.timed_out, h.error_msg
    from net._http_response h
    where h.id in (select request_id from claimed)
    order by h.id, h.created desc
  ),
  verdict as (
    select c.id,
           c.channel,
           c.attempts,
           case when c.channel = 'sms'::public.notification_channel
                then public.sms_retry_max(c.org_id) else 4 end as max_tries,
           p.status_code,
           p.content,
           coalesce(p.error_msg,
                    case when p.timed_out then 'The gateway did not answer in time' end) as transport_error,
           public.notification_response_ok(c.provider, coalesce(p.status_code, 0), p.content) as v
    from claimed c
    join resp p on p.id = c.request_id
  ),
  scored as (
    select v.*, ((v.v ->> 'ok')::boolean and v.transport_error is null) as delivered
    from verdict v
  )
  update public.notification_messages m
     set status = case
                    when s.delivered then 'sent'::public.notification_status
                    when s.attempts >= s.max_tries then 'failed'::public.notification_status
                    else 'queued'::public.notification_status
                  end,
         provider_status = s.status_code,
         provider_message_id = s.v ->> 'message_id',
         last_error = case when s.delivered then null
                           else left(coalesce(s.transport_error, s.v ->> 'error'), 500) end,
         sent_at = case when s.delivered then now() else m.sent_at end,
         -- Only for something that will be tried again. A gateway out of
         -- credits will not have credits in sixty seconds, and a delivered
         -- message has no next attempt.
         next_attempt_at = case
                             when s.delivered or s.attempts >= s.max_tries then m.next_attempt_at
                             when s.channel = 'sms'::public.notification_channel
                               then now() + public.sms_retry_backoff(s.attempts)
                             else now() + make_interval(mins => power(5, least(s.attempts, 3))::integer)
                           end
    from scored s
   where m.id = s.id;

  get diagnostics v_n = row_count;

  -- net.http_request_queue and net._http_response are UNLOGGED tables: a crash,
  -- a compute resize or a Postgres upgrade truncates both. A row can therefore
  -- be left `sending` with a request_id whose response -- or whose request --
  -- no longer exists. Retrying is the only recovery, which makes this pipeline
  -- at-least-once: a member may, rarely, receive the same message twice.
  -- A SIM-claimed row has no request at all; the sweep below handles it.
  update public.notification_messages m
     set status = case
                    when m.attempts >= case when m.channel = 'sms'::public.notification_channel
                                            then public.sms_retry_max(m.org_id) else 4 end
                      then 'failed'::public.notification_status
                    else 'queued'::public.notification_status
                  end,
         next_attempt_at = now() + interval '5 minutes',
         last_error = 'No gateway response arrived; the request may have been lost'
   where m.status = 'sending'::public.notification_status
     and m.provider is distinct from 'device_sim'::public.notification_provider
     and m.sent_at < now() - interval '10 minutes'
     and not exists (select 1 from net._http_response h where h.id = m.request_id);

  -- A SIM modem claimed this and never reported (rebooted, lost power, lost
  -- WiFi). It stays the SIM's (no fallback): back to the queue with the usual
  -- backoff, or failed once it has had sms_retry_max tries.
  update public.notification_messages m
     set status = case when m.attempts >= public.sms_retry_max(m.org_id)
                       then 'failed'::public.notification_status
                       else 'queued'::public.notification_status end,
         next_attempt_at = now() + public.sms_retry_backoff(m.attempts),
         last_error = case when m.attempts >= public.sms_retry_max(m.org_id)
                           then format('Gave up after %s tries: %s', m.attempts,
                                       'The SIM modem did not report back within 10 minutes')
                           else 'The SIM modem did not report back within 10 minutes' end
   where m.status = 'sending'::public.notification_status
     and m.provider = 'device_sim'::public.notification_provider
     and m.sent_at < now() - interval '10 minutes';

  return v_n;
end;
$function$;

-- 8. SIM claim -------------------------------------------------------------------------
-- Claims queued, due SMS of the device's org when the org's route is 'sim',
-- under sms_retry_max tries, inside the give-up window, with a valid number.
-- fallback_after_min / max_sim_attempts are no longer read.
create or replace function public.sms_modem_claim(p_key_hash text, p_limit integer default 5)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a record;
  v_m public.sms_modems%rowtype;
  v_today date;
  v_limit integer;
  v_max integer;
  v_hours integer;
  v_msgs jsonb;
begin
  select * into a from public.sms_modem_auth(p_key_hash);
  if a.deny is not null then
    return a.deny;
  end if;

  select * into v_m from public.sms_modems sm where sm.device_id = a.device_id for update;
  if not found or not v_m.enabled or v_m.paused
     or public.sms_route(a.org_id) is distinct from 'sim' then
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

  v_max := public.sms_retry_max(a.org_id);
  v_hours := public.sms_give_up_hours(a.org_id);

  with due as (
    select m.id
    from public.notification_messages m
    where m.org_id = a.org_id
      and m.channel = 'sms'::public.notification_channel
      and m.status = 'queued'::public.notification_status
      and m.next_attempt_at <= now()
      and m.attempts < v_max
      and now() < m.retry_window_started_at + make_interval(hours => v_hours)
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
$function$;

-- 9. SIM report ------------------------------------------------------------------------
-- Failure path: a permanent error (sms_error_is_permanent) fails at once; else
-- failed after sms_retry_max tries; else back to the queue after the backoff.
-- The success path is unchanged from 20261206130200_sim_phone_device_rpcs.sql.
create or replace function public.sms_modem_report(p_key_hash text, p_results jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a record;
  r jsonb;
  v_id uuid;
  v_ok boolean;
  v_parts integer;
  v_ref text;
  v_refs smallint[];
  v_err text;
  v_perm boolean;
  v_max integer;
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

  v_max := public.sms_retry_max(a.org_id);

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
      v_err := coalesce(public.sms_modem_text(r -> 'error', 500),
                        'The SIM could not send this message');
      v_perm := public.sms_error_is_permanent(v_err);
      update public.notification_messages m
         set status = case when v_perm or m.attempts >= v_max
                           then 'failed'::public.notification_status
                           else 'queued'::public.notification_status end,
             next_attempt_at = case when v_perm or m.attempts >= v_max
                                    then m.next_attempt_at
                                    else now() + public.sms_retry_backoff(m.attempts) end,
             last_error = case when v_perm then v_err
                               when m.attempts >= v_max
                                 then left(format('Gave up after %s tries: %s', m.attempts, v_err), 500)
                               else v_err end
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
$function$;

-- 10. "Send again" ---------------------------------------------------------------------
-- Starts the row over: fresh tries, a fresh give-up window, no route, so it
-- goes wherever the org's sms_route points now.
create or replace function public.retry_notification(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row public.notification_messages;
begin
  select * into v_row from public.notification_messages where id = p_id;

  if v_row.id is null or not public.is_org_member(v_row.org_id) or not public.jwt_is_staff() then
    raise exception 'That message does not exist'
      using errcode = 'no_data_found';
  end if;

  if not (public.jwt_is_owner()
          or (public.jwt_staff_role() = 'manager'::public.staff_role
              and (v_row.branch_id is null or public.has_branch_access(v_row.branch_id)))) then
    raise exception 'Only an owner or the branch manager can resend a message'
      using errcode = 'insufficient_privilege';
  end if;

  if v_row.status not in ('failed'::public.notification_status,
                          'cancelled'::public.notification_status,
                          'skipped'::public.notification_status) then
    raise exception 'Only a failed, cancelled or skipped message can be sent again'
      using errcode = 'check_violation';
  end if;

  update public.notification_messages
     set status = 'queued',
         attempts = 0,
         sim_attempts = 0,
         next_attempt_at = now(),
         retry_window_started_at = now(),
         route = null,
         provider = null,
         device_id = null,
         request_id = null,
         provider_status = null,
         provider_message_id = null,
         sim_refs = null,
         sim_refs_done = '{}',
         delivery_status = null,
         delivered_at = null,
         last_error = null
   where id = p_id;
end;
$function$;

-- 11. Backfill the route -----------------------------------------------------------------
-- Write the derived value explicitly for every org without one, so adding or
-- removing a modem later never silently flips where a gym's SMS go.
update public.orgs o
   set settings = jsonb_set(coalesce(o.settings, '{}'::jsonb), '{sms_route}',
                            to_jsonb(public.sms_route(o.id)), true)
 where coalesce(o.settings, '{}'::jsonb) ->> 'sms_route' is null
    or o.settings ->> 'sms_route' not in ('sim', 'gateway');
