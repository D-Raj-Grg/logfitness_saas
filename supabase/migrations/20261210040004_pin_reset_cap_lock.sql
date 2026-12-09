-- Forgot PIN (security review, 2026-12-09): serialize the auto-send cap check
-- per gym, so concurrent asks cannot each see "under the cap" and overshoot it.
-- Patched from the live definition: the lock goes right before the check.
do $$
declare
  v_def text := pg_get_functiondef('public.public_pin_reset_request(text,text)'::regprocedure);
  v_new text;
begin
  if v_def like '%pg_advisory_xact_lock%' then
    return;
  end if;
  v_new := replace(v_def, '  v_may_text :=',
    E'  perform pg_advisory_xact_lock(hashtext(''pin_reset_cap:'' || v_org.id::text));\n\n  v_may_text :=');
  if v_new = v_def then
    raise exception 'public_pin_reset_request: cap check not found';
  end if;
  execute v_new;
end;
$$;
