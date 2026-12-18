-- "Not the same person": the desk says a visitor is not the member whose mobile
-- number they share (a family number, a recycled SIM), and that pair stops being
-- suggested -- on the "Already members" tab, and in the "Already a member" badge
-- on the visitor list, which both read visitor_member_matches. Per pair, not per
-- visitor: the same visitor can still match another member.
--
-- Written only through dismiss_visitor_member_match(), so the Flutter staff app
-- gets the same permission check and audit entry as the console. No undo yet.

create table public.visitor_member_dismissals (
  visitor_id uuid not null,
  member_id uuid not null,
  org_id uuid not null references public.orgs (id) on delete cascade,
  dismissed_by uuid references public.staff (id) on delete set null,
  dismissed_at timestamptz not null default now(),
  primary key (visitor_id, member_id),
  -- Composite keys keep both sides inside the row's org, and take the
  -- dismissal with them when either record is deleted.
  foreign key (visitor_id, org_id)
    references public.visitors (id, org_id) on delete cascade,
  foreign key (member_id, org_id)
    references public.members (id, org_id) on delete cascade
);

create index visitor_member_dismissals_member_idx
  on public.visitor_member_dismissals (member_id, org_id);
create index visitor_member_dismissals_org_idx
  on public.visitor_member_dismissals (org_id);
create index visitor_member_dismissals_dismissed_by_idx
  on public.visitor_member_dismissals (dismissed_by);

alter table public.visitor_member_dismissals enable row level security;

-- Read like the visitor log itself: any staff in the org. Members never.
create policy "staff read visitor match dismissals in their org"
  on public.visitor_member_dismissals
  for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff());

-- No write policies: rows arrive only through the RPC below.
revoke all on table public.visitor_member_dismissals from anon;
revoke insert, update, delete, truncate, references, trigger
  on table public.visitor_member_dismissals from authenticated;

-- The same gate as linking (linkVisitorMembers / requirePermission), checked in
-- the database. Idempotent: a second call (a double click) changes nothing and
-- writes no second audit entry.
create or replace function public.dismiss_visitor_member_match(
  p_visitor_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visitor public.visitors%rowtype;
  v_row public.visitor_member_dismissals%rowtype;
begin
  if not public.jwt_is_staff() then
    raise exception 'Only staff can review visitor matches.'
      using errcode = 'insufficient_privilege';
  end if;

  if not public.has_permission('visitors.manage') then
    raise exception 'You do not have permission to manage visitors.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_visitor
    from public.visitors
   where id = p_visitor_id
     and org_id = public.jwt_org_id();
  if not found then
    raise exception 'Visitor not found' using errcode = 'no_data_found';
  end if;

  perform 1
     from public.members
    where id = p_member_id
      and org_id = v_visitor.org_id;
  if not found then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;

  insert into public.visitor_member_dismissals (visitor_id, member_id, org_id, dismissed_by)
  values (p_visitor_id, p_member_id, v_visitor.org_id, public.jwt_staff_id())
  on conflict (visitor_id, member_id) do nothing
  returning * into v_row;

  if v_row.visitor_id is not null then
    insert into public.audit_log (
      org_id, branch_id, actor_staff_id, actor_auth_user_id,
      action, entity, entity_id, before, after
    )
    values (
      v_visitor.org_id, v_visitor.branch_id, public.jwt_staff_id(), auth.uid(),
      'INSERT', 'visitor_member_dismissals', p_visitor_id::text, null, to_jsonb(v_row)
    );
  end if;

  return jsonb_build_object(
    'visitor_id', p_visitor_id,
    'member_id', p_member_id,
    'dismissed', v_row.visitor_id is not null
  );
end;
$$;

revoke execute on function public.dismiss_visitor_member_match(uuid, uuid) from public, anon;
grant execute on function public.dismiss_visitor_member_match(uuid, uuid) to authenticated;

-- Same signature and grants; dismissed pairs drop out before the pick, so a
-- visitor who matches a second member still shows that one.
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
     and not exists (
       select 1
         from public.visitor_member_dismissals d
        where d.visitor_id = v.id
          and d.member_id = m.id
     )
   order by v.id, (lower(m.full_name) = lower(v.full_name)) desc, m.joined_on desc;
$$;

revoke execute on function public.visitor_member_matches(uuid[]) from public, anon;
grant execute on function public.visitor_member_matches(uuid[]) to authenticated;
