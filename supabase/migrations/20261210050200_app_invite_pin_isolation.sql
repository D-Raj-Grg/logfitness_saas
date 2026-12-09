-- Security review (2026-12-09): the PIN scrub replaces runs of exactly six
-- digits, so a digit or a numeric placeholder glued to {{pin}} ("0{{pin}}",
-- "{{login_id}}{{pin}}") left PIN digits behind after scrubbing. And a
-- gym-edited email subject could carry {{pin}}, which was never scrubbed.
--   * {{pin}} must stand on its own: no letter, digit or placeholder touching it
--     (custom invite text and saved invite templates).
--   * The subject is rendered without the PIN.
--   * The scrub (and the Phone page mask) replace whole digit runs of 6 or more,
--     in the body and the subject.

create or replace function public.app_invite_pin_ok(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select position('{{pin}}' in coalesce(p_text, '')) > 0
     and p_text !~ '([[:alnum:]]|\}\})\{\{pin\}\}'
     and p_text !~ '\{\{pin\}\}([[:alnum:]]|\{\{)';
$$;

create or replace function public.notification_templates_invite_pin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.event::text in ('app_invite', 'app_invite_ios', 'app_invite_android') then
    if not public.app_invite_pin_ok(new.body) then
      raise exception 'The invite must include {{pin}} on its own, with a space or punctuation around it.'
        using errcode = 'check_violation';
    end if;
    if position('{{pin}}' in coalesce(new.subject, '')) > 0 then
      raise exception 'Keep {{pin}} out of the subject; it goes in the message only.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notification_templates_invite_pin() from public, anon, authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.app_invite_render(public.members,public.notification_channel,text,text,text)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def,
    E'if position(''{{pin}}'' in p_custom_body) = 0 then\n      raise exception ''The invite must include {{pin}} so the member can sign in.''',
    E'if not public.app_invite_pin_ok(p_custom_body) then\n      raise exception ''The invite must include {{pin}} on its own, with a space or punctuation around it.''');
  v_new := replace(v_new,
    'subject := public.render_notification_template(subject, v_vars);',
    'subject := public.render_notification_template(replace(subject, ''{{pin}}'', ''''), v_vars - ''pin'');');
  if v_new = v_def or position('app_invite_pin_ok' in v_new) = 0 or position('v_vars - ''pin''' in v_new) = 0 then
    raise exception 'app_invite_render: patch points not found';
  end if;
  execute v_new;
end;
$$;

create or replace function public.notification_messages_scrub_pin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.notification_carries_pin(new.event) then
    if old.status in ('sent', 'skipped', 'cancelled', 'failed')
       and new.status in ('queued', 'sending')
    then
      raise exception 'A PIN text cannot be sent again. Send the member a new PIN instead.'
        using errcode = 'check_violation';
    end if;
    if new.status in ('sent', 'skipped', 'cancelled', 'failed') then
      new.body := regexp_replace(new.body, '[0-9]{6,}', '******', 'g');
      new.subject := regexp_replace(new.subject, '[0-9]{6,}', '******', 'g');
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notification_messages_scrub_pin() from public, anon, authenticated;

do $$
declare
  v_old constant text := 'regexp_replace(m.body, ''[0-9]{6}'', ''******'', ''g'')';
  v_new constant text := 'regexp_replace(m.body, ''[0-9]{6,}'', ''******'', ''g'')';
  v_def text;
begin
  v_def := pg_get_functiondef('public.phone_thread(text,integer)'::regprocedure);
  if position(v_old in v_def) = 0 then raise exception 'phone_thread: mask not found'; end if;
  execute replace(v_def, v_old, v_new);
  v_def := pg_get_functiondef('public.phone_conversations(text,integer)'::regprocedure);
  if position(v_old in v_def) = 0 then raise exception 'phone_conversations: mask not found'; end if;
  execute replace(v_def, v_old, v_new);
end;
$$;
