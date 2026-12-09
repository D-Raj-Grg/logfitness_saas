-- Follow-up to 20261210020000_sms_give_up_from_send_time: the window only moves
-- forward to a send time that is still ahead. next_attempt_at defaults to now(),
-- so taking greatest() with it unconditionally overwrote an explicit earlier
-- retry_window_started_at (imports, tests) with the insert time.

create or replace function public.notification_messages_start_retry_window()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_due timestamptz := greatest(
    case when new.next_attempt_at > now() then new.next_attempt_at end,
    case when new.scheduled_for  > now() then new.scheduled_for  end
  );
begin
  if tg_op = 'INSERT' then
    new.retry_window_started_at := greatest(coalesce(new.retry_window_started_at, now()), v_due);
  elsif new.attempts = 0
        and new.status = 'queued'::public.notification_status
        and (new.next_attempt_at is distinct from old.next_attempt_at
             or new.scheduled_for is distinct from old.scheduled_for) then
    new.retry_window_started_at := greatest(new.retry_window_started_at, v_due);
  end if;
  return new;
end;
$function$;
