-- Follow-up notes on a member: "called, will pay Friday". Append-only apart
-- from marking a follow-up done.
create table public.member_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.jwt_org_id(),
  member_id uuid not null,
  body text not null check (length(btrim(body)) between 1 and 500),
  follow_up_on date,
  done_at timestamptz,
  done_by uuid references public.staff (id) on delete set null,
  created_by uuid default public.jwt_staff_id() references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (member_id, org_id) references public.members (id, org_id) on delete cascade
);

create index member_notes_member_idx on public.member_notes (member_id, created_at desc);
create index member_notes_due_idx on public.member_notes (org_id, follow_up_on)
  where done_at is null and follow_up_on is not null;

alter table public.member_notes enable row level security;

create policy "staff with member access read notes" on public.member_notes
  for select to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff()
         and public.has_permission('members.view'));

create policy "staff who edit members add notes" on public.member_notes
  for insert to authenticated
  with check (public.is_org_member(org_id) and public.jwt_is_staff()
              and public.has_permission('members.edit'));

create policy "staff who edit members close follow-ups" on public.member_notes
  for update to authenticated
  using (public.is_org_member(org_id) and public.jwt_is_staff()
         and public.has_permission('members.edit'))
  with check (public.is_org_member(org_id));

-- Column grants: the author and time cannot be forged, the text cannot be
-- rewritten, and nothing is deleted from the client.
revoke all on public.member_notes from anon, authenticated;
grant select on public.member_notes to authenticated;
grant insert (member_id, body, follow_up_on) on public.member_notes to authenticated;
grant update (done_at) on public.member_notes to authenticated;
grant all on public.member_notes to service_role;

create function public.stamp_member_note_done() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.done_by := case when new.done_at is null then null else public.jwt_staff_id() end;
  return new;
end;
$$;
revoke execute on function public.stamp_member_note_done() from public, anon, authenticated;

create trigger member_notes_done before update of done_at on public.member_notes
  for each row execute function public.stamp_member_note_done();

create trigger member_notes_audit after insert or update or delete on public.member_notes
  for each row execute function public.audit_row();
