-- ===========================================================================
-- 0009_avatar_storage.sql
--
-- A Storage bucket for landlord profile photos. The legacy app uploaded these
-- to Firebase Storage via image_upload_service.dart; there was no equivalent in
-- the Supabase app, so Settings had no way to change the picture.
--
-- The bucket is PUBLIC for reads, because an avatar is shown in the topbar and
-- a signed URL would expire mid-session. Writes are not public: the policies
-- below only let a landlord touch files inside a folder named after their own
-- user id, so nobody can overwrite anyone else's photo.
-- ===========================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,  -- 2 MB is ample for an avatar and cheap to serve
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Anyone may read an avatar (it is shown in the app chrome).
drop policy if exists avatars_public_read on storage.objects;
create policy avatars_public_read on storage.objects
  for select
  using (bucket_id = 'avatars');

-- You may only write inside "<your uid>/...".
drop policy if exists avatars_owner_insert on storage.objects;
create policy avatars_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists avatars_owner_update on storage.objects;
create policy avatars_owner_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists avatars_owner_delete on storage.objects;
create policy avatars_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
