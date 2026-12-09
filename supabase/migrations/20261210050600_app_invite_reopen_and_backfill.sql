-- Review I2: an invite that closed a pending Forgot PIN request and then failed
-- left the request closed. Reopen for invites too, but only when the invite
-- itself closed a request (so a failed invite to someone who never asked does
-- not appear as a PIN request).
create or replace function public.pin_reset_reopen_on_failure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.member_id is not null
     and new.status in ('failed', 'skipped')
     and old.status not in ('failed', 'skipped')
     and (new.event = 'pin_reset'::public.notification_event
          or exists (select 1 from public.pin_reset_requests r
                      where r.member_id = new.member_id
                        and r.status = 'done'::public.pin_reset_request_status
                        and r.handled_at between new.created_at - interval '5 seconds'
                                             and new.created_at + interval '5 seconds'))
  then
    insert into public.pin_reset_requests (org_id, member_id)
    values (new.org_id, new.member_id)
    on conflict (member_id) where status = 'pending'::public.pin_reset_request_status
    do update set last_requested_at = now();
  end if;
  return null;
end;
$$;

revoke all on function public.pin_reset_reopen_on_failure() from public, anon, authenticated;

drop trigger notification_messages_pin_reset_reopen on public.notification_messages;
create trigger notification_messages_pin_reset_reopen
  after update of status on public.notification_messages
  for each row when (public.notification_carries_pin(new.event))
  execute function public.pin_reset_reopen_on_failure();

-- Review I3: members already signing in with a PIN (app 1.1+) had no
-- app_first_login_at. Their synthetic auth user is created at first PIN login.
update public.members m
   set app_first_login_at = coalesce(m.app_first_login_at, u.created_at),
       app_last_login_at = coalesce(m.app_last_login_at, u.last_sign_in_at)
  from auth.users u
 where u.id = m.auth_user_id
   and u.email like 'm-%@members.invalid';
