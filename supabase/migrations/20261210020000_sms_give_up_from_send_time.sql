-- Follow-up to 20261210010000_sms_single_route (review fixes).
--
-- 1. The give-up clock starts when a message is due, not when it was inserted.
--    Nightly reminders are inserted ~02:30 for 09:00 and announcements can be
--    scheduled days ahead; with retry_window_started_at = now() at insert, the
--    sweep failed them ("Gave up after N hours") before they were ever sent,
--    and sms_modem_claim skipped them. A trigger now starts the window at
--    greatest(now(), next_attempt_at, scheduled_for) on insert, and again when
--    a not-yet-tried row is rescheduled (attempts = 0). Retries move
--    next_attempt_at with attempts > 0 and do not restart the clock.
-- 2. Rows over a lowered sms_retry_max: queued SMS with attempts >= the limit
--    were never claimed by the SIM (and failed hours later as "SIM offline"),
--    while the gateway gave them one more paid try. The sweep now fails them
--    at once as "Gave up after N tries".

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

create trigger notification_messages_start_retry_window
  before insert or update of next_attempt_at, scheduled_for on public.notification_messages
  for each row execute function public.notification_messages_start_retry_window();

-- Rows already waiting for a later send time.
update public.notification_messages m
   set retry_window_started_at = greatest(m.retry_window_started_at, m.next_attempt_at, m.scheduled_for)
 where m.status = 'queued'::public.notification_status
   and m.attempts = 0
   and greatest(m.next_attempt_at, m.scheduled_for) > m.retry_window_started_at;

create or replace function public.sweep_sms_give_up()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_a integer;
  v_b integer;
  v_c integer;
begin
  update public.notification_messages m
     set status = 'failed'::public.notification_status,
         last_error = 'Not a valid phone number'
   where m.status = 'queued'::public.notification_status
     and m.channel = 'sms'::public.notification_channel
     and public.normalise_msisdn(m.to_address) is null;
  get diagnostics v_a = row_count;

  -- Over the owner's retry limit (it was lowered after these rows were tried).
  update public.notification_messages m
     set status = 'failed'::public.notification_status,
         last_error = format('Gave up after %s tries', m.attempts)
                      || coalesce(': ' || nullif(m.last_error, ''), '')
   where m.status = 'queued'::public.notification_status
     and m.channel = 'sms'::public.notification_channel
     and m.attempts > 0
     and m.attempts >= public.sms_retry_max(m.org_id);
  get diagnostics v_c = row_count;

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

  return v_a + v_b + v_c;
end;
$function$;
