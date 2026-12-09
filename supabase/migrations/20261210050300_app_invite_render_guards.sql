-- Security review (2026-12-09), two more guards on invite text:
--   * render_notification_template cuts at 1000 characters. Long links in a
--     custom text could push {{pin}} over the edge and leave a partial PIN the
--     6+-digit scrub does not catch. After rendering with the real PIN, the body
--     must be under 1000 characters and carry the whole PIN as its own token.
--   * A custom invite may not type its own links ("://" or "www."): links come
--     only from {{app_link}} / {{ios_link}} / {{android_link}}, so a text cannot
--     point the member at a page with the PIN in the address.

do $$
declare
  v_def text := pg_get_functiondef('public.app_invite_render(public.members,public.notification_channel,text,text,text)'::regprocedure);
  v_new text;
  v_anchor constant text := E'    if length(p_custom_body) > 480 then';
begin
  v_new := replace(v_def, v_anchor,
    E'    if p_custom_body ~* ''(://|www\\.)'' then\n'
    || E'      raise exception ''Use {{app_link}}, {{ios_link}} or {{android_link}} for links; typed links are not allowed.''\n'
    || E'        using errcode = ''check_violation'';\n'
    || E'    end if;\n'
    || v_anchor);
  if v_new = v_def then
    raise exception 'app_invite_render: anchor not found';
  end if;
  execute v_new;

  v_def := pg_get_functiondef('public.invite_member_to_app(uuid,public.notification_channel,text,text)'::regprocedure);
  v_new := replace(v_def,
    E'  v_to := case p_channel when ''sms''',
    E'  if length(v_r.body) >= 1000 or v_r.body !~ (''(^|[^0-9])'' || v_pin || ''([^0-9]|$)'') then\n'
    || E'    raise exception ''The invite is too long once the links are filled in. Shorten the text.''\n'
    || E'      using errcode = ''check_violation'';\n'
    || E'  end if;\n'
    || E'  v_to := case p_channel when ''sms''');
  if v_new = v_def then
    raise exception 'invite_member_to_app: anchor not found';
  end if;
  execute v_new;
end;
$$;
