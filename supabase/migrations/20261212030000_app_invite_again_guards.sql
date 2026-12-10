-- Review fixes for sending invites again:
--   * one bulk send per gym at a time, so two presses cannot text twice;
--   * the typed-link check also reads the text with placeholders removed
--     ("www{{x}}.site" used to pass, then render as a link);
--   * counting needs the same permission as sending.
do $patch$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('public.invite_members_to_app_bulk(text,public.notification_channel,text,text,integer,integer)',
       'select count(*) into v_skipped',
       $x$if not pg_try_advisory_xact_lock(hashtextextended('app_invite_bulk:' || public.jwt_org_id()::text, 0)) then
    raise exception 'A bulk send is already running. Try again in a minute.' using errcode = 'check_violation';
  end if;

  select count(*) into v_skipped$x$),
      ('public.app_reminder_render(public.members,text)',
       $x$if v_text ~* '(://|www\.)' then$x$,
       $x$if regexp_replace(v_text, '\{\{[^{}]*\}\}', '', 'g') ~* '(://|www\.)' then$x$),
      ('public.app_invite_render(public.members,public.notification_channel,text,text,text)',
       $x$if p_custom_body ~* '(://|www\.)' then$x$,
       $x$if regexp_replace(p_custom_body, '\{\{[^{}]*\}\}', '', 'g') ~* '(://|www\.)' then$x$),
      ('public.app_invite_bulk_targets(text,public.notification_channel,integer,boolean)',
       $x$if p_audience not in$x$,
       $x$if public.has_permission('members.app_invite_bulk') is not true then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  if p_audience not in$x$)
    ) as t(fn, old, new)
  loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    v_new := replace(v_def, r.old, r.new);
    if v_new = v_def then
      raise exception 'Nothing to patch in %', r.fn;
    end if;
    execute v_new;
  end loop;
end;
$patch$;
