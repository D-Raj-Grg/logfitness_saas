-- Cards in use, printed or not.
--
-- The Cards screen counts printed stock (card_stock). Most members still hold
-- an older, unnumbered chip that was linked straight to them (member_cards)
-- before printed cards existed, so "Assigned 1" read as if almost nobody had a
-- card. This view answers the desk's real question: who holds a card, is it a
-- printed one or an old one, and which current members have none.
--
-- One row per member that either holds a live card or is current (active or
-- frozen). Archived members are left out. security_invoker keeps the members,
-- member_cards and card_stock RLS in force, so it is staff-only and per-org.

create or replace view public.member_card_holders
with (security_invoker = true)
as
select
  m.id as member_id,
  m.org_id,
  m.home_branch_id,
  m.full_name,
  m.member_code,
  m.phone,
  m.status as member_status,
  mc.card_uid,
  mc.assigned_at as card_since,
  s.card_no,
  case when s.card_no is null then null else public.format_card_no(s.card_no) end as card_no_text,
  case
    when mc.id is null then 'none'
    when s.id is not null then 'printed'
    else 'old'
  end as card_kind
from public.members m
left join public.member_cards mc
  on mc.member_id = m.id and mc.revoked_at is null
left join public.card_stock s
  on s.org_id = mc.org_id and s.card_uid = mc.card_uid
where m.archived_at is null
  and (mc.id is not null or m.status in ('active', 'frozen'));

revoke all on public.member_card_holders from public, anon, authenticated;
grant select on public.member_card_holders to authenticated;
