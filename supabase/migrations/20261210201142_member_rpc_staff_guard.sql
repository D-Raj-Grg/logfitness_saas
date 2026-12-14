-- Urgent fix (2026-12-11): staff checks that evaluate to NULL for non-staff.
--
-- Member tokens carry org_id and branch_ids = [home branch] but no staff_role,
-- so "if not (jwt_is_owner() or jwt_staff_role() = 'manager')" is NULL and never
-- raises. Tokens with no tenant claims (left members, disabled staff) get NULL
-- from is_org_member() too. jwt_is_staff() is never NULL.
--
-- Only function bodies change: no helper, policy, grant or table is touched.
-- Staff callers are unaffected. Callers without a staff_role claim (including
-- service_role and the SQL editor) are now refused; none exists in the repo.
--
-- Safe to run twice. Atomic: any missing anchor aborts the whole block.

do $patch$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      -- Members book themselves with p_member_id null: that path stays open.
      ('public.book_class_session(uuid,uuid)',
       'p_member_id is not null and not public.jwt_is_staff()'),
      ('public.book_pt_session(uuid,uuid,timestamptz,integer,text,uuid)', 'not public.jwt_is_staff()'),
      ('public.cancel_pt_session(uuid,text)', 'not public.jwt_is_staff()'),
      ('public.complete_pt_session(uuid)', 'not public.jwt_is_staff()'),
      ('public.reschedule_class_session(uuid,timestamptz,timestamptz)', 'not public.jwt_is_staff()'),
      ('public.generate_class_sessions(uuid)', 'not public.jwt_is_staff()'),
      ('public.mark_session_attendance(uuid,boolean)', 'not public.jwt_is_staff()'),
      ('public.link_card_stock_uid(integer,text)', 'not public.jwt_is_staff()'),
      ('public.set_card_stock_status(integer,public.card_stock_status,text)', 'not public.jwt_is_staff()'),
      ('public.clear_unassigned_card_scans(text)', 'not public.jwt_is_staff()')
    ) as g(fn, cond)
  loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    continue when position('/* gap-guard */' in v_def) > 0;

    if (select count(*) from regexp_matches(v_def, E'\nbegin\n', 'g')) <> 1 then
      raise exception '%: expected exactly one top-level begin', r.fn;
    end if;

    v_new := regexp_replace(
      v_def,
      E'\nbegin\n',
      E'\nbegin\n  /* gap-guard */\n  if ' || r.cond || E' then\n'
        || E'    raise exception ''Only staff can do this.'' using errcode = ''42501'';\n'
        || E'  end if;\n\n'
    );
    execute v_new;
  end loop;

  -- mint_qr_token: members minting their own token never reach this branch.
  v_def := pg_get_functiondef('public.mint_qr_token(uuid,integer)'::regprocedure);
  if position('coalesce(public.jwt_can_serve_members(), false)' in v_def) = 0 then
    v_new := replace(v_def, 'not public.jwt_can_serve_members()',
                     'not coalesce(public.jwt_can_serve_members(), false)');
    if v_new = v_def then
      raise exception 'mint_qr_token: anchor not found';
    end if;
    execute v_new;
  end if;
end
$patch$;
