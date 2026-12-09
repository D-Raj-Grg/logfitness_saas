-- Forgot PIN hardening (security review, 2026-12-09): a texted PIN clears the
-- current lockout (so the member can sign in with it) but keeps lock_level, so
-- a stranger asking for resets cannot wipe the escalating lockout history.
do $$
declare
  v_def text := pg_get_functiondef('public.pin_reset_issue_sms(uuid,uuid)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def,
    'set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null, lock_level = 0,',
    'set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null,');
  if v_new = v_def then
    raise exception 'pin_reset_issue_sms: on conflict clause not found';
  end if;
  execute v_new;
end;
$$;
