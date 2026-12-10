-- The typed-link check stripped any "{{...}}" while the renderer only drops
-- "{{lower_case}}", so "{{http://site}}" passed and was sent. Now only the known
-- placeholders may use braces, and what is left may not hold a link.
create or replace function public.app_text_has_typed_link(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select rest ~ '[{}]' or rest ~* '(://|www\.)'
  from (
    select regexp_replace(
      p_text,
      '\{\{(first_name|member_name|gym_name|login_id|pin|app_link|ios_link|android_link)\}\}',
      '', 'g') as rest
  ) t;
$$;
revoke all on function public.app_text_has_typed_link(text) from public, anon, authenticated;

do $patch$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('public.app_reminder_render(public.members,text)', 'v_text'),
      ('public.app_invite_render(public.members,public.notification_channel,text,text,text)', 'p_custom_body')
    ) as t(fn, var)
  loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    v_new := replace(v_def,
      format($x$if regexp_replace(%s, '\{\{[^{}]*\}\}', '', 'g') ~* '(://|www\.)' then$x$, r.var),
      format($x$if public.app_text_has_typed_link(%s) then$x$, r.var));
    v_new := replace(v_new, 'typed links are not allowed.',
      'typed links and other { } are not allowed.');
    if position('app_text_has_typed_link' in v_new) = 0 then
      raise exception 'Nothing to patch in %', r.fn;
    end if;
    execute v_new;
  end loop;
end;
$patch$;
