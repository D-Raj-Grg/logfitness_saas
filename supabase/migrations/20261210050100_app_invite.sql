-- Invite to the app (2026-12-09). Spec: docs/superpowers/specs/2026-12-09-app-invite-design.md
--
-- The desk invites a member in one tap: a new PIN is made and an invite is
-- queued by SMS (or email) carrying the download link, the member's login id
-- (card number, else phone) and the PIN. Four formats: page / ios / android
-- use the gym's editable templates (events app_invite, app_invite_ios,
-- app_invite_android); custom is text typed in the dialog. Every invite text
-- must contain {{pin}}. Invite messages follow the Forgot PIN rules (hidden from
-- staff until final, scrubbed, masked on the Phone page, never re-queued).
--
-- Links live in orgs.settings (owner only): app_ios_url, app_android_url,
-- app_download_url. public_app_links() lets the public download pages read
-- them. Android APKs are uploaded to the public bucket app-builds/<org_id>/.

-- 1. Built-in wording -----------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.notification_default_template(public.notification_event,public.notification_channel,text)'::regprocedure);
  v_new text;
begin
  if v_def like '%app_invite%' then
    return;
  end if;
  v_new := replace(v_def, E'\n  ) as t(event, locale, subject, body)',
    E',\n'
    || E'    (''app_invite'', ''en'', ''Your {{gym_name}} app login'',\n'
    || E'     ''Hi {{first_name}}, get the {{gym_name}} app: {{app_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.''),\n'
    || E'    (''app_invite'', ''ne'', ''{{gym_name}} एप लगइन'',\n'
    || E'     ''नमस्ते {{first_name}}, {{gym_name}} एप यहाँबाट लिनुहोस्: {{app_link}} {{login_id}} र PIN {{pin}} बाट साइन इन गर्नुहोस्। PIN कसैलाई नदिनुहोस्।''),\n'
    || E'    (''app_invite_ios'', ''en'', ''Your {{gym_name}} app login'',\n'
    || E'     ''Hi {{first_name}}, get the {{gym_name}} app on iPhone: {{ios_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.''),\n'
    || E'    (''app_invite_ios'', ''ne'', ''{{gym_name}} एप लगइन'',\n'
    || E'     ''नमस्ते {{first_name}}, iPhone मा {{gym_name}} एप: {{ios_link}} {{login_id}} र PIN {{pin}} बाट साइन इन गर्नुहोस्। PIN कसैलाई नदिनुहोस्।''),\n'
    || E'    (''app_invite_android'', ''en'', ''Your {{gym_name}} app login'',\n'
    || E'     ''Hi {{first_name}}, get the {{gym_name}} app for Android: {{android_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.''),\n'
    || E'    (''app_invite_android'', ''ne'', ''{{gym_name}} एप लगइन'',\n'
    || E'     ''नमस्ते {{first_name}}, Android मा {{gym_name}} एप: {{android_link}} {{login_id}} र PIN {{pin}} बाट साइन इन गर्नुहोस्। PIN कसैलाई नदिनुहोस्।'')'
    || E'\n  ) as t(event, locale, subject, body)');
  if v_new = v_def then
    raise exception 'notification_default_template: values list end not found';
  end if;
  execute v_new;
end;
$$;

-- 2. An invite template must keep {{pin}} --------------------------------------
create or replace function public.notification_templates_invite_pin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.event::text in ('app_invite', 'app_invite_ios', 'app_invite_android')
     and position('{{pin}}' in new.body) = 0
  then
    raise exception 'The invite must include {{pin}} so the member can sign in.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function public.notification_templates_invite_pin() from public, anon, authenticated;

create trigger notification_templates_invite_pin
  before insert or update on public.notification_templates
  for each row execute function public.notification_templates_invite_pin();

-- 3. Member app status ---------------------------------------------------------
alter table public.members
  add column if not exists app_invited_at timestamptz,
  add column if not exists app_invited_via text,
  add column if not exists app_first_login_at timestamptz,
  add column if not exists app_last_login_at timestamptz;

alter table public.members
  add constraint members_app_invited_via_check
  check (app_invited_via is null or app_invited_via in ('sms', 'email'));

