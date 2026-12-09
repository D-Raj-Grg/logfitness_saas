-- Bulk app invite: owners and managers invite many active members at once.
-- Each member goes through invite_member_to_app (same PIN, render, scrub and
-- branch rules); one member's failure does not stop the rest.
--
-- Audience:
--   not_on_app -- active, never signed in to the app
--   all_active -- every active member (their PIN changes)
-- Both skip anyone invited in the last 7 days, so pressing Send twice, or
-- again next week, never re-texts the same people.

create or replace function public.app_invite_bulk_targets(
  p_audience text,
  p_channel public.notification_channel
)
returns table (member_id uuid, problem text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.jwt_org_id() is null or public.jwt_staff_id() is null
     or coalesce(public.jwt_staff_role()::text, '') not in ('owner', 'manager')
  then
    raise exception 'Only owners and managers can invite members in bulk'
      using errcode = 'insufficient_privilege';
  end if;
  if p_audience not in ('not_on_app', 'all_active') then
    raise exception 'Choose who to invite' using errcode = 'check_violation';
  end if;

  return query
  select m.id,
         coalesce(
           case when m.auth_user_id is not null
                 and exists (select 1 from public.staff s where s.auth_user_id = m.auth_user_id)
                then 'staff login' end,
           public.app_invite_channel_problem(m, p_channel))
    from public.members m
   where m.org_id = public.jwt_org_id()
     and m.status = 'active'
     and (public.jwt_is_owner() or public.has_branch_access(m.home_branch_id))
     and (p_audience = 'all_active' or m.app_first_login_at is null)
     and (m.app_invited_at is null or m.app_invited_at < now() - interval '7 days')
   order by m.full_name;
end;
$$;

revoke all on function public.app_invite_bulk_targets(text, public.notification_channel) from public, anon, authenticated;

-- Who would get it: counts plus one member to render the preview with.
create or replace function public.app_invite_bulk_count(
  p_audience text,
  p_channel public.notification_channel default 'sms'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
           'eligible', count(*) filter (where t.problem is null),
           'no_contact', count(*) filter (where t.problem is not null),
           'recently_invited', (
             select count(*) from public.members m
              where m.org_id = public.jwt_org_id() and m.status = 'active'
                and (public.jwt_is_owner() or public.has_branch_access(m.home_branch_id))
                and (p_audience = 'all_active' or m.app_first_login_at is null)
                and m.app_invited_at >= now() - interval '7 days'),
           'on_app', (
             select count(*) from public.members m
              where m.org_id = public.jwt_org_id() and m.status = 'active'
                and (public.jwt_is_owner() or public.has_branch_access(m.home_branch_id))
                and m.app_first_login_at is not null
                and (m.app_invited_at is null or m.app_invited_at < now() - interval '7 days')),
           'sample_member_id', (array_agg(t.member_id) filter (where t.problem is null))[1])
    into v
    from public.app_invite_bulk_targets(p_audience, p_channel) t;
  return v;
end;
$$;

revoke all on function public.app_invite_bulk_count(text, public.notification_channel) from public, anon;
grant execute on function public.app_invite_bulk_count(text, public.notification_channel) to authenticated;

create or replace function public.invite_members_to_app_bulk(
  p_audience text,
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
  v_t record;
  v_sent int := 0;
  v_failed int := 0;
  v_skipped int := 0;
  v_first_error text;
begin
  for v_t in select * from public.app_invite_bulk_targets(p_audience, p_channel) limit 1000 loop
    if v_t.problem is not null then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    begin
      perform public.invite_member_to_app(v_t.member_id, p_channel, p_format, p_custom_body);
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

revoke all on function public.invite_members_to_app_bulk(text, public.notification_channel, text, text) from public, anon;
grant execute on function public.invite_members_to_app_bulk(text, public.notification_channel, text, text) to authenticated;
