-- undo_check_in: only today's desk check-in, by its maker or a manager, never
-- across gyms. Run as one statement; it always raises, so nothing is kept.
do $$
declare
  v_owner record; v_desk record; v_member record; v_id uuid; v_out text := '';
  v_claims text;
begin
  select s.id, s.auth_user_id, s.org_id into v_owner from public.staff s
   where s.role = 'owner' and s.auth_user_id is not null limit 1;
  select m.id, m.home_branch_id into v_member from public.members m
   where m.org_id = v_owner.org_id
     and not exists (select 1 from public.attendance a
                      where a.member_id = m.id
                        and a.attended_on >= public.org_today(m.org_id) - 3)
   limit 1;

  v_claims := json_build_object('sub', v_owner.auth_user_id,
    'role', 'authenticated', 'org_id', v_owner.org_id, 'staff_id', v_owner.id,
    'staff_role', 'owner')::text;

  -- A card visit cannot be undone.
  insert into public.attendance (org_id, branch_id, member_id, method)
  values (v_owner.org_id, v_member.home_branch_id, v_member.id, 'card') returning id into v_id;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  v_out := v_out || ' card=' || (public.undo_check_in(v_id) ->> 'reason');
  reset role;
  delete from public.attendance where id = v_id;

  -- Neither can yesterday's.
  insert into public.attendance (org_id, branch_id, member_id, method, checked_in_at)
  values (v_owner.org_id, v_member.home_branch_id, v_member.id, 'manual', now() - interval '2 days')
  returning id into v_id;
  set local role authenticated;
  v_out := v_out || ' old=' || (public.undo_check_in(v_id) ->> 'reason');
  reset role;

  -- Today's desk visit: another gym gets nothing, the owner removes it once.
  insert into public.attendance (org_id, branch_id, member_id, method, checked_in_by)
  values (v_owner.org_id, v_member.home_branch_id, v_member.id, 'manual', v_owner.id)
  returning id into v_id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner.auth_user_id,
    'role', 'authenticated', 'org_id', gen_random_uuid(), 'staff_id', v_owner.id,
    'staff_role', 'owner')::text, true);
  set local role authenticated;
  v_out := v_out || ' other_org=' || (public.undo_check_in(v_id) ->> 'reason');
  perform set_config('request.jwt.claims', v_claims, true);
  v_out := v_out || ' undo=' || (public.undo_check_in(v_id) ->> 'ok');
  v_out := v_out || ' twice=' || (public.undo_check_in(v_id) ->> 'reason');
  reset role;
  v_out := v_out || ' audit_delete=' || (
    select count(*) from public.audit_log l where l.entity_id::text = v_id::text and lower(l.action::text) like '%delete%');

  -- Front desk cannot undo somebody else's check-in.
  select s.id, s.auth_user_id into v_desk from public.staff s
   where s.org_id = v_owner.org_id and s.role = 'front_desk' and s.auth_user_id is not null
     and v_member.home_branch_id = any (s.branch_ids) limit 1;
  if v_desk.id is not null then
    insert into public.attendance (org_id, branch_id, member_id, method, checked_in_by)
    values (v_owner.org_id, v_member.home_branch_id, v_member.id, 'manual', v_owner.id)
    returning id into v_id;
    perform set_config('request.jwt.claims', json_build_object('sub', v_desk.auth_user_id,
      'role', 'authenticated', 'org_id', v_owner.org_id, 'staff_id', v_desk.id,
      'staff_role', 'front_desk', 'branch_ids', json_build_array(v_member.home_branch_id))::text, true);
    set local role authenticated;
    v_out := v_out || ' desk_other=' || coalesce(public.undo_check_in(v_id) ->> 'reason', 'ALLOWED');
  else
    v_out := v_out || ' desk_other=skipped_no_front_desk';
  end if;

  raise exception 'ROLLBACK%', v_out;
end $$;
