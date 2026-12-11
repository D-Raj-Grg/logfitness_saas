-- The notifications log shows when a waiting message goes; app invites and
-- Forgot PIN texts reach it only through this function, so it returns the times.
-- A new return type needs a drop. Same rows, same masking, same grants.

drop function public.pin_messages_waiting(uuid[]);

create or replace function public.pin_messages_waiting(p_branch_ids uuid[] default null)
returns table (
  id uuid,
  created_at timestamptz,
  member_id uuid,
  branch_id uuid,
  channel public.notification_channel,
  event public.notification_event,
  to_address text,
  status public.notification_status,
  route text,
  created_by uuid,
  attempts integer,
  last_error text,
  body text,
  next_attempt_at timestamptz,
  scheduled_for timestamptz,
  sent_at timestamptz,
  retry_window_started_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.created_at, m.member_id, m.branch_id, m.channel, m.event, m.to_address,
         m.status, m.route, m.created_by, m.attempts, m.last_error,
         regexp_replace(m.body, '(^|[^0-9])[0-9]{6}(?![0-9])', '\1••••••', 'g'),
         m.next_attempt_at, m.scheduled_for, m.sent_at, m.retry_window_started_at
    from public.notification_messages m
   where m.org_id = public.jwt_org_id()
     and public.jwt_is_staff()
     and (public.jwt_is_owner()
          or public.jwt_staff_role() = 'manager'::public.staff_role
          or m.branch_id is null
          or public.has_branch_access(m.branch_id))
     and public.notification_carries_pin(m.event)
     and m.status in ('queued', 'sending')
     and (p_branch_ids is null or m.branch_id is null or m.branch_id = any (p_branch_ids))
   order by m.created_at desc, m.id desc
   limit 500;
$$;

revoke all on function public.pin_messages_waiting(uuid[]) from public, anon;
grant execute on function public.pin_messages_waiting(uuid[]) to authenticated;
