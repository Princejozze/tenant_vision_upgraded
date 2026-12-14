-- ===========================================================================
-- 0018_images_and_archive.sql
--
-- Three things a landlord asked for, and one they did not but need:
--
--   1. a photograph of each property
--   2. a photograph of each tenant, for the tenant record and later the
--      tenancy contract
--   3. deleting a property WITHOUT losing what happened in it
--   4. (not asked for) somewhere to record that a tenancy's first rent was
--      collected at move-in, so a new tenant does not read as a debtor the
--      moment they are created
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Tenant photograph
--
-- houses.image_url already exists (0001) and was never wired to anything.
-- Tenants had no equivalent.
-- ---------------------------------------------------------------------------
alter table public.tenants
  add column if not exists photo_url text;

comment on column public.tenants.photo_url is
  'Storage path (not a public URL) of the tenant''s photograph in the '
  'tenant-photos bucket. Signed on demand — see the bucket policy below.';

comment on column public.houses.image_url is
  'Storage path (not a public URL) of the property photograph in the '
  'property-images bucket.';

-- ---------------------------------------------------------------------------
-- 2. Storage buckets
--
-- BOTH ARE PRIVATE, and that is deliberate.
--
-- The existing `avatars` bucket is public because a landlord's own avatar is
-- their own face, shown in their own chrome. These two are different:
--
--   * a tenant photograph is personal data about SOMEONE ELSE. The tenant did
--     not choose to use this app and cannot delete their picture from it. A
--     public bucket would mean anyone holding the URL — forwarded, logged,
--     scraped from a cached page — can see that person's face forever.
--
--   * property photographs show where people live. Publicly readable images
--     of a landlord's buildings, keyed by id, is a map of their portfolio.
--
-- Private means the app must mint a signed URL to display one, which is a
-- little more work in the client and the correct trade.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('property-images', 'property-images', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp']),
  ('tenant-photos',   'tenant-photos',   false, 3145728,
   array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Every object is filed under the owning landlord's uid as the first path
-- segment, so "is this mine?" is a string comparison rather than a join:
--   property-images/<landlord_uid>/<house_id>.jpg
--   tenant-photos/<landlord_uid>/<tenant_id>.jpg
do $$
declare
  b text;
begin
  foreach b in array array['property-images', 'tenant-photos'] loop
    execute format(
      'drop policy if exists %I on storage.objects', b || '_read_own');
    execute format($p$
      create policy %I on storage.objects for select to authenticated
        using (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)
    $p$, b || '_read_own', b);

    execute format(
      'drop policy if exists %I on storage.objects', b || '_write_own');
    execute format($p$
      create policy %I on storage.objects for insert to authenticated
        with check (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)
    $p$, b || '_write_own', b);

    execute format(
      'drop policy if exists %I on storage.objects', b || '_update_own');
    execute format($p$
      create policy %I on storage.objects for update to authenticated
        using (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)
    $p$, b || '_update_own', b);

    execute format(
      'drop policy if exists %I on storage.objects', b || '_delete_own');
    execute format($p$
      create policy %I on storage.objects for delete to authenticated
        using (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)
    $p$, b || '_delete_own', b);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Archiving a property instead of destroying it
--
-- deleteHouse() ran `delete from houses where id = ...`. A property is the
-- parent of its rooms, its tenancies and — through them — every payment and
-- receipt ever issued there. Deleting one either cascades that away or fails
-- on a foreign key, and both are bad answers: a receipt is a financial record
-- a landlord may need years later, and a tenant who lived somewhere did live
-- there whether or not the landlord still owns the building.
--
-- So "delete" becomes "archive": the row stays, stops appearing in the app,
-- and its history stays reachable.
-- ---------------------------------------------------------------------------
alter table public.houses
  add column if not exists archived_at timestamptz,
  add column if not exists archived_reason text;

create index if not exists houses_active_idx
  on public.houses (landlord_id)
  where archived_at is null;

comment on column public.houses.archived_at is
  'When the landlord removed this property from their active list. The row, '
  'its rooms, its tenancies and its receipts are all kept.';

-- Archiving refuses while anyone still lives there. A property with a sitting
-- tenant is not one you have finished with, and silently hiding it would hide
-- their rent along with it.
create or replace function public.archive_property(
  p_house_id uuid,
  p_reason   text default null
)
returns public.houses
language plpgsql
security definer
set search_path = public
as $$
declare
  v_house    public.houses;
  v_occupied integer;
begin
  select * into v_house
    from public.houses
   where id = p_house_id and landlord_id = auth.uid()
   for update;

  if not found then
    raise exception 'That property is not yours, or no longer exists.'
      using errcode = '42501';
  end if;

  if v_house.archived_at is not null then
    return v_house;              -- already archived; nothing to do
  end if;

  select count(*) into v_occupied
    from public.rooms
   where house_id = p_house_id and status = 'occupied';

  if v_occupied > 0 then
    raise exception
      'Move the % remaining tenant(s) out before archiving this property.',
      v_occupied
      using errcode = '23514';
  end if;

  update public.houses
     set archived_at     = now(),
         archived_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = p_house_id
   returning * into v_house;

  return v_house;
end $$;

revoke all on function public.archive_property(uuid, text) from public, anon;
grant execute on function public.archive_property(uuid, text) to authenticated;

create or replace function public.restore_property(p_house_id uuid)
returns public.houses
language plpgsql
security definer
set search_path = public
as $$
declare
  v_house public.houses;
begin
  update public.houses
     set archived_at = null, archived_reason = null
   where id = p_house_id and landlord_id = auth.uid()
   returning * into v_house;

  if not found then
    raise exception 'That property is not yours, or no longer exists.'
      using errcode = '42501';
  end if;
  return v_house;
end $$;

revoke all on function public.restore_property(uuid) from public, anon;
grant execute on function public.restore_property(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. A tenancy that was paid up at move-in
--
-- A tenant created today with a start date of the 1st is immediately "overdue"
-- — expected rent has accrued and nothing has been recorded against it. The
-- arithmetic is right and the conclusion is wrong: in practice the first
-- month is handed over at the door, in cash, before the app ever hears of it.
--
-- Recording that at assignment is the fix. This column lets the app ask
-- "was the first rent paid?" and, when the answer is yes, stop treating the
-- accrual before this date as a debt.
-- ---------------------------------------------------------------------------
alter table public.tenants
  add column if not exists rent_settled_through date;

comment on column public.tenants.rent_settled_through is
  'Rent is considered settled up to and including this date without a payment '
  'row — what the tenant handed over at move-in, before the app existed for '
  'them. Anything after it is owed in the ordinary way.';
