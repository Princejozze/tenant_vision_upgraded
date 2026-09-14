-- ===========================================================================
-- 0007_tenancy_rpc.sql
--
-- Assigning and vacating a tenant each touch two tables. Done from a client
-- that is two round trips with no transaction around them, so a failure or a
-- dropped connection between them leaves the data inconsistent — a tenant
-- holding a room that still reads "vacant", which then shows up as available
-- and can be let twice.
--
-- These functions do each operation in one statement-atomic call. Both the web
-- app and the Flutter app call them instead of writing the two tables directly.
--
-- SECURITY INVOKER: they run as the caller, so the RLS policies from 0004 still
-- apply in full. They are convenience + atomicity, not a privilege escalation.
-- ===========================================================================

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
    house_id, room_id, first_name, last_name, email, phone,
    national_id, emergency_contact, monthly_rent, rent_due_day,
    start_date, lease_end_date, status
  )
  values (
    p_house_id, p_room_id, p_first_name, p_last_name, p_email, p_phone,
    p_national_id, p_emergency_contact, p_monthly_rent,
    coalesce(p_rent_due_day, 1), p_start_date, p_lease_end_date, 'active'
  )
  returning * into created;

  -- Keep the room's headline rent in step with what was actually agreed.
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

-- ---------------------------------------------------------------------------

create or replace function public.vacate_tenant(p_tenant_id uuid)
returns public.tenants
language plpgsql
security invoker
set search_path = public
as $$
declare
  updated public.tenants;
  freed   uuid;
begin
  select room_id into freed from public.tenants where id = p_tenant_id;

  if not found then
    raise exception 'That tenant no longer exists.' using errcode = 'no_data_found';
  end if;

  -- The tenant keeps their history and their house, but releases the room, so
  -- the partial index tenants_one_active_per_room lets the room be re-let.
  update public.tenants
  set status = 'vacated',
      room_id = null,
      lease_end_date = coalesce(lease_end_date, current_date)
  where id = p_tenant_id
  returning * into updated;

  if freed is not null then
    update public.rooms set status = 'vacant' where id = freed;
  end if;

  return updated;
end;
$$;

revoke all on function public.vacate_tenant(uuid) from public, anon;
grant execute on function public.vacate_tenant(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Receipt numbers must be unique (payments_receipt_number_uniq in 0001). Both
-- clients were generating REC-yyyyMMdd-#### with a client-side random suffix,
-- which collides roughly every ~100 receipts a day per the birthday bound.
-- Generate them server-side against what already exists instead.
-- ---------------------------------------------------------------------------
create or replace function public.next_receipt_number()
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  prefix text := 'REC-' || to_char(current_date, 'YYYYMMDD') || '-';
  seq    integer;
begin
  select coalesce(max(substring(receipt_number from '\d{4}$')::int), 0) + 1
    into seq
  from public.payments
  where receipt_number like prefix || '%';

  return prefix || lpad(greatest(seq, 1)::text, 4, '0');
end;
$$;

grant execute on function public.next_receipt_number() to authenticated;

-- ---------------------------------------------------------------------------
-- Record a payment and stamp it with a unique receipt number atomically.
-- ---------------------------------------------------------------------------
create or replace function public.record_payment(
  p_tenant_id      uuid,
  p_amount         numeric,
  p_payment_method text default 'cash',
  p_payment_type   text default 'rent',
  p_reference      text default null,
  p_notes          text default null,
  p_payment_date   timestamptz default now()
)
returns public.payments
language plpgsql
security invoker
set search_path = public
as $$
declare
  created public.payments;
  t       public.tenants;
begin
  select * into t from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'That tenant no longer exists.' using errcode = 'no_data_found';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount greater than zero.' using errcode = 'check_violation';
  end if;

  insert into public.payments (
    tenant_id, house_id, room_id, amount, currency,
    payment_type, payment_method, status,
    reference, notes, payment_date, receipt_number
  )
  values (
    p_tenant_id, t.house_id, t.room_id, p_amount, 'TZS',
    p_payment_type, p_payment_method, 'completed',
    p_reference, p_notes, coalesce(p_payment_date, now()),
    public.next_receipt_number()
  )
  returning * into created;

  return created;
end;
$$;

revoke all on function public.record_payment(uuid, numeric, text, text, text, text, timestamptz)
  from public, anon;
grant execute on function public.record_payment(uuid, numeric, text, text, text, text, timestamptz)
  to authenticated;
