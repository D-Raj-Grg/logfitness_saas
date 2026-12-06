-- SIM SMS gateway, part 4 of 5: the worker learns the SIM route.
--
-- send_notification_batch: unchanged except that its claim skips any row the
-- routing rule (sms_left_for_sim) keeps for an online SIM modem, and marks the
-- rows it does claim route = 'gateway'. A row a SIM already tried keeps its
-- device_id and sim_attempts but drops provider 'device_sim', so the existing
-- gateway bookkeeping (request_id, reaper) applies to it untouched.
--
-- reap_notification_responses: the "no gateway response" sweep now skips
-- device_sim rows (they never have a pg_net request), and a separate sweep
-- puts a device_sim row back in the queue when its modem has not reported
-- within 10 minutes. Below max_sim_attempts the SIM claims it again; at
-- max_sim_attempts the routing rule hands it to the gateway.

create or replace function public.send_notification_batch(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_provider record;
  v_secret text;
  v_req jsonb;
  v_request_id bigint;
  v_sent integer := 0;
begin
  for r in
    with claimed as (
      select q.id from public.notification_messages q
      where q.status = 'queued'::public.notification_status
        and q.next_attempt_at <= now()
        -- The SIM goes first: leave the row for an online modem (docs/sms-modem.md).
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
$$;

create or replace function public.reap_notification_responses(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
begin
  with claimed as (
    select id, request_id, provider, attempts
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
           c.attempts,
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
                    when s.attempts >= 4 then 'failed'::public.notification_status
                    else 'queued'::public.notification_status
                  end,
         provider_status = s.status_code,
         provider_message_id = s.v ->> 'message_id',
         last_error = case when s.delivered then null
                           else left(coalesce(s.transport_error, s.v ->> 'error'), 500) end,
         sent_at = case when s.delivered then now() else m.sent_at end,
         -- 5, 25 then 125 minutes, and only for something that will be tried
         -- again. A gateway out of credits will not have credits in sixty
         -- seconds, and a delivered message has no next attempt.
         next_attempt_at = case
                             when s.delivered or s.attempts >= 4 then m.next_attempt_at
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
     set status = case when m.attempts >= 4 then 'failed'::public.notification_status
                       else 'queued'::public.notification_status end,
         next_attempt_at = now() + interval '5 minutes',
         last_error = 'No gateway response arrived; the request may have been lost'
   where m.status = 'sending'::public.notification_status
     and m.provider is distinct from 'device_sim'::public.notification_provider
     and m.sent_at < now() - interval '10 minutes'
     and not exists (select 1 from net._http_response h where h.id = m.request_id);

  -- A SIM modem claimed this and never reported (rebooted, lost power, lost
  -- WiFi). Back to the queue now; send_notification_batch's routing rule gives
  -- it to the gateway once sim_attempts reaches the modem's max_sim_attempts,
  -- or once it is older than the fallback window, or if the modem is offline.
  update public.notification_messages m
     set status = 'queued'::public.notification_status,
         next_attempt_at = now(),
         last_error = 'The SIM modem did not report back within 10 minutes'
   where m.status = 'sending'::public.notification_status
     and m.provider = 'device_sim'::public.notification_provider
     and m.sent_at < now() - interval '10 minutes';

  return v_n;
end;
$$;

revoke execute on function public.send_notification_batch(integer) from public, anon, authenticated;
revoke execute on function public.reap_notification_responses(integer) from public, anon, authenticated;