-- 4. PIN-carrying events: the Forgot PIN rules now cover invites too ------------
create or replace function public.notification_carries_pin(p_event public.notification_event)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_event::text in ('pin_reset', 'app_invite', 'app_invite_ios', 'app_invite_android');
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
    and (not public.notification_carries_pin(event)
         or status in ('sent', 'skipped', 'cancelled', 'failed'))
  );

do $$
declare
  v_old constant text := 'm.event = ''pin_reset''::public.notification_event';
  v_new constant text := 'public.notification_carries_pin(m.event)';
  v_def text;
begin
  v_def := pg_get_functiondef('public.phone_thread(text,integer)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'phone_thread: pin mask not found';
  end if;
  execute replace(v_def, v_old, v_new);
  v_def := pg_get_functiondef('public.phone_conversations(text,integer)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'phone_conversations: pin mask not found';
  end if;
  execute replace(v_def, v_old, v_new);
end;
$$;

-- 5. Links ---------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.set_org_setting(text,jsonb)'::regprocedure);
  v_new text;
begin
  if v_def like '%app_ios_url%' then
    return;
  end if;
  v_new := regexp_replace(v_def,
    '(\n\s*else\s*\n\s*raise exception ''Unknown setting)',
    E'\n  elsif _key in (''app_ios_url'', ''app_android_url'', ''app_download_url'') then\n'
    || E'    if _value is not null and jsonb_typeof(_value) <> ''null'' then\n'
    || E'      if jsonb_typeof(_value) <> ''string'' then\n'
    || E'        raise exception ''% must be a link or null'', _key using errcode = ''22023'';\n'
    || E'      end if;\n'
    || E'      v_text := btrim(_value #>> ''{}'');\n'
    || E'      if length(v_text) > 300 or v_text !~ ''^https://[^[:space:]]+$'' then\n'
    || E'        raise exception ''% must be an https:// link of at most 300 characters'', _key\n'
    || E'          using errcode = ''22023'';\n'
    || E'      end if;\n'
    || E'      _value := to_jsonb(v_text);\n'
    || E'    else\n'
    || E'      _value := ''null''::jsonb;\n'
    || E'    end if;\\1');
  if v_new = v_def then
    raise exception 'set_org_setting: could not find the Unknown setting branch to patch';
  end if;
  execute v_new;
end;
$$;

-- LOG Fitness starts with its App Store link; the rest is set in Settings.
update public.orgs
   set settings = coalesce(settings, '{}'::jsonb)
                  || jsonb_build_object('app_ios_url', 'https://apps.apple.com/app/id6832487768')
 where id = '597b0fd6-263a-43c9-8c80-2c64e1b18591'
   and not (coalesce(settings, '{}'::jsonb) ? 'app_ios_url');

create or replace function public.public_app_links(p_org_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'gym_name', o.name,
           'ios_url', o.settings->>'app_ios_url',
           'android_url', o.settings->>'app_android_url',
           'download_url', o.settings->>'app_download_url')
  from public.orgs o
  where o.slug = p_org_slug and o.status = 'active'::public.org_status;
$$;

revoke all on function public.public_app_links(text) from public;
grant execute on function public.public_app_links(text) to anon, authenticated, service_role;

-- 6. The invite ----------------------------------------------------------------
-- Everything both the preview and the send need, in one place. p_pin is the
-- text put where {{pin}} goes.
create or replace function public.app_invite_render(
  p_member public.members,
  p_channel public.notification_channel,
  p_format text,
  p_custom_body text,
  p_pin text
)
returns table (event public.notification_event, subject text, body text, link text, problem text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org public.orgs%rowtype;
  v_locale text;
  v_event public.notification_event;
  v_tpl record;
  v_card integer;
  v_login text;
  v_link text;
  v_vars jsonb;
begin
  select * into v_org from public.orgs where id = p_member.org_id;
  v_locale := coalesce(v_org.settings->>'notification_locale', 'en');

  v_event := case p_format
    when 'page' then 'app_invite' when 'custom' then 'app_invite'
    when 'ios' then 'app_invite_ios' when 'android' then 'app_invite_android'
  end::public.notification_event;
  if v_event is null then
    raise exception 'Pick an invite format' using errcode = 'check_violation';
  end if;

  v_link := case p_format
    when 'ios' then v_org.settings->>'app_ios_url'
    when 'android' then v_org.settings->>'app_android_url'
    else v_org.settings->>'app_download_url'
  end;

  if p_format = 'custom' then
    if p_custom_body is null or btrim(p_custom_body) = '' then
      raise exception 'Write the invite text' using errcode = 'check_violation';
    end if;
    if position('{{pin}}' in p_custom_body) = 0 then
      raise exception 'The invite must include {{pin}} so the member can sign in.'
        using errcode = 'check_violation';
    end if;
    if length(p_custom_body) > 480 then
      raise exception 'The invite text is too long (480 characters at most).'
        using errcode = 'check_violation';
    end if;
    subject := 'Your ' || v_org.name || ' app login';
    body := p_custom_body;
  else
    select * into v_tpl from public.resolve_notification_template(v_org.id, v_event, p_channel, v_locale);
    subject := v_tpl.subject;
    body := v_tpl.body;
  end if;

  select mo.card_no into v_card from public.member_overview mo where mo.id = p_member.id;
  v_login := case when v_card is not null then lpad(v_card::text, 4, '0')
                  else regexp_replace(coalesce(p_member.phone, ''), '\D', '', 'g') end;

  v_vars := jsonb_build_object(
    'first_name', split_part(btrim(p_member.full_name), ' ', 1),
    'member_name', p_member.full_name,
    'gym_name', v_org.name,
    'login_id', v_login,
    'pin', p_pin,
    'app_link', coalesce(v_org.settings->>'app_download_url', ''),
    'ios_link', coalesce(v_org.settings->>'app_ios_url', ''),
    'android_link', coalesce(v_org.settings->>'app_android_url', ''));

  -- A custom text may use any link; the three templates need their own.
  problem := case
    when p_format = 'custom' and body !~ '\{\{(app|ios|android)_link\}\}' then null
    when p_format = 'custom' and (
           (body like '%{{app_link}}%' and v_org.settings->>'app_download_url' is null)
        or (body like '%{{ios_link}}%' and v_org.settings->>'app_ios_url' is null)
        or (body like '%{{android_link}}%' and v_org.settings->>'app_android_url' is null))
      then 'A link in this text is not set yet. Add it in Settings → Member app.'
    when p_format <> 'custom' and v_link is null
      then 'This download link is not set yet. Add it in Settings → Member app.'
  end;

  event := v_event;
  subject := public.render_notification_template(subject, v_vars);
  body := public.render_notification_template(body, v_vars);
  link := v_link;
  return next;
end;
$$;

revoke all on function public.app_invite_render(public.members, public.notification_channel, text, text, text)
  from public, anon, authenticated, service_role;

-- Why a channel cannot carry the invite, or null when it can.
create or replace function public.app_invite_channel_problem(p_member public.members, p_channel public.notification_channel)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_channel = 'sms' and public.normalise_msisdn(p_member.phone) is null
      then 'This member has no mobile number.'
    when p_channel = 'email' and nullif(btrim(coalesce(p_member.email, '')), '') is null
      then 'This member has no email address.'
    when p_channel not in ('sms', 'email')
      then 'Invites go by SMS or email.'
    when not public.org_can_send(p_member.org_id, p_channel)
      then case p_channel when 'sms' then 'SMS is not set up for this gym.'
                          else 'Email is not set up for this gym.' end
  end;
$$;

revoke all on function public.app_invite_channel_problem(public.members, public.notification_channel)
  from public, anon, authenticated, service_role;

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
  return jsonb_build_object(
    'body', v_r.body,
    'subject', v_r.subject,
    'link', v_r.link,
    'problem', v_r.problem,
    'to', v_to,
    'can_sms', v_sms is null,
    'can_email', v_email is null,
    'sms_problem', v_sms,
    'email_problem', v_email);
end;
$$;

revoke all on function public.app_invite_preview(uuid, text, text, public.notification_channel) from public, anon;
grant execute on function public.app_invite_preview(uuid, text, text, public.notification_channel) to authenticated;

create or replace function public.invite_member_to_app(
  p_member_id uuid,
  p_channel public.notification_channel default 'sms',
  p_format text default 'page',
  p_custom_body text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members%rowtype;
  v_problem text;
  v_pin text;
  v_had boolean;
  v_r record;
  v_to text;
begin
  v_member := public.member_pin_authorize(p_member_id);

  if v_member.auth_user_id is not null
     and exists (select 1 from public.staff s where s.auth_user_id = v_member.auth_user_id)
  then
    raise exception 'This member''s app account is also a staff login; a PIN cannot be set'
      using errcode = 'insufficient_privilege';
  end if;

  v_problem := public.app_invite_channel_problem(v_member, p_channel);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'check_violation';
  end if;

  -- Validate the text before touching the PIN.
  select * into v_r from public.app_invite_render(v_member, p_channel, p_format, p_custom_body, '000000');
  if v_r.problem is not null then
    raise exception '%', v_r.problem using errcode = 'check_violation';
  end if;

  v_pin := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  select exists (select 1 from public.member_pins where member_id = p_member_id) into v_had;
  -- pin_reset_requests.delivery knows only sms / desk; an emailed invite counts as desk.
  perform set_config('app.pin_delivery', case p_channel when 'sms' then 'sms' else 'desk' end, true);
  insert into public.member_pins (member_id, org_id, pin_hash, failed_attempts, locked_until, lock_level, set_by, set_at)
  values (p_member_id, v_member.org_id, extensions.crypt(v_pin, extensions.gen_salt('bf', 8)),
          0, null, 0, public.jwt_staff_id(), now())
  on conflict (member_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null,
        set_by = excluded.set_by, set_at = excluded.set_at;
  perform set_config('app.pin_delivery', '', true);
  perform public.member_pin_audit(v_member, v_had, true);

  select * into v_r from public.app_invite_render(v_member, p_channel, p_format, p_custom_body, v_pin);
  v_to := case p_channel when 'sms' then public.normalise_msisdn(v_member.phone) else btrim(v_member.email) end;

  insert into public.notification_messages
    (org_id, branch_id, member_id, channel, event, to_address, subject, body, dedupe_key, created_by)
  values
    (v_member.org_id, v_member.home_branch_id, p_member_id, p_channel, v_r.event, v_to,
     case when p_channel = 'email' then v_r.subject end, v_r.body,
     'app_invite:' || p_member_id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
     public.jwt_staff_id());

  update public.members
     set app_invited_at = now(), app_invited_via = p_channel::text
   where id = p_member_id;

  return jsonb_build_object('result', 'ok', 'to',
    case p_channel when 'sms' then left(v_to, 5) || repeat('x', greatest(length(v_to) - 5, 0))
                   else regexp_replace(v_to, '^(.).*(@.*)$', '\1***\2') end);
end;
$$;

revoke all on function public.invite_member_to_app(uuid, public.notification_channel, text, text) from public, anon;
grant execute on function public.invite_member_to_app(uuid, public.notification_channel, text, text) to authenticated;

-- 7. First / last app sign-in (member-login calls this) --------------------------
create or replace function public.member_app_login_stamp(p_member_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.members
     set app_first_login_at = coalesce(app_first_login_at, now()),
         app_last_login_at = clock_timestamp()
   where id = p_member_id;
$$;

revoke all on function public.member_app_login_stamp(uuid) from public, anon, authenticated;
grant execute on function public.member_app_login_stamp(uuid) to service_role;

-- 8. APK storage -------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-builds', 'app-builds', true, 104857600,
        array['application/vnd.android.package-archive', 'application/octet-stream'])
on conflict (id) do nothing;

create policy "owners upload their gym's app builds" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'app-builds'
              and (storage.foldername(name))[1] = public.jwt_org_id()::text
              and public.jwt_is_owner()
              and lower(name) like '%.apk');

create policy "owners replace their gym's app builds" on storage.objects
  for update to authenticated
  using (bucket_id = 'app-builds'
         and (storage.foldername(name))[1] = public.jwt_org_id()::text
         and public.jwt_is_owner());

create policy "owners delete their gym's app builds" on storage.objects
  for delete to authenticated
  using (bucket_id = 'app-builds'
         and (storage.foldername(name))[1] = public.jwt_org_id()::text
         and public.jwt_is_owner());

create policy "staff list their gym's app builds" on storage.objects
  for select to authenticated
  using (bucket_id = 'app-builds'
         and (storage.foldername(name))[1] = public.jwt_org_id()::text
         and public.jwt_is_staff());
