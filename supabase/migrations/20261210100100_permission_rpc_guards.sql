-- Permission guards on the money, membership, messaging, PIN and card RPCs
-- (2026-12-10, follows 20261210100000_staff_permissions.sql).
--
-- Each function below keeps its live definition exactly -- signature, security
-- mode, search_path, grants -- with one block added as the first statement of
-- its body:
--
--   if public.jwt_staff_id() is not null and not public.has_permission('<key>') then
--     raise exception 'You do not have permission to do this.' using errcode = '42501';
--   end if;
--
-- The jwt_staff_id() test lets service-role, cron and Edge Function callers
-- (no staff claim) through unchanged; their existing checks still apply. The
-- base-role checks already inside the functions stay too: a permission only
-- narrows a role inside its base role, it never widens it.
--
-- The definitions are patched in place from pg_get_functiondef rather than
-- retyped, so the bodies cannot drift from what is live. The block refuses to
-- run if a body does not have exactly one top-level "begin" line, or already
-- calls has_permission.
--
--   record_payment              payments.collect
--   renew_membership            payments.collect   (register_member calls it too)
--   refund_payment              payments.refund
--   reverse_payment             payments.reverse
--   freeze_membership           memberships.freeze
--   unfreeze_membership         memberships.freeze
--   cancel_membership           memberships.cancel
--   adjust_membership_dates     memberships.adjust
--   adjust_membership_discount  memberships.adjust
--   send_member_notification    members.message
--   invite_members_to_app_bulk  members.app_invite_bulk
--   set_member_pin              members.pin
--   clear_member_pin            members.pin
--   send_member_pin_sms         members.pin
--   handle_pin_reset_request    members.pin
--   create_card_stock_range     cards.numbering

do $guards$
declare
  r record;
  v_def text;
  v_new text;
  v_hits integer;
begin
  for r in
    select * from (values
      ('public.record_payment(uuid,bigint,public.payment_method,text,text)', 'payments.collect'),
      ('public.renew_membership(uuid,uuid,uuid,date,bigint,bigint,public.payment_method,text,text,public.discount_reason,text)', 'payments.collect'),
      ('public.refund_payment(uuid,bigint,text,public.payment_method,text)', 'payments.refund'),
      ('public.reverse_payment(uuid,text,bigint)', 'payments.reverse'),
      ('public.freeze_membership(uuid,text,date)', 'memberships.freeze'),
      ('public.unfreeze_membership(uuid)', 'memberships.freeze'),
      ('public.cancel_membership(uuid,text)', 'memberships.cancel'),
      ('public.adjust_membership_dates(uuid,date,date,text)', 'memberships.adjust'),
      ('public.adjust_membership_discount(uuid,bigint,public.discount_reason,text,text)', 'memberships.adjust'),
      ('public.send_member_notification(uuid,public.notification_event,public.notification_channel,text,text)', 'members.message'),
      ('public.invite_members_to_app_bulk(text,public.notification_channel,text,text)', 'members.app_invite_bulk'),
      ('public.set_member_pin(uuid,text)', 'members.pin'),
      ('public.clear_member_pin(uuid)', 'members.pin'),
      ('public.send_member_pin_sms(uuid)', 'members.pin'),
      ('public.handle_pin_reset_request(uuid)', 'members.pin'),
      ('public.create_card_stock_range(integer,integer,uuid)', 'cards.numbering')
    ) as t(fn, key)
  loop
    if not exists (select 1 from public.permissions p where p.key = r.key) then
      raise exception 'Unknown permission key %', r.key;
    end if;

    v_def := pg_get_functiondef(r.fn::regprocedure);

    if position('public.has_permission(' in v_def) > 0 then
      raise exception '% already checks a permission', r.fn;
    end if;

    select count(*) into v_hits from regexp_matches(v_def, E'\nbegin\n', 'g');
    if v_hits <> 1 then
      raise exception '% has % top-level begin lines; expected exactly 1', r.fn, v_hits;
    end if;

    v_new := regexp_replace(
      v_def,
      E'\nbegin\n',
      E'\nbegin\n'
        || E'  if public.jwt_staff_id() is not null and not public.has_permission(''' || r.key || E''') then\n'
        || E'    raise exception ''You do not have permission to do this.'' using errcode = ''42501'';\n'
        || E'  end if;\n\n'
    );

    execute v_new;
  end loop;
end
$guards$;
