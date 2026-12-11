-- A message the SIM claimed but never tried (paused after a network refusal,
-- paused on the device, SIM not ready, claim gone stale) no longer uses up one
-- of its tries. On 2026-12-11 sixteen messages failed that way. The give-up
-- window (sms_give_up_hours) still bounds how long they wait.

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
      -- The firmware reports a claimed message it never handed to the SIM
      -- (cut to ~40 characters, hence prefixes). That is not a try.
      if v_err ~* '^(SIM paused|paused on the device|SIM not ready|not started within)' then
        update public.notification_messages m
           set status = 'queued'::public.notification_status,
               attempts = greatest(m.attempts - 1, 0),
               sim_attempts = greatest(m.sim_attempts - 1, 0),
               next_attempt_at = now() + interval '1 minute',
               last_error = v_err
         where m.id = v_id
           and m.status = 'sending'::public.notification_status
           and m.provider = 'device_sim'::public.notification_provider
           and m.device_id = a.device_id;
        if found then
          v_updated := v_updated + 1;
        end if;
        continue;
      end if;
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

revoke all on function public.sms_modem_report(text, jsonb) from public, anon, authenticated;
grant execute on function public.sms_modem_report(text, jsonb) to service_role;

create or replace function public.notification_messages_start_retry_window()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'INSERT' then
    new.retry_window_started_at := greatest(
      coalesce(new.retry_window_started_at, now()),
      coalesce(new.next_attempt_at, now()),
      coalesce(new.scheduled_for, now())
    );
  elsif new.attempts = 0
        -- Only a reschedule: a try given back by sms_modem_report (sending ->
        -- queued) must not restart the clock.
        and old.status = 'queued'::public.notification_status
        and new.status = 'queued'::public.notification_status
        and (new.next_attempt_at is distinct from old.next_attempt_at
             or new.scheduled_for is distinct from old.scheduled_for) then
    new.retry_window_started_at := greatest(
      new.retry_window_started_at,
      coalesce(new.next_attempt_at, now()),
      coalesce(new.scheduled_for, now())
    );
  end if;
  return new;
end;
$function$;

revoke execute on function public.notification_messages_start_retry_window() from public, anon, authenticated;
