-- Undo a check-in clicked by mistake. Deleting attendance stays owners-only at
-- the table; this is the one narrow way in for the desk. The attendance_audit
-- trigger keeps a copy of the removed row and who removed it.
--
-- Only a desk (manual) check-in, from today, not yet checked out, with no later
-- visit that day, removed by whoever made it or by an owner or manager. A card
-- or door-QR visit proves the member was there, so it cannot be undone.
create or replace function public.undo_check_in(p_attendance_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.attendance%rowtype;
  v_reason text;
begin
  select * into v_row
    from public.attendance a
   where a.id = p_attendance_id and a.org_id = public.jwt_org_id()
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if public.is_org_member(v_row.org_id) is not true
     or public.has_permission('checkin.use') is not true
     or public.has_branch_access(v_row.branch_id) is not true then
    raise exception 'Not allowed to undo this check-in'
      using errcode = 'insufficient_privilege';
  end if;

  v_reason := case
    when v_row.method <> 'manual' or v_row.device_id is not null then 'not_desk'
    when v_row.attended_on <> public.org_today(v_row.org_id) then 'not_today'
    when v_row.checked_out_at is not null then 'checked_out'
    when exists (
      select 1 from public.attendance a
       where a.member_id = v_row.member_id
         and a.attended_on = v_row.attended_on
         and a.checked_in_at > v_row.checked_in_at
    ) then 'later_visit'
    when v_row.checked_in_by is distinct from public.jwt_staff_id()
         and not exists (
           select 1 from public.staff s
            where s.id = public.jwt_staff_id()
              and s.org_id = v_row.org_id
              and s.role in ('owner', 'manager')
         ) then 'not_yours'
  end;

  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  delete from public.attendance a where a.id = v_row.id;

  return jsonb_build_object('ok', true, 'reason', null);
end;
$$;

revoke execute on function public.undo_check_in(uuid) from public, anon;
grant execute on function public.undo_check_in(uuid) to authenticated;
