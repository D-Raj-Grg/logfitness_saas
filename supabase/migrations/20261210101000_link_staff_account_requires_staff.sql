-- link_staff_account_by_email refused wrong staff roles with
-- `jwt_staff_role() not in (...)`, which is NULL -- not true -- for a token with
-- no staff role at all, e.g. a members'-app login. Such a caller got through and
-- could link a staff row to the account holding that row's email. Refuse a
-- missing role outright. Staff callers are unaffected.
do $fix$
declare
  v_def text := pg_get_functiondef('public.link_staff_account_by_email(uuid)'::regprocedure);
  v_old text := 'if public.jwt_staff_id() is not null and not public.has_permission(''staff.edit'') then';
  v_new text := E'if public.jwt_staff_role() is null\n'
             || E'     or (public.jwt_staff_id() is not null and not public.has_permission(''staff.edit'')) then';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'link_staff_account_by_email does not carry the expected guard';
  end if;
  execute replace(v_def, v_old, v_new);
end
$fix$;
