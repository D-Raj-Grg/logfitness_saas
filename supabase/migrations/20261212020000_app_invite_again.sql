-- Sending the app invite again: the caller picks who, how long to leave between
-- messages, and how many go now. A "reminder" re-sends the link without making
-- a new PIN, so repeat marketing does not break anyone's login.
--
-- Bulk messages skip members who opted out. The single invite on a member's
-- profile is unchanged.

drop function if exists public.app_invite_bulk_count(text, public.notification_channel);
drop function if exists public.invite_members_to_app_bulk(text, public.notification_channel, text, text);
drop function if exists public.app_invite_bulk_targets(text, public.notification_channel);

-- Everyone in the audience, each with why they would be left out (or null).
create function public.app_invite_bulk_targets(
  p_audience text,
  p_channel public.notification_channel,
  p_gap_days integer,
  p_reminder boolean
)
returns table (member_id uuid, problem text, contacted_at timestamptz, on_app boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_gap interval;
begin
  if public.jwt_org_id() is null or public.jwt_staff_id() is null
     or coalesce(public.jwt_staff_role()::text, '') not in ('owner', 'manager')
  then
    raise exception 'Only owners and managers can invite members in bulk'
      using errcode = 'insufficient_privilege';
  end if;
  if p_audience not in ('not_on_app', 'never_invited', 'invited_waiting', 'quiet', 'all_active') then
    raise exception 'Choose who to invite' using errcode = 'check_violation';
  end if;
  if p_gap_days is null or p_gap_days not between 0 and 365 then
    raise exception 'Choose how long to leave between messages' using errcode = 'check_violation';
  end if;
  -- Even "any time" keeps ten minutes, so a double press does not text twice.
  v_gap := case when p_gap_days = 0 then interval '10 minutes'
                else make_interval(days => p_gap_days) end;

  return query
  select m.id,
         case
           when m.auth_user_id is not null
                and exists (select 1 from public.staff s where s.auth_user_id = m.auth_user_id)
             then 'no_contact'
           when public.app_invite_channel_problem(m, p_channel) is not null then 'no_contact'
           when m.notifications_opt_out
                or (p_channel = 'sms' and exists (
                      select 1 from public.sms_opt_outs o
                       where o.org_id = m.org_id
                         and o.msisdn = public.normalise_msisdn(m.phone)))
             then 'opted_out'
           when last.at > now() - v_gap then 'recent'
           when p_reminder
                and not exists (select 1 from public.member_pins p where p.member_id = m.id)
             then 'no_pin'
         end,
         last.at,
         m.app_first_login_at is not null
    from public.members m
    cross join lateral (
      -- Invites stamp the member; reminders only leave their message behind.
      select greatest(
        m.app_invited_at,
        (select max(n.created_at) from public.notification_messages n
          where n.member_id = m.id and n.org_id = m.org_id
            and n.dedupe_key like 'app\_reminder:%')
      ) as at
    ) last
   where m.org_id = public.jwt_org_id()
     and m.status = 'active'
     and m.archived_at is null
     and (public.jwt_is_owner() or public.has_branch_access(m.home_branch_id))
     and case p_audience
           when 'not_on_app' then m.app_first_login_at is null
           when 'never_invited' then m.app_first_login_at is null and m.app_invited_at is null
           when 'invited_waiting' then m.app_first_login_at is null and m.app_invited_at is not null
           when 'quiet' then m.app_first_login_at is not null
                and coalesce(m.app_last_login_at, m.app_first_login_at) < now() - interval '30 days'
           else true
         end;
end;
$$;
revoke all on function public.app_invite_bulk_targets(text, public.notification_channel, integer, boolean)
  from public, anon, authenticated;

-- The reminder as one member would read it. No PIN, links only by placeholder.
create function public.app_reminder_render(
  p_member public.members,
  p_custom_body text
)
returns table (subject text, body text, problem text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org public.orgs%rowtype;
  v_card integer;
  v_text text;
begin
  select * into v_org from public.orgs where id = p_member.org_id;
  v_text := coalesce(
    nullif(btrim(p_custom_body), ''),
    'Hi {{first_name}}, have you tried the {{gym_name}} app? {{app_link}} Sign in with {{login_id}} and your PIN. Forgot it? Tap Forgot PIN.');

  if length(v_text) > 480 then
    raise exception 'The text is too long (480 characters at most).' using errcode = 'check_violation';
  end if;
  if v_text ~* '(://|www\.)' then
    raise exception 'Use {{app_link}}, {{ios_link}} or {{android_link}} for links; typed links are not allowed.'
      using errcode = 'check_violation';
  end if;
  if v_text like '%{{pin}}%' then
    raise exception 'A reminder keeps their PIN. Remove {{pin}}, or send a new-PIN invite.'
      using errcode = 'check_violation';
  end if;

  problem := case
    when (v_text like '%{{app_link}}%' and v_org.settings->>'app_download_url' is null)
      or (v_text like '%{{ios_link}}%' and v_org.settings->>'app_ios_url' is null)
      or (v_text like '%{{android_link}}%' and v_org.settings->>'app_android_url' is null)
    then 'A link in this text is not set yet. Add it in Settings → Member app.'
  end;

  select mo.card_no into v_card from public.member_overview mo where mo.id = p_member.id;
  subject := 'The ' || v_org.name || ' app';
  body := public.render_notification_template(v_text, jsonb_build_object(
    'first_name', split_part(btrim(p_member.full_name), ' ', 1),
    'member_name', p_member.full_name,
    'gym_name', v_org.name,
    'login_id', case when v_card is not null then lpad(v_card::text, 4, '0')
                     else regexp_replace(coalesce(p_member.phone, ''), '\D', '', 'g') end,
    'app_link', coalesce(v_org.settings->>'app_download_url', ''),
    'ios_link', coalesce(v_org.settings->>'app_ios_url', ''),
    'android_link', coalesce(v_org.settings->>'app_android_url', '')));
  return next;
end;
$$;
revoke all on function public.app_reminder_render(public.members, text) from public, anon, authenticated;

create function public.app_reminder_preview(p_member_id uuid, p_custom_body text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.members%rowtype;
  v_r record;
begin
  if public.has_permission('members.app_invite_bulk') is not true then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  select * into v_member from public.members m
   where m.id = p_member_id and m.org_id = public.jwt_org_id()
     and (public.jwt_is_owner() or public.has_branch_access(m.home_branch_id));
  if not found then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;
  select * into v_r from public.app_reminder_render(v_member, p_custom_body);
  return jsonb_build_object('subject', v_r.subject, 'body', v_r.body, 'problem', v_r.problem);
end;
$$;
revoke all on function public.app_reminder_preview(uuid, text) from public, anon;
grant execute on function public.app_reminder_preview(uuid, text) to authenticated;

create function public.app_invite_bulk_count(
  p_audience text,
  p_channel public.notification_channel default 'sms',
  p_gap_days integer default 7,
  p_reminder boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'eligible', count(*) filter (where t.problem is null),
    'no_contact', count(*) filter (where t.problem = 'no_contact'),
    'opted_out', count(*) filter (where t.problem = 'opted_out'),
    'recently_invited', count(*) filter (where t.problem = 'recent'),
    'no_pin', count(*) filter (where t.problem = 'no_pin'),
    'on_app', count(*) filter (where t.problem is null and t.on_app),
    'sample_member_id', (array_agg(t.member_id order by t.contacted_at nulls first)
                           filter (where t.problem is null))[1])
  from public.app_invite_bulk_targets(p_audience, p_channel, p_gap_days, p_reminder) t;
$$;
revoke all on function public.app_invite_bulk_count(text, public.notification_channel, integer, boolean)
  from public, anon;
grant execute on function public.app_invite_bulk_count(text, public.notification_channel, integer, boolean)
  to authenticated;

create function public.invite_members_to_app_bulk(
  p_audience text,
  p_channel public.notification_channel default 'sms',
  p_format text default 'page',
  p_custom_body text default null,
  p_gap_days integer default 7,
  p_limit integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t record;
  v_member public.members%rowtype;
  v_r record;
  v_reminder boolean := p_format = 'reminder';
  v_sent int := 0;
  v_failed int := 0;
  v_skipped int := 0;
  v_first_error text;
begin
  if public.jwt_staff_id() is not null and not public.has_permission('members.app_invite_bulk') then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  if p_limit is not null and p_limit not between 1 and 1000 then
    raise exception 'Send between 1 and 1000 at a time' using errcode = 'check_violation';
  end if;

  select count(*) into v_skipped
    from public.app_invite_bulk_targets(p_audience, p_channel, p_gap_days, v_reminder) t
   where t.problem is not null;

  -- Longest left alone goes first, so each batch moves on to new people.
  for v_t in
    select * from public.app_invite_bulk_targets(p_audience, p_channel, p_gap_days, v_reminder) t
     where t.problem is null
     order by t.contacted_at nulls first, t.member_id
     limit coalesce(p_limit, 1000)
  loop
    begin
      if v_reminder then
        select * into v_member from public.members where id = v_t.member_id;
        select * into v_r from public.app_reminder_render(v_member, p_custom_body);
        if v_r.problem is not null then
          raise exception '%', v_r.problem using errcode = 'check_violation';
        end if;
        -- An 'announcement', so a STOP reply applies to it like any offer.
        insert into public.notification_messages
          (org_id, branch_id, member_id, channel, event, to_address, subject, body, dedupe_key, created_by)
        values
          (v_member.org_id, v_member.home_branch_id, v_member.id, p_channel, 'announcement',
           case p_channel when 'sms' then public.normalise_msisdn(v_member.phone)
                          else btrim(v_member.email) end,
           case when p_channel = 'email' then v_r.subject end, v_r.body,
           'app_reminder:' || v_member.id || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
           public.jwt_staff_id());
      else
        perform public.invite_member_to_app(v_t.member_id, p_channel, p_format, p_custom_body);
      end if;
      v_sent := v_sent + 1;
    exception when others then
      v_failed := v_failed + 1;
      v_first_error := coalesce(v_first_error, sqlerrm);
      -- the same wording problem (link not set, bad text) fails everyone: stop
      if v_sent = 0 and v_failed >= 3 then
        exit;
      end if;
    end;
  end loop;

  if v_sent = 0 and v_failed > 0 then
    raise exception '%', v_first_error using errcode = 'check_violation';
  end if;

  return jsonb_build_object('sent', v_sent, 'skipped', v_skipped,
                            'failed', v_failed, 'first_error', v_first_error);
end;
$$;
revoke all on function public.invite_members_to_app_bulk(text, public.notification_channel, text, text, integer, integer)
  from public, anon;
grant execute on function public.invite_members_to_app_bulk(text, public.notification_channel, text, text, integer, integer)
  to authenticated;
