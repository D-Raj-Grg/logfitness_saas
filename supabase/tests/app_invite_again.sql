-- Bulk invite again: gap and batch are honoured, a reminder keeps the PIN, and
-- another gym gets nothing. Run as one statement; it always raises, so nothing
-- is kept (queued messages included).
do $$
declare
  v_s record; v_pins text; v_after text; v_out text := ''; v jsonb; v_msgs int; v_claims text;
begin
  select s.id, s.auth_user_id, s.org_id into v_s from public.staff s
   where s.role = 'owner' and s.auth_user_id is not null limit 1;
  select md5(string_agg(pin_hash, ',' order by member_id)) into v_pins
    from public.member_pins where org_id = v_s.org_id;
  v_claims := json_build_object('sub', v_s.auth_user_id, 'role', 'authenticated',
    'org_id', v_s.org_id, 'staff_id', v_s.id, 'staff_role', 'owner')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;

  v := public.app_invite_bulk_count('not_on_app', 'sms', 7, false);
  v_out := v_out || ' gap7=' || (v->>'eligible') || '/recent=' || (v->>'recently_invited');
  v := public.app_invite_bulk_count('not_on_app', 'sms', 0, false);
  v_out := v_out || ' anytime=' || (v->>'eligible');

  v := public.invite_members_to_app_bulk('not_on_app', 'sms', 'reminder', null, 0, 2);
  v_out := v_out || ' reminder_sent=' || (v->>'sent');
  v := public.invite_members_to_app_bulk('not_on_app', 'sms', 'reminder', null, 1, 1000);
  reset role;
  select count(*) into v_msgs from public.notification_messages n
   where n.org_id = v_s.org_id and n.dedupe_key like 'app\_reminder:%';
  select md5(string_agg(pin_hash, ',' order by member_id)) into v_after
    from public.member_pins where org_id = v_s.org_id;
  v_out := v_out || ' reminder_rows=' || v_msgs || ' pins_unchanged=' || (v_pins = v_after);
  set local role authenticated;

  begin
    perform public.invite_members_to_app_bulk('all_active', 'sms', 'reminder', 'PIN {{pin}}', 0, 1);
    v_out := v_out || ' pin_in_reminder=ALLOWED';
  exception when others then v_out := v_out || ' pin_in_reminder=refused';
  end;

  begin
    perform public.invite_members_to_app_bulk('all_active', 'sms', 'reminder', '{{http://example.com}}', 0, 1);
    v_out := v_out || ' braced_link=ALLOWED';
  exception when others then v_out := v_out || ' braced_link=refused';
  end;

  begin
    perform public.invite_members_to_app_bulk('all_active', 'sms', 'reminder', 'www{{x}}.example.com', 0, 1);
    v_out := v_out || ' hidden_link=ALLOWED';
  exception when others then v_out := v_out || ' hidden_link=refused';
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', v_s.auth_user_id,
    'role', 'authenticated', 'org_id', gen_random_uuid(), 'staff_id', v_s.id,
    'staff_role', 'owner')::text, true);
  begin
    v := public.app_invite_bulk_count('all_active', 'sms', 0, false);
    v_out := v_out || ' other_org=' || (v->>'eligible');
  exception when others then v_out := v_out || ' other_org=refused';
  end;

  raise exception 'ROLLBACK%', v_out;
end $$;
