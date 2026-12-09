-- Freeze is capped at 7 days and can be switched off per gym.
--
-- Members were using long freezes to stretch a paid month. From here:
--   * every freeze is booked for at most 7 days (resume date <= today + 7);
--   * a freeze with no resume date (the old 2-arg call the Flutter staff app
--     still makes) is booked for exactly 7 days instead of staying open;
--   * orgs.settings.freeze_enabled = false refuses any new freeze. No stored
--     value means ON, so gyms keep today's behaviour until the owner says no.
-- Freezes already running are untouched; unfreeze and the nightly sweep are
-- unchanged.

create or replace function public.freeze_membership(
  p_membership_id uuid,
  p_notes text default null,
  p_frozen_until date default null
)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  membership public.memberships%rowtype;
  today date;
  v_until date := p_frozen_until;
  v_settings jsonb;
begin
  select * into membership from public.memberships where id = p_membership_id;
  if not found then
    raise exception 'Membership not found' using errcode = 'no_data_found';
  end if;

  select o.settings into v_settings from public.orgs o where o.id = membership.org_id;
  if coalesce(v_settings -> 'freeze_enabled', 'true'::jsonb) = 'false'::jsonb then
    raise exception 'Freezing memberships is turned off for this gym'
      using errcode = 'check_violation';
  end if;

  if membership.status <> 'active' then
    raise exception 'Only an active membership can be frozen' using errcode = 'check_violation';
  end if;

  today := public.org_today(membership.org_id);

  if v_until is null then
    v_until := today + 7;
  end if;

  if v_until <= today then
    raise exception 'The resume date must be after today' using errcode = 'check_violation';
  end if;
  if v_until > today + 7 then
    raise exception 'A freeze can last at most 7 days' using errcode = 'check_violation';
  end if;

  update public.memberships
     set status = 'frozen',
         frozen_on = today,
         frozen_until = v_until,
         notes = coalesce(p_notes, notes)
   where id = membership.id
  returning * into membership;

  return jsonb_build_object(
    'membership_id', membership.id,
    'frozen_on', membership.frozen_on,
    'frozen_until', membership.frozen_until,
    'days', membership.frozen_until - membership.frozen_on
  );
end;
$function$;

-- The owner's switch. Same validation shape as track_check_out.
create or replace function public.set_org_setting(_key text, _value jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_org uuid := public.jwt_org_id();
  v_int integer;
  v_text text;
  v_days integer[];
  v_result jsonb;
begin
  if v_org is null
     or not (
       coalesce(public.jwt_is_owner(), false)
       or (_key = 'weekly_off'
           and coalesce(public.jwt_staff_role() = 'manager'::public.staff_role, false))
     )
  then
    raise exception 'Only the owner can change gym preferences'
      using errcode = '42501';
  end if;

  if _key = 'class_cancellation_window_minutes' then
    if _value is null or jsonb_typeof(_value) <> 'number'
       or (_value #>> '{}') !~ '^[0-9]+$' then
      raise exception 'class_cancellation_window_minutes must be a whole number of minutes'
        using errcode = '22023';
    end if;
    v_int := (_value #>> '{}')::integer;
    if v_int < 0 or v_int > 10080 then
      raise exception 'class_cancellation_window_minutes must be between 0 and 10080'
        using errcode = '22023';
    end if;
  elsif _key = 'notification_locale' then
    if _value is null or jsonb_typeof(_value) <> 'string'
       or (_value #>> '{}') not in ('en', 'ne') then
      raise exception 'notification_locale must be "en" or "ne"'
        using errcode = '22023';
    end if;
  elsif _key in ('track_check_out', 'freeze_enabled') then
    if _value is null or jsonb_typeof(_value) <> 'boolean' then
      raise exception '% must be true or false', _key
        using errcode = '22023';
    end if;
  elsif _key = 'balance_url' then
    if _value is not null and jsonb_typeof(_value) <> 'null' then
      if jsonb_typeof(_value) <> 'string' then
        raise exception 'balance_url must be a link or null' using errcode = '22023';
      end if;
      v_text := btrim(_value #>> '{}');
      if length(v_text) > 200
         or (v_text !~ '^https://[^\s]+$' and v_text !~ '^http://localhost(:[0-9]+)?(/[^\s]*)?$')
      then
        raise exception 'balance_url must be an https:// link of at most 200 characters'
          using errcode = '22023';
      end if;
      if v_text ~ '[?&](card_no|c)=' then
        raise exception 'balance_url must not carry c= or card_no= itself; each card''s token is added to it'
          using errcode = '22023';
      end if;
      _value := to_jsonb(v_text);
    else
      _value := 'null'::jsonb;
    end if;
  elsif _key = 'weekly_off' then
    if _value is null or jsonb_typeof(_value) <> 'array' then
      raise exception 'weekly_off must be a list of weekdays, each 1 (Monday) to 7 (Sunday)'
        using errcode = '22023';
    end if;
    if jsonb_array_length(_value) > 7
       or exists (
         select 1 from jsonb_array_elements(_value) e
         where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[1-7]$'
       )
    then
      raise exception 'weekly_off must be a list of weekdays, each 1 (Monday) to 7 (Sunday)'
        using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct (e #>> '{}')::integer order by (e #>> '{}')::integer), '{}')
      into v_days
    from jsonb_array_elements(_value) e;
    _value := to_jsonb(v_days);
  else
    raise exception 'Unknown setting: %', _key using errcode = '22023';
  end if;

  update public.orgs
     set settings = jsonb_set(coalesce(settings, '{}'::jsonb), array[_key], _value, true)
   where id = v_org
  returning settings into v_result;

  return v_result;
end;
$function$;
