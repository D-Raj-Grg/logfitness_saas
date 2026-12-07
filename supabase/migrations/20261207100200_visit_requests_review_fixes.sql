-- Review fixes for visit_requests (20261207100000).
--
-- public_visit_request:
--   * A repeat from the same phone within 24 h no longer touches the open
--     booking: it answers {"result":"ok","visit_on":<asked day>} -- the same
--     shape a stranger gets -- and writes nothing. A caller who only knows a
--     phone number can no longer move someone's booking or rewrite its note.
--   * One org-level advisory lock covers dedupe lookup, cap count and insert, so
--     concurrent requests cannot overshoot the 30-per-hour cap (it also covers
--     the double tap the old per-phone lock was for).
--   * Dedupe compares v.phone = v_phone directly: app rows are stored
--     normalised, and the plain comparison can use visitors_org_phone_idx.
-- mark_visitor_arrived:
--   * Refuses unless the row is an app booking not yet marked arrived. A desk
--     visitor already got its welcome on insert; a second Arrived would only
--     re-date the visit. Same error style as convert_visitor (check_violation).

create or replace function public.public_visit_request(
  p_org_slug text,
  p_full_name text,
  p_phone text,
  p_visit_on date,
  p_interest text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_phone text;
  v_interest text := nullif(left(btrim(coalesce(p_interest, '')), 80), '');
  v_free text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_note text;
  v_recent integer;
  v_invalid constant jsonb := jsonb_build_object('result', 'invalid');
begin
  select * into c from public.visit_booking_context(p_org_slug);
  if c.org_id is null then
    return v_invalid;
  end if;

  if length(v_name) < 1 or length(v_name) > 120 then
    return v_invalid;
  end if;

  -- exactly a Nepali mobile: ten digits starting 9 (+977 / 00977 tolerated)
  v_phone := public.normalise_msisdn(p_phone);
  if v_phone is null then
    return v_invalid;
  end if;

  if p_visit_on is null or not (p_visit_on = any (c.days)) then
    return v_invalid;
  end if;

  v_note := nullif(concat_ws(E'\n',
    case when v_interest is not null then 'Interested in: ' || v_interest end,
    v_free
  ), '');

  -- one app booking at a time per org: dedupe, cap and insert see a stable count
  perform pg_advisory_xact_lock(hashtextextended('visit_request:' || c.org_id::text, 0));

  -- a repeat within 24 h: same answer, nothing written, the open booking untouched
  if exists (
    select 1
    from public.visitors v
    where v.org_id = c.org_id
      and v.phone = v_phone
      and v.source = 'app'
      and v.status = 'new'::public.visitor_status
      and v.created_at > now() - interval '24 hours'
  ) then
    return jsonb_build_object('result', 'ok', 'visit_on', p_visit_on::text);
  end if;

  select count(*) into v_recent
  from public.visitors v
  where v.org_id = c.org_id
    and v.source = 'app'
    and v.created_at > now() - interval '1 hour';
  if v_recent >= 30 then
    return jsonb_build_object('result', 'rate_limited');
  end if;

  insert into public.visitors (
    org_id, branch_id, kind, full_name, phone, visited_on, note, status, source
  )
  values (
    c.org_id, c.branch_id, 'enquiry'::public.visitor_kind, v_name, v_phone,
    p_visit_on, v_note, 'new'::public.visitor_status, 'app'
  );

  return jsonb_build_object('result', 'ok', 'visit_on', p_visit_on::text);
end;
$$;

create or replace function public.mark_visitor_arrived(p_visitor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.visitors%rowtype;
begin
  if not public.jwt_is_staff() then
    raise exception 'Only staff can mark a visitor arrived'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v
  from public.visitors x
  where x.id = p_visitor_id and public.is_org_member(x.org_id)
  for update;
  if not found then
    raise exception 'Visitor not found' using errcode = 'no_data_found';
  end if;

  if public.jwt_staff_role() not in (
    'owner'::public.staff_role, 'manager'::public.staff_role, 'front_desk'::public.staff_role
  ) then
    raise exception 'Only an owner, manager or front desk can mark a visitor arrived'
      using errcode = 'insufficient_privilege';
  end if;

  if not public.has_branch_access(v.branch_id) then
    raise exception 'You cannot change a visitor logged at another branch'
      using errcode = 'insufficient_privilege';
  end if;

  if v.source <> 'app' then
    raise exception 'Only a visit booked in the app can be marked arrived'
      using errcode = 'check_violation';
  end if;

  if v.arrived_at is not null then
    raise exception 'That visitor has already been marked arrived'
      using errcode = 'check_violation';
  end if;

  update public.visitors x
     set arrived_at = now(),
         visited_on = public.org_today(x.org_id),
         status = case when x.status = 'new'::public.visitor_status
                       then 'contacted'::public.visitor_status else x.status end
   where x.id = p_visitor_id
  returning * into v;

  perform public.send_visitor_welcome(v);
end;
$$;

-- create or replace keeps the ACLs set in 20261207100000; restated for clarity.
revoke all on function public.public_visit_request(text, text, text, date, text, text) from public, anon, authenticated;
grant execute on function public.public_visit_request(text, text, text, date, text, text) to service_role;
revoke all on function public.mark_visitor_arrived(uuid) from public, anon;
grant execute on function public.mark_visitor_arrived(uuid) to authenticated;
