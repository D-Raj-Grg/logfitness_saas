-- Security review (2026-12-09): "evil.test/?p={{pin}}" slipped past the typed-
-- link check. {{pin}} must now be bounded on both sides: before it the start
-- of the text, a space, ':' or '('; after it the end, a space or one of
-- . , ! ; : )  -- so no URL character (/ ? = # & -) can touch the PIN.
create or replace function public.app_invite_pin_ok(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select position('{{pin}}' in coalesce(p_text, '')) > 0
     and p_text !~ '[^[:space:]:(]\{\{pin\}\}'
     and p_text !~ '\{\{pin\}\}[^[:space:].,!;:)]';
$$;
