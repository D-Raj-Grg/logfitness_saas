-- Changing a door reader needs the settings.devices permission in the database
-- too, not only in the console: a manager-level role without it could call the
-- RPCs directly. Same guard as 20261210 permission_rpc_guards; it only narrows.
-- lock_device_for_key covers rotate, replace-now and cancel.
do $guards$
declare
  v_fn regprocedure;
  v_def text;
  v_new text;
begin
  foreach v_fn in array array[
    'public.lock_device_for_key(uuid)',
    'public.register_device(uuid, text)',
    'public.update_device(uuid, text, public.device_status)'
  ]::regprocedure[] loop
    v_def := pg_get_functiondef(v_fn);
    v_new := regexp_replace(v_def, E'\nbegin\n', E'\nbegin
  if public.jwt_staff_id() is not null and public.has_permission(''settings.devices'') is not true then
    raise exception ''You do not have permission to do this.'' using errcode = ''42501'';
  end if;

');
    if v_new = v_def then raise exception 'could not patch %', v_fn; end if;
    execute v_new;
  end loop;
end;
$guards$;
