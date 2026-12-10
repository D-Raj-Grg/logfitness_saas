-- Front desk at another branch cannot add or close notes on this member.
-- Run as one statement; it always raises, so nothing is kept.
do $$
declare
  v_desk record; v_member record; v_note uuid; v_rows int; v_out text := '';
begin
  select s.id, s.auth_user_id, s.org_id, s.branch_ids into v_desk from public.staff s
   where s.role = 'front_desk' and s.auth_user_id is not null limit 1;
  select m.id into v_member from public.members m
   where m.org_id = v_desk.org_id and m.home_branch_id = any (v_desk.branch_ids) limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', v_desk.auth_user_id,
    'role', 'authenticated', 'org_id', v_desk.org_id, 'staff_id', v_desk.id,
    'staff_role', 'front_desk', 'branch_ids', to_json(v_desk.branch_ids))::text, true);
  set local role authenticated;
  insert into public.member_notes (member_id, body) values (v_member.id, 'own branch')
  returning id into v_note;
  v_out := v_out || ' own_branch=allowed';

  perform set_config('request.jwt.claims', json_build_object('sub', v_desk.auth_user_id,
    'role', 'authenticated', 'org_id', v_desk.org_id, 'staff_id', v_desk.id,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(gen_random_uuid()))::text, true);
  begin
    insert into public.member_notes (member_id, body) values (v_member.id, 'other branch');
    v_out := v_out || ' other_branch_insert=ALLOWED';
  exception when insufficient_privilege then v_out := v_out || ' other_branch_insert=refused';
  end;
  update public.member_notes set done_at = now() where id = v_note;
  get diagnostics v_rows = row_count;
  v_out := v_out || ' other_branch_close_rows=' || v_rows;

  raise exception 'ROLLBACK%', v_out;
end $$;
