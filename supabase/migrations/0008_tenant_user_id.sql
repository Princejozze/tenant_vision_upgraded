-- ===========================================================================
-- 0008_tenant_user_id.sql
--
-- `tenants.user_id` has existed since the first schema but was never written by
-- any code, in either client. It is meant to link a tenant record to a login,
-- so a tenant could eventually sign in and see their own statement.
--
-- Rather than ask both clients to remember to set it, assign_tenant now stamps
-- it with whoever created the record, and a default covers direct inserts. That
-- makes the column meaningful today (it records who onboarded the tenant) and
-- leaves the door open for tenant logins later without another migration.
-- ===========================================================================

alter table public.tenants
  alter column user_id set default auth.uid();

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'tenants_user_id_fkey' and table_name = 'tenants'
  ) then
    alter table public.tenants
      add constraint tenants_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete set null;
  end if;
end $$;

-- Backfill: every existing tenant belongs to the landlord who owns its house.
update public.tenants t
set user_id = h.landlord_id
from public.houses h
where t.house_id = h.id
  and t.user_id is null;

-- Rebuild assign_tenant so new tenants get it too.
create or replace function public.assign_tenant(
  p_house_id          uuid,
  p_room_id           uuid,
  p_first_name        text,
  p_last_name         text,
  p_monthly_rent      numeric,
  p_start_date        date,
  p_rent_due_day      integer default 1,
  p_email             text default null,
  p_phone             text default null,
  p_national_id       text default null,
  p_emergency_contact text default null,
  p_lease_end_date    date default null
)
returns public.tenants
language plpgsql
security invoker
set search_path = public
as $$
declare
  created public.tenants;
  room_status text;
begin
  select status into room_status
  from public.rooms
  where id = p_room_id and house_id = p_house_id
  for update;

  if not found then
    raise exception 'That room does not exist in this property.'
      using errcode = 'no_data_found';
  end if;

  if room_status = 'occupied' then
    raise exception 'That room already has a tenant. Vacate it first.'
      using errcode = 'unique_violation';
  end if;

  insert into public.tenants (
    user_id, house_id, room_id, first_name, last_name, email, phone,
    national_id, emergency_contact, monthly_rent, rent_due_day,
    start_date, lease_end_date, status
  )
  values (
    auth.uid(), p_house_id, p_room_id, p_first_name, p_last_name, p_email, p_phone,
    p_national_id, p_emergency_contact, p_monthly_rent,
    coalesce(p_rent_due_day, 1), p_start_date, p_lease_end_date, 'active'
  )
  returning * into created;

  update public.rooms
  set status = 'occupied',
      rent_amount = p_monthly_rent
  where id = p_room_id;

  return created;
end;
$$;

revoke all on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, integer, text, text, text, text, date
) from public, anon;
grant execute on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, integer, text, text, text, text, date
) to authenticated;
