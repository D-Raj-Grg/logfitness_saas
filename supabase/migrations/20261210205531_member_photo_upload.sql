-- Members can set their own profile photo from the member app.
--
-- Until now a member could only read it. Objects stay keyed
-- <org_id>/<member_id>/<file> in the private member-photos bucket, which already
-- limits size (5 MB) and type (jpeg, png, webp).

-- How many photo objects the calling member already has. Security definer so the
-- insert policy can count without recursing into storage.objects' own policies.
create or replace function public.my_photo_object_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from storage.objects
  where bucket_id = 'member-photos'
    and name like public.jwt_org_id()::text || '/' || public.jwt_member_id()::text || '/%';
$$;

revoke execute on function public.my_photo_object_count() from public, anon;
grant execute on function public.my_photo_object_count() to authenticated;

drop policy if exists "members upload their own photo" on storage.objects;
create policy "members upload their own photo"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'member-photos'
    and public.jwt_is_member()
    and public.is_org_member(public.storage_object_org(name))
    and public.storage_object_member(name) = public.jwt_member_id()
    and array_length(string_to_array(name, '/'), 1) = 3
    -- Old photos are removed after a change; this only stops a runaway client.
    and public.my_photo_object_count() < 10
  );

-- The calling member's current photo, so the delete policy can protect it.
create or replace function public.my_photo_path()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select photo_path
  from public.members
  where id = public.jwt_member_id() and org_id = public.jwt_org_id();
$$;

revoke execute on function public.my_photo_path() from public, anon;
grant execute on function public.my_photo_path() to authenticated;

drop policy if exists "members delete their own photo" on storage.objects;
create policy "members delete their own photo"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'member-photos'
    and public.jwt_is_member()
    and public.is_org_member(public.storage_object_org(name))
    and public.storage_object_member(name) = public.jwt_member_id()
    -- Replaced photos only: the desk must not lose the current one.
    and name is distinct from public.my_photo_path()
  );

-- Points the member's record at an object they just uploaded and returns the
-- previous path, so the app can delete it. Members have no update access to
-- public.members; this changes photo_path and nothing else.
create or replace function public.set_my_photo(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.jwt_member_id();
  v_org uuid := public.jwt_org_id();
  v_old text;
begin
  if not coalesce(public.jwt_is_member(), false) or v_member is null or v_org is null then
    raise exception 'Only a member can set their own photo.' using errcode = '42501';
  end if;

  if p_path is null
     or p_path !~ ('^' || v_org::text || '/' || v_member::text || '/[A-Za-z0-9_-]+\.(jpg|png|webp)$')
     or not exists (
       select 1 from storage.objects
       where bucket_id = 'member-photos' and name = p_path
     )
  then
    raise exception 'That photo was not uploaded.' using errcode = '22023';
  end if;

  select photo_path into v_old
  from public.members
  where id = v_member and org_id = v_org
  for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  update public.members set photo_path = p_path where id = v_member and org_id = v_org;
  return v_old;
end;
$$;

revoke execute on function public.set_my_photo(text) from public, anon;
grant execute on function public.set_my_photo(text) to authenticated;
