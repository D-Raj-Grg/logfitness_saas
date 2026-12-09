-- Review I5 + minor: the invite dialog's Custom text was rebuilt from the
-- rendered preview, which loses placeholders (an unset link renders empty; an
-- {{ios_link}} comes back as a typed URL and is then refused). The preview now
-- also returns the gym's raw "Download page" wording to start Custom from, and
-- reports a text that would render past 1000 characters before Send.
create or replace function public.app_invite_preview(
  p_member_id uuid,
  p_format text,
  p_custom_body text default null,
  p_channel public.notification_channel default 'sms'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members%rowtype;
  v_r record;
  v_sms text;
  v_email text;
  v_to text;
  v_tpl text;
  v_locale text;
begin
  v_member := public.member_pin_authorize(p_member_id);
  select * into v_r from public.app_invite_render(v_member, p_channel, p_format, p_custom_body, '••••••');
  v_sms := public.app_invite_channel_problem(v_member, 'sms');
  v_email := public.app_invite_channel_problem(v_member, 'email');
  v_to := case p_channel
    when 'sms' then (select left(x, 5) || repeat('x', greatest(length(x) - 5, 0))
                     from public.normalise_msisdn(v_member.phone) x)
    else regexp_replace(coalesce(v_member.email, ''), '^(.).*(@.*)$', '\1***\2')
  end;
  select coalesce(o.settings->>'notification_locale', 'en') into v_locale
    from public.orgs o where o.id = v_member.org_id;
  select t.body into v_tpl
    from public.resolve_notification_template(v_member.org_id, 'app_invite', p_channel, v_locale) t;
  return jsonb_build_object(
    'body', v_r.body,
    'subject', v_r.subject,
    'link', v_r.link,
    'problem', coalesce(v_r.problem, case when length(v_r.body) >= 1000
      then 'The invite is too long once the links are filled in. Shorten the text.' end),
    'to', v_to,
    'can_sms', v_sms is null,
    'can_email', v_email is null,
    'sms_problem', v_sms,
    'email_problem', v_email,
    'template', v_tpl);
end;
$$;

revoke all on function public.app_invite_preview(uuid, text, text, public.notification_channel) from public, anon;
grant execute on function public.app_invite_preview(uuid, text, text, public.notification_channel) to authenticated;
