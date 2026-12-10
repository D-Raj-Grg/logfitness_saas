-- The call-back list: when someone was last called, when to try again, and
-- which open visitors are in fact members already.
alter table public.visitors
  add column if not exists last_contacted_at timestamptz,
  add column if not exists follow_up_on date;

create index if not exists visitors_follow_up_idx
  on public.visitors (org_id, follow_up_on)
  where follow_up_on is not null and status = 'contacted';

-- Matched by mobile number. Invoker rights: RLS bounds both tables. A shared
-- family number can mislead, so the desk confirms each name before linking.
create or replace function public.visitor_member_matches(p_branch_ids uuid[] default null)
returns table (
  visitor_id uuid,
  visitor_name text,
  phone text,
  member_id uuid,
  member_code text,
  member_name text,
  joined_on date
)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct on (v.id)
         v.id, v.full_name, v.phone, m.id, m.member_code, m.full_name, m.joined_on
    from public.visitors v
    join public.members m
      on m.org_id = v.org_id
     and public.normalise_msisdn(m.phone) = public.normalise_msisdn(v.phone)
   where v.status in ('new', 'contacted')
     and public.normalise_msisdn(v.phone) is not null
     and m.archived_at is null
     and (p_branch_ids is null or v.branch_id = any (p_branch_ids))
   order by v.id, (lower(m.full_name) = lower(v.full_name)) desc, m.joined_on desc;
$$;

revoke execute on function public.visitor_member_matches(uuid[]) from public, anon;
grant execute on function public.visitor_member_matches(uuid[]) to authenticated;
