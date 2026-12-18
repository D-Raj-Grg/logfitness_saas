-- Two visitor-vs-member fixes (2026-12-18).
--
-- 1. A number that already belongs to a member is not a visitor. When staff
--    log a visitor at the desk -- the console, or the Flutter staff app writing
--    straight to the table -- and the number normalises (normalise_msisdn) to
--    a current member's of the same org, the insert is refused:
--
--      errcode 23505, message 'Already a member: <name> (<code>)',
--      detail = the member's id, hint = 'visitor_is_member'
--
--    The hint is the stable key; the console turns it into a toast with a
--    link to /members/<detail>. Changing an open visitor's number to a
--    member's is refused the same way.
--
--    Who counts as a member: not archived and not left (left_on is null).
--    A former member can be logged as a visitor again -- coming back is a
--    lead. A family that shares one number is still refused: the number is
--    the member's, and the owner asked for that.
--
--    Not checked:
--      * app bookings (source = 'app'): public_visit_request answers a member
--        and a stranger identically by design, so it must not refuse here; the
--        desk sees the "Member" hint on the booking instead.
--      * callers that are not staff of the row's org (the owning role, seeds,
--        another tenant, a member's token). A BEFORE trigger runs ahead of the
--        RLS check, so answering them would tell a stranger whose number it
--        is; RLS refuses their insert anyway.
--
-- 2. visitor_member_matches takes p_joined_since. The "Already members" tab
--    keeps matches whose member joined in the last 14 days; that window was
--    applied in JS after DISTINCT ON had already picked one member per visitor
--    (exact name first), so an older same-name member on a shared number hid
--    a new joiner. The window now applies before the pick. Without the
--    parameter it behaves as before (the list badge, linkVisitorMembers).

create or replace function public.refuse_visitor_member_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_member record;
begin
  if new.source = 'app' then
    return new;
  end if;

  if not (public.jwt_is_staff() and public.is_org_member(new.org_id)) then
    return new;
  end if;

  v_phone := public.normalise_msisdn(new.phone);
  if v_phone is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and v_phone is not distinct from public.normalise_msisdn(old.phone) then
    return new;
  end if;

  select m.id, m.full_name, m.member_code
    into v_member
    from public.members m
   where m.org_id = new.org_id
     and public.normalise_msisdn(m.phone) = v_phone
     and m.archived_at is null
     and m.left_on is null
   order by (lower(m.full_name) = lower(new.full_name)) desc, m.joined_on desc, m.id
   limit 1;

  if found then
    raise exception 'Already a member: % (%)', v_member.full_name, v_member.member_code
      using errcode = 'unique_violation',
            detail = v_member.id::text,
            hint = 'visitor_is_member';
  end if;

  return new;
end;
$$;

comment on function public.refuse_visitor_member_phone() is
  'BEFORE INSERT/UPDATE OF phone on visitors: refuses a desk visitor whose number is a current member''s (hint visitor_is_member, detail = member id).';

revoke execute on function public.refuse_visitor_member_phone() from public, anon, authenticated;

drop trigger if exists visitors_refuse_member_phone on public.visitors;
create trigger visitors_refuse_member_phone
  before insert or update of phone on public.visitors
  for each row execute function public.refuse_visitor_member_phone();

-- New optional parameter: a new signature, so the old one goes first (two
-- overloads would make a call with only p_branch_ids ambiguous).
drop function if exists public.visitor_member_matches(uuid[]);

create function public.visitor_member_matches(
  p_branch_ids uuid[] default null,
  p_joined_since date default null
)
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
     and (p_joined_since is null or m.joined_on >= p_joined_since)
     and not exists (
       select 1
         from public.visitor_member_dismissals d
        where d.visitor_id = v.id
          and d.member_id = m.id
     )
   order by v.id, (lower(m.full_name) = lower(v.full_name)) desc, m.joined_on desc;
$$;

revoke execute on function public.visitor_member_matches(uuid[], date) from public, anon;
grant execute on function public.visitor_member_matches(uuid[], date) to authenticated;
