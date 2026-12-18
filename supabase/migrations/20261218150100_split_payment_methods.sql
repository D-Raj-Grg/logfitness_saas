-- One sale, two payment methods.
--
-- The owner: "sometimes the member pays cash and online both, but it is full
-- payment." Rs 6,000 handed over as Rs 4,000 in cash and Rs 2,000 by FonePay
-- had nowhere to go: the sale took one amount and one method, so the desk
-- either recorded it all as cash (and the drawer came up Rs 2,000 over) or
-- sold it part paid and keyed the rest as a second payment afterwards.
--
-- renew_membership and register_member take an optional p_payments: a JSON
-- array of one or two {amount_paisa, method, reference_no} objects. Each
-- becomes its own `payments` row in the same transaction -- append-only, its
-- own audit row, its own method in the daily collection -- against the one
-- invoice the sale raises.
--
-- Rules (the console checks them too, but this is where they bind):
--   * one or two entries; amount_paisa a positive whole number of paisa;
--   * method a payment_method, and two entries must use different methods;
--   * every digital method carries its reference_no (the table's own check,
--     restated so the refusal names the method);
--   * together they are more than nothing and no more than the invoice total
--     -- paid in full is "equal", part paid is "less";
--   * p_amount_paid_paisa is either left at 0 or equals the sum. p_method and
--     p_reference_no are ignored when p_payments is sent.
--
-- Leaving p_payments out (or null) is exactly the old behaviour, so the
-- Flutter staff app keeps working with the params it sends today.
--
-- One receipt, not two. The payment_received trigger queues a message per
-- payment row; two rows would send two texts, the first of them saying the
-- second half is still owing. The sale now holds the receipt for every row but
-- the last and tells the trigger to quote the total on that one, through two
-- transaction-local settings (`app.payment_receipt_hold`,
-- `app.payment_receipt_amount`) -- the house pattern for a door only an RPC can
-- open: PostgREST cannot call set_config. A renewal is unchanged: its receipt is
-- already folded into the membership_renewed message, which sums every payment
-- on the membership.
--
-- Changing a signature means the old one has to go: an overload beside it
-- would make every named-argument call ambiguous. The old signatures are
-- renamed out of the way (`*_pre_split_20261218`) with execute revoked from
-- every API role, because this was applied from a session that could not
-- confirm a destructive statement. They are dead code; removing them is a
-- one-line follow-up tracked in TASKS.md (Discovered).
--
-- Riding along (owner request, same day): two optional member details,
-- profession and blood group. Nullable, no backfill. Blood group is a short
-- text with a fixed list (a check constraint rather than an enum, so the
-- Flutter app reads and writes a plain string and a future value is one
-- constraint swap, not an ALTER TYPE). register_member takes both as optional
-- trailing params; the edit screens write the columns directly, as they do
-- for every other detail.

-- member details ------------------------------------------------------------

