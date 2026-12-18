-- Gate for split payments (2026-12-18): one sale paid by two methods becomes
-- two payments rows against one invoice, sends one receipt, and refuses a
-- split that does not add up. Also covers the 'requested' discount reason and
-- the optional profession / blood group member details.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/split_payment.sql

do $$
declare
  org_a uuid := 'a5a5a5a5-1111-1111-1111-111111111111';
  br_a1 uuid := 'a5b10000-0000-0000-0000-000000000001';
  st_desk uuid := 'a5c00000-0000-0000-0000-0000000000cd';

  plan_month uuid;
  res jsonb;
  member_full uuid;
  member_part uuid;
  invoice_full uuid;
  n integer;
  total bigint;
  inv public.invoices;
  msg public.notification_messages;
  refused boolean;
  claims text;
begin
  insert into public.orgs (id, name, slug) values (org_a, 'Split Fitness', 'split-fitness-test');
  insert into public.branches (id, org_id, name) values (br_a1, org_a, 'Split One');
  insert into public.staff (id, org_id, full_name, email, role, branch_ids, status) values
    (st_desk, org_a, 'Split Desk', 'desk@split.test', 'front_desk', array[br_a1], 'active');

  insert into public.membership_plans
    (org_id, name, plan_type, duration_days, price_paisa, branch_ids)
  values (org_a, 'Monthly', 'time', 30, 250000, array[br_a1])
  returning id into plan_month;

  insert into public.notification_providers (org_id, channel, provider, sender_id)
  values (org_a, 'sms', 'log_only', 'Split');
  update public.notification_rules set enabled = true
   where org_id = org_a
     and event in ('payment_received'::public.notification_event,
                   'member_welcome'::public.notification_event,
                   'dues_cleared'::public.notification_event);
  insert into public.notification_templates (org_id, event, channel, locale, body)
  values (org_a, 'payment_received', 'sms', 'en',
          'Received {{amount}}, outstanding {{due_amount}}.');

  claims := json_build_object(
    'sub', gen_random_uuid()::text, 'role', 'authenticated',
    'org_id', org_a::text, 'staff_id', st_desk::text,
    'staff_role', 'front_desk', 'branch_ids', json_build_array(br_a1::text)
  )::text;
  perform set_config('request.jwt.claims', claims, true);
  execute 'set local role authenticated';

  -- paid in full, cash + FonePay ----------------------------------------------
  res := public.register_member(
    'Split Full', '9862000001', br_a1,
    p_plan_id => plan_month,
    p_payments => '[{"amount_paisa":150000,"method":"cash"},
                    {"amount_paisa":100000,"method":"fonepay","reference_no":"FP-1"}]'::jsonb
  );
  member_full := (res ->> 'member_id')::uuid;
  invoice_full := (res ->> 'invoice_id')::uuid;
  assert (res ->> 'due_paisa')::bigint = 0, format('full split left a due: %s', res);
  assert jsonb_array_length(res -> 'payment_ids') = 2, format('expected two payment ids: %s', res);
  assert res ->> 'payment_id' = res -> 'payment_ids' ->> 0, 'payment_id must stay the first row';

  execute 'reset role';

  select count(*), sum(amount_paisa) into n, total from public.payments where invoice_id = invoice_full;
  assert n = 2 and total = 250000, format('expected 2 rows totalling 250000, got %s / %s', n, total);
  assert exists (select 1 from public.payments where invoice_id = invoice_full
                 and method = 'cash' and amount_paisa = 150000 and reference_no is null),
    'the cash row is wrong';
  assert exists (select 1 from public.payments where invoice_id = invoice_full
                 and method = 'fonepay' and amount_paisa = 100000 and reference_no = 'FP-1'),
    'the FonePay row is wrong';
  select * into inv from public.invoices where id = invoice_full;
  assert inv.status = 'paid' and inv.paid_paisa = 250000, format('invoice is %s / %s', inv.status, inv.paid_paisa);

  select count(*) into n from public.audit_log
   where entity = 'payments'
     and entity_id in (select id::text from public.payments where invoice_id = invoice_full);
  assert n = 2, format('each payment row must be audited, found %s', n);

  -- one receipt, for the whole amount
  select count(*) into n from public.notification_messages
   where member_id = member_full and event = 'payment_received';
  assert n = 1, format('a split sale must send one receipt, queued %s', n);
  select * into msg from public.notification_messages
   where member_id = member_full and event = 'payment_received';
  assert msg.body like '%Rs 2,500%', format('the receipt must quote the total: %s', msg.body);
  assert msg.body like '%outstanding Rs 0%', format('the receipt must quote no balance: %s', msg.body);
  assert msg.dedupe_key = 'payment_received:' || (res -> 'payment_ids' ->> 1),
    'the receipt belongs to the last row';

  select count(*) into n from public.notification_messages
   where member_id = member_full and event = 'dues_cleared';
  assert n <= 1, 'dues cleared went out twice';

  -- the doors are closed again after the sale
  assert coalesce(current_setting('app.payment_receipt_hold', true), '') = '', 'hold left open';
  assert coalesce(current_setting('app.payment_receipt_amount', true), '') = '', 'amount left set';

  -- part paid, cash + eSewa ---------------------------------------------------
  perform set_config('request.jwt.claims', claims, true);
  execute 'set local role authenticated';
  res := public.register_member(
    'Split Part', '9862000002', br_a1,
    p_plan_id => plan_month,
    p_amount_paid_paisa => 100000,
    p_payments => '[{"amount_paisa":60000,"method":"cash"},
                    {"amount_paisa":40000,"method":"esewa","reference_no":"ES-9"}]'::jsonb
  );
  member_part := (res ->> 'member_id')::uuid;
  assert (res ->> 'due_paisa')::bigint = 150000, format('part split due wrong: %s', res);
  execute 'reset role';

  select * into inv from public.invoices where id = (res ->> 'invoice_id')::uuid;
  assert inv.status = 'partial' and inv.due_paisa = 150000, format('invoice is %s / %s', inv.status, inv.due_paisa);
  select * into msg from public.notification_messages
   where member_id = member_part and event = 'payment_received';
  assert msg.body like '%Rs 1,000%' and msg.body like '%outstanding Rs 1,500%',
    format('part receipt wrong: %s', msg.body);

  -- the old single-amount shape is untouched ---------------------------------
  perform set_config('request.jwt.claims', claims, true);
  execute 'set local role authenticated';
  res := public.register_member(
    'Single Old', '9862000003', br_a1,
    p_plan_id => plan_month, p_amount_paid_paisa => 250000,
    p_method => 'khalti', p_reference_no => 'KH-1'
  );
  assert jsonb_array_length(res -> 'payment_ids') = 1, format('old shape: %s', res);
  assert (res ->> 'due_paisa')::bigint = 0, 'old shape left a due';
  execute 'reset role';
  select * into msg from public.notification_messages
   where member_id = (res ->> 'member_id')::uuid and event = 'payment_received';
  assert msg.body like '%Rs 2,500%', format('single receipt wrong: %s', msg.body);

  -- a renewal split works too -------------------------------------------------
  perform set_config('request.jwt.claims', claims, true);
  execute 'set local role authenticated';
  res := public.renew_membership(
    member_full, plan_month, br_a1,
    p_payments => '[{"amount_paisa":200000,"method":"cash"},
                    {"amount_paisa":50000,"method":"bank","reference_no":"BK-7"}]'::jsonb
  );
  execute 'reset role';
  select count(*) into n from public.payments where invoice_id = (res ->> 'invoice_id')::uuid;
  assert n = 2, format('renewal split wrote %s rows', n);
  select count(*) into n from public.notification_messages
   where member_id = member_full and event = 'payment_received';
  assert n <= 2, format('renewal split sent %s receipts in all', n);

  -- refusals -------------------------------------------------------------------
  perform set_config('request.jwt.claims', claims, true);
  execute 'set local role authenticated';

  -- the same method twice
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":1000,"method":"cash"},{"amount_paisa":1000,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%different methods%';
  end;
  assert refused, 'the same method twice was accepted';

  -- three methods
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":1000,"method":"cash"},
                      {"amount_paisa":1000,"method":"card","reference_no":"C"},
                      {"amount_paisa":1000,"method":"bank","reference_no":"B"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%one or two%';
  end;
  assert refused, 'three methods were accepted';

  -- none at all
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1, p_payments => '[]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'an empty split was accepted';

  -- zero, negative and fractional amounts
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":0,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'a zero amount was accepted';

  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":-500,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'a negative amount was accepted';

  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":100.5,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'a fractional paisa was accepted';

  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":"1000","method":"cash"}]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'an amount sent as text was accepted';

  -- an unknown method
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":1000,"method":"bitcoin"}]'::jsonb);
  exception when check_violation then refused := true;
  end;
  assert refused, 'an unknown method was accepted';

  -- a digital method with no reference
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":1000,"method":"cash"},{"amount_paisa":1000,"method":"esewa"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%reference%esewa%';
  end;
  assert refused, 'a digital payment without a reference was accepted';

  -- more than the total
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_payments => '[{"amount_paisa":200000,"method":"cash"},
                      {"amount_paisa":60000,"method":"card","reference_no":"C"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%exceed%';
  end;
  assert refused, 'a split over the total was accepted';

  -- a p_amount_paid_paisa that disagrees with the split
  refused := false;
  begin
    perform public.renew_membership(member_part, plan_month, br_a1,
      p_amount_paid_paisa => 5000,
      p_payments => '[{"amount_paisa":1000,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%add up%';
  end;
  assert refused, 'a mismatched amount paid was accepted';

  -- a split with no plan
  refused := false;
  begin
    perform public.register_member('No Plan', '9862000009', br_a1,
      p_payments => '[{"amount_paisa":1000,"method":"cash"}]'::jsonb);
  exception when check_violation then refused := sqlerrm like '%Pick a plan%';
  end;
  assert refused, 'a split with no plan was accepted';

  -- profession and blood group (2026-12-18) ----------------------------------
  res := public.register_member('Details Member', '9862000010', br_a1,
    p_profession => '  Teacher  ', p_blood_group => 'o+');
  assert (select profession from public.members where id = (res ->> 'member_id')::uuid) = 'Teacher',
    'profession was not trimmed and stored';
  assert (select blood_group from public.members where id = (res ->> 'member_id')::uuid) = 'O+',
    'blood group was not normalised and stored';

  res := public.register_member('No Details', '9862000011', br_a1);
  assert (select profession is null and blood_group is null from public.members
          where id = (res ->> 'member_id')::uuid), 'the details must default to null';

  refused := false;
  begin
    perform public.register_member('Bad Blood', '9862000012', br_a1, p_blood_group => 'Z+');
  exception when check_violation then refused := sqlerrm like '%blood group%';
  end;
  assert refused, 'an unknown blood group was accepted by register_member';

  refused := false;
  begin
    update public.members set blood_group = 'AB' where id = member_part;
  exception when check_violation then refused := true;
  end;
  assert refused, 'an unknown blood group was accepted by a direct update';

  refused := false;
  begin
    update public.members set profession = repeat('x', 81) where id = member_part;
  exception when check_violation then refused := true;
  end;
  assert refused, 'an 81-character profession was accepted';

  update public.members set profession = 'Driver', blood_group = 'B-' where id = member_part;
  assert (select blood_group from public.members where id = member_part) = 'B-',
    'the edit path could not set a blood group';

  -- 'requested' needs no note ----------------------------------------------
  res := public.renew_membership(member_part, plan_month, br_a1,
    p_discount_paisa => 25000, p_discount_reason => 'requested');
  execute 'reset role';
  assert (select discount_reason from public.invoices where id = (res ->> 'invoice_id')::uuid)
         = 'requested', 'the requested reason was not stored';
  assert (select discount_note from public.invoices where id = (res ->> 'invoice_id')::uuid)
         is null, 'requested must not carry a note';

  raise notice 'split_payment: all assertions passed';
end;
$$;
