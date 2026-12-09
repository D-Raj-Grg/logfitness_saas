-- Security review (2026-12-09), follow-up: "evil.test/p:{{pin}}" and
-- "{{pin}}.evil.test" still put the PIN inside an address. {{pin}} now needs
-- the start of the text or a space before it, and after it the end, a space,
-- or one of . , ! ; : ) that is itself followed by a space or the end.
create or replace function public.app_invite_pin_ok(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select position('{{pin}}' in coalesce(p_text, '')) > 0
     and p_text !~ '[^[:space:]]\{\{pin\}\}'
     and p_text !~ '\{\{pin\}\}([^[:space:].,!;:)]|[.,!;:)][^[:space:]])';
$$;