alter table public.members
  add column if not exists profession text
    constraint members_profession_shape
    check (profession is null or (length(profession) between 1 and 80 and profession = btrim(profession))),
  add column if not exists blood_group text
    constraint members_blood_group_known
    check (blood_group is null or blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'));

comment on column public.members.profession is
  'What the member does for a living. Optional, free text, at most 80 characters, trimmed.';
comment on column public.members.blood_group is
  'Optional. One of A+, A-, B+, B-, AB+, AB-, O+, O-.';

-- receipt trigger -----------------------------------------------------------

create or replace function public.enqueue_payment_received()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r record;
  tpl record;
  v_vars jsonb;
  v_address text;
  v_body text;
  v_amount bigint;
begin
  begin
    if new.kind <> 'payment'::public.payment_kind then
      return new;
    end if;

    -- A split sale: every row but the last is held, and the last one speaks
    -- for the whole amount. See renew_membership.
    if coalesce(current_setting('app.payment_receipt_hold', true), '') = 'on' then
      return new;
    end if;

    v_amount := coalesce(
      nullif(current_setting('app.payment_receipt_amount', true), '')::bigint,
      new.amount_paisa
    );

    if not public.member_is_contactable(new.member_id) then
      return new;
    end if;

    if new.membership_id is not null
       and exists (
         select 1 from public.memberships ms
         where ms.id = new.membership_id
           and ms.created_at = transaction_timestamp()
           and exists (
             select 1 from public.memberships ms2
             where ms2.member_id = ms.member_id
               and ms2.org_id = ms.org_id
               and ms2.id <> ms.id
           )
       )
       and exists (
         select 1 from public.notification_rules rr
         where rr.org_id = new.org_id
           and rr.event = 'membership_renewed'::public.notification_event
           and rr.enabled
       )
       and public.org_can_send(new.org_id, null) then
      return new;
    end if;

    select
      o.id as org_id, o.name as org_name, o.currency, o.timezone,
      b.name as branch_name,
      m.full_name, m.phone, m.email,
      i.invoice_no, i.due_paisa,
      rule.channel
      into r
      from public.notification_rules rule
      join public.orgs o on o.id = rule.org_id
      join public.members m on m.id = new.member_id and m.org_id = o.id
      left join public.branches b on b.id = new.branch_id and b.org_id = o.id
      left join public.invoices i on i.id = new.invoice_id and i.org_id = o.id
     where rule.org_id = new.org_id
       and rule.event = 'payment_received'::public.notification_event
       and rule.enabled
       and v_amount >= rule.min_amount_paisa
     limit 1;

    if not found then
      return new;
    end if;

    if not public.org_can_send(r.org_id, r.channel) then
      return new;
    end if;

    v_vars := jsonb_build_object(
      'member_name', r.full_name,
      'name',        r.full_name,
      'gym_name',    r.org_name,
      'branch_name', coalesce(r.branch_name, r.org_name),
      'amount',      public.format_paisa(v_amount, coalesce(r.currency, 'NPR')),
      'due_amount',  public.format_paisa(greatest(coalesce(r.due_paisa, 0), 0),
                                         coalesce(r.currency, 'NPR')),
      'invoice_no',  coalesce(r.invoice_no, ''),
      'paid_on',     to_char(new.paid_at at time zone coalesce(r.timezone, 'UTC'), 'DD Mon YYYY'),
      'email',       coalesce(r.email, '')
    );

    select * into tpl
      from public.resolve_notification_template(
        r.org_id, 'payment_received'::public.notification_event, r.channel,
        public.org_notification_locale(r.org_id));

    v_body := public.render_notification_template(tpl.body, v_vars);
    if v_body is null or length(btrim(v_body)) = 0 then
      return new;
    end if;

    v_address := case r.channel
                   when 'email' then lower(nullif(btrim(r.email), ''))
                   else public.normalise_msisdn(r.phone)
                 end;

    insert into public.notification_messages (
      org_id, branch_id, member_id, channel, event, to_address, subject, body,
      status, last_error, dedupe_key
    )
    values (
      r.org_id, new.branch_id, new.member_id, r.channel, 'payment_received',
      coalesce(v_address, btrim(coalesce(r.phone, 'unknown'))),
      public.render_notification_template(tpl.subject, v_vars),
      left(btrim(v_body), 1000),
      case when v_address is null then 'skipped'::public.notification_status
           else 'queued'::public.notification_status end,
      case when v_address is null
           then 'No usable ' || r.channel::text || ' address for this member' end,
      'payment_received:' || new.id::text
    )
    on conflict (org_id, dedupe_key) do nothing;
  exception
    when others then
      raise warning 'payment receipt not queued for %: %', new.id, sqlerrm;
  end;

  return new;
end;
$function$;

-- renew_membership ----------------------------------------------------------

alter function public.renew_membership(
  uuid, uuid, uuid, date, bigint, bigint, public.payment_method, text, text,
  public.discount_reason, text
) rename to renew_membership_pre_split_20261218;

revoke execute on function public.renew_membership_pre_split_20261218(
  uuid, uuid, uuid, date, bigint, bigint, public.payment_method, text, text,
  public.discount_reason, text
) from public, anon, authenticated;

create function public.renew_membership(
  p_member_id uuid,
  p_plan_id uuid,
  p_branch_id uuid,
  p_start_date date default null,
  p_discount_paisa bigint default 0,
  p_amount_paid_paisa bigint default 0,
  p_method public.payment_method default 'cash'::public.payment_method,
  p_reference_no text default null,
  p_notes text default null,
  p_discount_reason public.discount_reason default null,
  p_discount_note text default null,
  p_payments jsonb default null
)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  actor uuid := public.jwt_staff_id();
  member public.members%rowtype;
  plan public.membership_plans%rowtype;
  previous public.memberships%rowtype;
  today date;
  starts_on date;
  ends_on date;
  subtotal bigint;
  is_first boolean;
  use_catalogue boolean := false;
  fee_rows jsonb := '[]'::jsonb;
  fee_total bigint := 0;
  signup_fee bigint := 0;
  org_signup_fee bigint := 0;
  reference_fee bigint := 0;
  signup_fee_waived bigint := 0;
  discount_note text := nullif(btrim(coalesce(p_discount_note, '')), '');
  new_membership public.memberships%rowtype;
  new_invoice public.invoices%rowtype;
  new_payment_id uuid;
  first_payment_id uuid;
  payment_ids jsonb := '[]'::jsonb;
  -- What came in, normalised to [{amount_paisa, method, reference_no}].
  lines jsonb := '[]'::jsonb;
  line jsonb;
  line_count integer;
  line_no integer := 0;
  line_amount bigint;
  line_method public.payment_method;
  line_reference text;
  paid_total bigint := 0;
begin
  if public.jwt_staff_id() is not null and not public.has_permission('payments.collect') then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;

  if actor is null then
    raise exception 'Only signed-in staff can sell a membership'
      using errcode = 'insufficient_privilege';
  end if;

  if p_discount_paisa < 0 or p_amount_paid_paisa < 0 then
    raise exception 'Amounts cannot be negative' using errcode = 'check_violation';
  end if;

  -- The money that came in. Either one amount and one method (the old shape),
  -- or p_payments: one or two lines, each its own payments row.
  if p_payments is not null and jsonb_typeof(p_payments) <> 'null' then
    if jsonb_typeof(p_payments) <> 'array' then
      raise exception 'Split payment must be a list of payments'
        using errcode = 'check_violation';
    end if;

    line_count := jsonb_array_length(p_payments);
    if line_count < 1 or line_count > 2 then
      raise exception 'Split payment takes one or two payment methods'
        using errcode = 'check_violation';
    end if;

    for line in select value from jsonb_array_elements(p_payments)
    loop
      if jsonb_typeof(line) <> 'object'
         or jsonb_typeof(line -> 'amount_paisa') <> 'number'
         or jsonb_typeof(line -> 'method') <> 'string' then
        raise exception 'Each payment needs an amount and a method'
          using errcode = 'check_violation';
      end if;

      if (line ->> 'amount_paisa')::numeric <> trunc((line ->> 'amount_paisa')::numeric)
         or (line ->> 'amount_paisa')::numeric <= 0
         or (line ->> 'amount_paisa')::numeric > 9000000000000000 then
        raise exception 'Each payment amount must be more than zero'
          using errcode = 'check_violation';
      end if;
      line_amount := (line ->> 'amount_paisa')::bigint;

      begin
        line_method := (line ->> 'method')::public.payment_method;
      exception
        when invalid_text_representation then
          raise exception 'Unknown payment method %', line ->> 'method'
            using errcode = 'check_violation';
      end;

      if exists (
        select 1 from jsonb_array_elements(lines) l
        where l ->> 'method' = line_method::text
      ) then
        raise exception 'Split payment needs two different methods'
          using errcode = 'check_violation';
      end if;

      line_reference := nullif(btrim(coalesce(
        case when jsonb_typeof(line -> 'reference_no') = 'string'
             then line ->> 'reference_no' end, '')), '');

      if line_method <> 'cash' and line_reference is null then
        raise exception 'Enter the transaction reference for the % payment', line_method
          using errcode = 'check_violation';
      end if;

      if length(coalesce(line_reference, '')) > 120 then
        raise exception 'A payment reference is at most 120 characters'
          using errcode = 'check_violation';
      end if;

      lines := lines || jsonb_build_array(jsonb_build_object(
        'amount_paisa', line_amount,
        'method', line_method,
        'reference_no', line_reference
      ));
      paid_total := paid_total + line_amount;
    end loop;

    if p_amount_paid_paisa <> 0 and p_amount_paid_paisa <> paid_total then
      raise exception 'The split payment does not add up to the amount paid'
        using errcode = 'check_violation';
    end if;
  elsif p_amount_paid_paisa > 0 then
    paid_total := p_amount_paid_paisa;
    lines := jsonb_build_array(jsonb_build_object(
      'amount_paisa', p_amount_paid_paisa,
      'method', p_method,
      'reference_no', nullif(btrim(coalesce(p_reference_no, '')), '')
    ));
  end if;

  if p_discount_paisa > 0 and p_discount_reason is null then
    raise exception 'Choose a reason for the discount' using errcode = 'check_violation';
  end if;

  if p_discount_paisa = 0 and p_discount_reason is not null then
    raise exception 'There is no discount to give a reason for'
      using errcode = 'check_violation';
  end if;

  if p_discount_reason = 'other' and discount_note is null then
    raise exception 'Describe the discount reason' using errcode = 'check_violation';
  end if;

  if p_discount_reason is distinct from 'other' then
    discount_note := null;
  end if;

  select * into member from public.members where id = p_member_id;
  if not found then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;

  if member.status = 'left' then
    raise exception 'This member has left; reactivate them before selling a membership'
      using errcode = 'check_violation';
  end if;

  select * into plan from public.membership_plans where id = p_plan_id;
  if not found then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;

  if not plan.is_active then
    raise exception 'Plan % is no longer on sale', plan.name using errcode = 'check_violation';
  end if;

  if not public.plan_sold_at(plan.id, p_branch_id) then
    raise exception 'Plan % is not sold at this branch', plan.name
      using errcode = 'check_violation';
  end if;

  today := public.org_today(member.org_id);

  select * into previous
  from public.memberships ms
  where ms.member_id = member.id
    and ms.status in ('active', 'upcoming', 'frozen')
  order by coalesce(ms.end_date, date '9999-12-31') desc, ms.start_date desc
  limit 1;

  starts_on := coalesce(
    p_start_date,
    case
      when previous.id is not null and previous.end_date is not null and previous.end_date >= today
        then previous.end_date + 1
      else today
    end
  );

  if plan.duration_days is not null then
    ends_on := starts_on + (plan.duration_days - 1);
  else
    ends_on := null;
  end if;

  is_first := not exists (
    select 1 from public.memberships ms where ms.member_id = member.id
  );

  select o.fee_catalogue_enabled, o.standard_signup_fee_paisa
    into use_catalogue, org_signup_fee
  from public.orgs o
  where o.id = member.org_id;

  use_catalogue := coalesce(use_catalogue, false);

  if use_catalogue then
    select coalesce(jsonb_agg(to_jsonb(sf) order by sf.sort_order), '[]'::jsonb),
           coalesce(sum(sf.charged_paisa), 0)
      into fee_rows, fee_total
    from public.sale_fees(plan.id, is_first) sf;

    subtotal := plan.price_paisa + fee_total;
  else
    if is_first then
      signup_fee := plan.signup_fee_paisa;
    end if;

    reference_fee := case
      when plan.signup_fee_paisa > 0 then plan.signup_fee_paisa
      else coalesce(org_signup_fee, 0)
    end;

    signup_fee_waived := greatest(reference_fee - signup_fee, 0);

    subtotal := plan.price_paisa + signup_fee;
  end if;

  if p_discount_paisa > subtotal then
    raise exception 'Discount cannot exceed the price' using errcode = 'check_violation';
  end if;

  if paid_total > subtotal - p_discount_paisa then
    raise exception 'Payment cannot exceed the amount due' using errcode = 'check_violation';
  end if;

  insert into public.memberships (
    org_id, branch_id, member_id, plan_id, plan_name, plan_type,
    start_date, end_date, sessions_total, sessions_remaining,
    price_paisa, signup_fee_paisa, signup_fee_waived_paisa,
    discount_paisa, discount_reason, discount_note, status,
    previous_membership_id, sold_by, notes
  )
  values (
    member.org_id, p_branch_id, member.id, plan.id, plan.name, plan.plan_type,
    starts_on, ends_on,
    case when plan.plan_type = 'session_pack' then plan.session_count end,
    case when plan.plan_type = 'session_pack' then plan.session_count end,
    subtotal, signup_fee, signup_fee_waived,
    p_discount_paisa, p_discount_reason, discount_note,
    (case when starts_on > today then 'upcoming' else 'active' end)::public.membership_status,
    previous.id, actor, p_notes
  )
  returning * into new_membership;

  insert into public.invoices (
    org_id, branch_id, member_id, membership_id,
    subtotal_paisa, discount_paisa, discount_reason, discount_note,
    total_paisa, issued_on
  )
  values (
    member.org_id, p_branch_id, member.id, new_membership.id,
    subtotal, p_discount_paisa, p_discount_reason, discount_note,
    subtotal - p_discount_paisa, today
  )
  returning * into new_invoice;

  if use_catalogue then
    insert into public.membership_fees (
      org_id, membership_id, fee_id, name, charge_rule,
      charged_paisa, waived_paisa, sort_order
    )
    select
      member.org_id, new_membership.id, r.fee_id, r.name, r.charge_rule,
      r.charged_paisa, r.waived_paisa, r.sort_order
    from jsonb_to_recordset(fee_rows) as r(
      fee_id uuid, name text, charge_rule public.fee_charge_rule,
      charged_paisa bigint, waived_paisa bigint, sort_order integer
    )
    where r.charged_paisa > 0 or r.waived_paisa > 0;
  end if;

  -- One payments row per method. With two, the receipt is held on the first
  -- and the second quotes the whole amount: one text, not two.
  line_count := jsonb_array_length(lines);
  for line in select value from jsonb_array_elements(lines)
  loop
    line_no := line_no + 1;

    if line_count > 1 then
      perform set_config('app.payment_receipt_hold',
                         case when line_no < line_count then 'on' else '' end, true);
      perform set_config('app.payment_receipt_amount',
                         case when line_no = line_count then paid_total::text else '' end, true);
    end if;

    insert into public.payments (
      org_id, branch_id, member_id, membership_id, invoice_id,
      kind, amount_paisa, method, reference_no, collected_by
    )
    values (
      member.org_id, p_branch_id, member.id, new_membership.id, new_invoice.id,
      'payment', (line ->> 'amount_paisa')::bigint,
      (line ->> 'method')::public.payment_method, line ->> 'reference_no', actor
    )
    returning id into new_payment_id;

    first_payment_id := coalesce(first_payment_id, new_payment_id);
    payment_ids := payment_ids || to_jsonb(new_payment_id);
  end loop;

  if line_count > 1 then
    perform set_config('app.payment_receipt_hold', '', true);
    perform set_config('app.payment_receipt_amount', '', true);
  end if;

  return jsonb_build_object(
    'membership_id', new_membership.id,
    'invoice_id', new_invoice.id,
    'invoice_no', new_invoice.invoice_no,
    'payment_id', first_payment_id,
    'payment_ids', payment_ids,
    'start_date', new_membership.start_date,
    'end_date', new_membership.end_date,
    'total_paisa', new_invoice.total_paisa,
    'due_paisa', (subtotal - p_discount_paisa) - paid_total
  );
end;
$function$;

revoke execute on function public.renew_membership(
  uuid, uuid, uuid, date, bigint, bigint, public.payment_method, text, text,
  public.discount_reason, text, jsonb
) from public, anon;
grant execute on function public.renew_membership(
  uuid, uuid, uuid, date, bigint, bigint, public.payment_method, text, text,
  public.discount_reason, text, jsonb
) to authenticated, service_role;

-- register_member -----------------------------------------------------------

alter function public.register_member(
  text, text, uuid, text, date, public.member_gender, text, text, text, text,
  uuid, bigint, bigint, public.payment_method, text, date,
  public.discount_reason, text
) rename to register_member_pre_split_20261218;

revoke execute on function public.register_member_pre_split_20261218(
  text, text, uuid, text, date, public.member_gender, text, text, text, text,
  uuid, bigint, bigint, public.payment_method, text, date,
  public.discount_reason, text
) from public, anon, authenticated;

create function public.register_member(
  p_full_name text,
  p_phone text,
  p_home_branch_id uuid,
  p_email text default null,
  p_date_of_birth date default null,
  p_gender public.member_gender default null,
  p_address text default null,
  p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null,
  p_notes text default null,
  p_plan_id uuid default null,
  p_discount_paisa bigint default 0,
  p_amount_paid_paisa bigint default 0,
  p_method public.payment_method default 'cash'::public.payment_method,
  p_reference_no text default null,
  p_start_date date default null,
  p_discount_reason public.discount_reason default null,
  p_discount_note text default null,
  p_payments jsonb default null,
  p_profession text default null,
  p_blood_group text default null
)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  v_profession text := nullif(btrim(coalesce(p_profession, '')), '');
  v_blood_group text := nullif(upper(btrim(coalesce(p_blood_group, ''))), '');
  v_actor uuid := public.jwt_staff_id();
  v_org uuid := public.jwt_org_id();
  v_member public.members%rowtype;
  v_sale jsonb := null;
  v_message text;
  v_detail text;
  v_state text;
begin
  if v_actor is null or v_org is null then
    raise exception 'Only signed-in staff can register a member'
      using errcode = 'insufficient_privilege', hint = 'member';
  end if;

  if p_plan_id is null
     and (p_amount_paid_paisa <> 0
          or p_discount_paisa <> 0
          or (p_payments is not null and jsonb_typeof(p_payments) <> 'null')) then
    raise exception 'Pick a plan before taking payment'
      using errcode = 'check_violation', hint = 'sale';
  end if;

  if p_plan_id is null and p_start_date is not null then
    raise exception 'Pick a plan before choosing a start date'
      using errcode = 'check_violation', hint = 'sale';
  end if;

  if length(coalesce(v_profession, '')) > 80 then
    raise exception 'Keep the profession under 80 characters'
      using errcode = 'check_violation', hint = 'member';
  end if;

  if v_blood_group is not null
     and v_blood_group not in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-') then
    raise exception 'Unknown blood group %', v_blood_group
      using errcode = 'check_violation', hint = 'member';
  end if;

  begin
    insert into public.members (
      org_id, home_branch_id, full_name, phone, email, date_of_birth, gender,
      address, emergency_contact_name, emergency_contact_phone, notes, created_by,
      profession, blood_group
    )
    values (
      v_org, p_home_branch_id, p_full_name, p_phone,
      nullif(btrim(coalesce(p_email, '')), ''),
      p_date_of_birth, p_gender,
      nullif(btrim(coalesce(p_address, '')), ''),
      nullif(btrim(coalesce(p_emergency_contact_name, '')), ''),
      nullif(btrim(coalesce(p_emergency_contact_phone, '')), ''),
      nullif(btrim(coalesce(p_notes, '')), ''),
      v_actor,
      v_profession, v_blood_group
    )
    returning * into v_member;
  exception
    when unique_violation then
      raise exception 'A member with that phone number already exists'
        using errcode = 'unique_violation', hint = 'member';
    when insufficient_privilege then
      raise exception 'You can only register members at your own branch'
        using errcode = 'insufficient_privilege', hint = 'member';
  end;

  if p_plan_id is not null then
    begin
      v_sale := public.renew_membership(
        v_member.id,
        p_plan_id,
        p_home_branch_id,
        p_start_date,
        p_discount_paisa,
        p_amount_paid_paisa,
        p_method,
        p_reference_no,
        null,
        p_discount_reason,
        p_discount_note,
        p_payments
      );
    exception
      when others then
        get stacked diagnostics
          v_message = message_text,
          v_state = returned_sqlstate,
          v_detail = pg_exception_detail;
        raise exception '%', v_message
          using errcode = v_state,
                detail = coalesce(v_detail, ''),
                hint = 'sale';
    end;
  end if;

  return jsonb_build_object(
    'member_id', v_member.id,
    'member_code', v_member.member_code,
    'sold', v_sale is not null
  ) || coalesce(v_sale, '{}'::jsonb);
end;
$function$;

revoke execute on function public.register_member(
  text, text, uuid, text, date, public.member_gender, text, text, text, text,
  uuid, bigint, bigint, public.payment_method, text, date,
  public.discount_reason, text, jsonb, text, text
) from public, anon;
grant execute on function public.register_member(
  text, text, uuid, text, date, public.member_gender, text, text, text, text,
  uuid, bigint, bigint, public.payment_method, text, date,
  public.discount_reason, text, jsonb, text, text
) to authenticated, service_role;
