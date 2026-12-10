-- Writing a note needs the same branch access as editing the member. Reading
-- stays org-wide, as the member record itself does.
drop policy "staff who edit members add notes" on public.member_notes;
create policy "staff who edit members add notes" on public.member_notes
  for insert to authenticated
  with check (
    public.is_org_member(org_id) and public.jwt_is_staff()
    and public.has_permission('members.edit')
    and exists (
      select 1 from public.members m
       where m.id = member_notes.member_id and m.org_id = member_notes.org_id
         and public.has_branch_access(m.home_branch_id)
    )
  );

drop policy "staff who edit members close follow-ups" on public.member_notes;
create policy "staff who edit members close follow-ups" on public.member_notes
  for update to authenticated
  using (
    public.is_org_member(org_id) and public.jwt_is_staff()
    and public.has_permission('members.edit')
    and exists (
      select 1 from public.members m
       where m.id = member_notes.member_id and m.org_id = member_notes.org_id
         and public.has_branch_access(m.home_branch_id)
    )
  )
  with check (public.is_org_member(org_id));
