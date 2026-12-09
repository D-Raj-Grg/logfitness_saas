-- Forgot PIN hardening (security review, 2026-12-09).
--
-- 1. 'failed' is a final state too (reap / sweep_sms_give_up; only a manual
--    retry_notification revives it), so the PIN is blanked there as well and
--    staff may then read the row.
-- 2. A scrubbed PIN SMS can never go back to queued/sending: it would text
--    "******". The desk sends a new PIN instead.
-- 3. phone_thread / phone_conversations are security definer (owner and
--    manager), so RLS does not hide a queued PIN SMS from the Phone page.
--    Both are patched from their live definitions to mask pin_reset bodies.

create or replace function public.notification_messages_scrub_pin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.event = 'pin_reset'::public.notification_event then
    if old.status in ('sent', 'skipped', 'cancelled', 'failed')
       and new.status in ('queued', 'sending')
    then
      raise exception 'A PIN text cannot be sent again. Send the member a new PIN instead.'
        using errcode = 'check_violation';
    end if;
    if new.status in ('sent', 'skipped', 'cancelled', 'failed') then
      new.body := regexp_replace(new.body, '[0-9]{6}', '******', 'g');
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notification_messages_scrub_pin() from public, anon, authenticated;

drop policy "staff read notification messages" on public.notification_messages;
create policy "staff read notification messages" on public.notification_messages
  for select to authenticated
  using (
    public.is_org_member(org_id)
    and public.jwt_is_staff()
    and (public.jwt_is_owner()
         or public.jwt_staff_role() = 'manager'::public.staff_role
         or branch_id is null
         or public.has_branch_access(branch_id))
    and (event <> 'pin_reset'::public.notification_event
         or status in ('sent', 'skipped', 'cancelled', 'failed'))
  );

do $$
declare
  v_mask constant text :=
    'case when m.event = ''pin_reset''::public.notification_event '
    || 'then regexp_replace(m.body, ''[0-9]{6}'', ''******'', ''g'') else m.body end';
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.phone_thread(text,integer)'::regprocedure);
  if v_def not like '%pin_reset%' then
    v_new := replace(v_def, '''body'', m.body,', '''body'', ' || v_mask || ',');
    if v_new = v_def then
      raise exception 'phone_thread: body reference not found';
    end if;
    execute v_new;
  end if;

  v_def := pg_get_functiondef('public.phone_conversations(text,integer)'::regprocedure);
  if v_def not like '%pin_reset%' then
    v_new := replace(v_def, 'm.created_at, m.body, ''out''', 'm.created_at, ' || v_mask || ', ''out''');
    if v_new = v_def then
      raise exception 'phone_conversations: body reference not found';
    end if;
    execute v_new;
  end if;
end;
$$;
