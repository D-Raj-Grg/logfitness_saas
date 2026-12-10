-- member_notes: another gym sees and writes nothing; author and text are fixed.
-- Run as one statement; it always raises, so nothing is kept.
do $$
declare
  v_member record; v_staff record; v_note uuid; v_seen int; v_results text := '';
begin
  select s.id, s.auth_user_id, s.org_id into v_staff from public.staff s
   where s.role = 'owner' and s.auth_user_id is not null limit 1;
  select m.id into v_member from public.members m where m.org_id = v_staff.org_id limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', v_staff.auth_user_id,
    'role', 'authenticated', 'org_id', v_staff.org_id, 'staff_id', v_staff.id,
    'staff_role', 'owner')::text, true);
  set local role authenticated;

  insert into public.member_notes (member_id, body, follow_up_on)
  values (v_member.id, 'test', current_date) returning id into v_note;
  update public.member_notes set done_at = now() where id = v_note;
  select count(*) into v_seen from public.member_notes where id = v_note and done_by = v_staff.id;
  v_results := v_results || ' own_write_and_done_by=' || v_seen;

  begin
    update public.member_notes set body = 'changed' where id = v_note;
    v_results := v_results || ' rewrite=ALLOWED';
  exception when insufficient_privilege then v_results := v_results || ' rewrite=refused';
  end;

  -- Same person's token pointed at another gym.
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff.auth_user_id,
    'role', 'authenticated', 'org_id', gen_random_uuid(), 'staff_id', v_staff.id,
    'staff_role', 'owner')::text, true);
  select count(*) into v_seen from public.member_notes;
  v_results := v_results || ' other_org_reads=' || v_seen;
  begin
    insert into public.member_notes (member_id, body) values (v_member.id, 'cross');
    v_results := v_results || ' other_org_insert=ALLOWED';
  exception when others then v_results := v_results || ' other_org_insert=refused';
  end;

  raise exception 'ROLLBACK%', v_results;
end $$;
