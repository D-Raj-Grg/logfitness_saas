-- link_staff_account_by_email (recreated by 20261210083338) checks the base role
-- only. Linking a colleague's login is part of editing staff, so a custom role
-- without staff.edit must be refused here too, not just in the console.
-- Same in-place patch as 20261210100100_permission_rpc_guards.sql: one block
-- added as the first statement, everything else as live.
do $guard$
declare
  v_fn regprocedure := 'public.link_staff_account_by_email(uuid)'::regprocedure;
  v_def text := pg_get_functiondef(v_fn);
  v_hits integer;
begin
  if position('public.has_permission(' in v_def) > 0 then
    raise exception '% already checks a permission', v_fn;
  end if;

  select count(*) into v_hits from regexp_matches(v_def, E'\nbegin\n', 'g');
  if v_hits <> 1 then
    raise exception '% has % top-level begin lines; expected exactly 1', v_fn, v_hits;
  end if;

  execute regexp_replace(
    v_def,
    E'\nbegin\n',
    E'\nbegin\n'
      || E'  if public.jwt_staff_id() is not null and not public.has_permission(''staff.edit'') then\n'
      || E'    raise exception ''You do not have permission to do this.'' using errcode = ''42501'';\n'
      || E'  end if;\n\n'
  );
end
$guard$;
