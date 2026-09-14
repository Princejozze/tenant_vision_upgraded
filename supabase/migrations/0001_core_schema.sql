-- ===========================================================================
-- 0001_core_schema.sql
--
-- Brings the live schema under version control and reconciles it with the Dart
-- models in lib/src/models/ (house.dart, room.dart, tenant.dart, payment.dart)
-- and the JS data layer in landing/assets/tv-data.js.
--
-- The tables already exist in the project (created ad-hoc by the migration
-- `create_tenant_management_tables`, which was never checked in). This file is
-- written to be IDEMPOTENT and re-runnable: create-if-not-exists for tables,
-- add-column-if-not-exists for every column, drop-then-add for constraints.
--
-- Safe to run repeatedly.
-- ===========================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Shared helper: keep updated_at honest
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- houses
-- ---------------------------------------------------------------------------
create table if not exists public.houses (
  id uuid primary key default gen_random_uuid()
);

alter table public.houses
  add column if not exists landlord_id    uuid,
  add column if not exists name           text,
  add column if not exists location       text,
  add column if not exists address        text,
  add column if not exists description    text,
  add column if not exists image_url      text,
  add column if not exists total_rooms    integer     not null default 0,
  add column if not exists occupied_rooms integer     not null default 0,
  add column if not exists has_utilities  boolean     not null default false,
  add column if not exists created_at     timestamptz not null default now(),
  add column if not exists updated_at     timestamptz not null default now();

-- Every house belongs to the landlord who created it. This column is the root
-- of the entire RLS model in 0003 — without it, per-landlord isolation is
-- impossible. Defaulting to auth.uid() means a client insert cannot forget it.
alter table public.houses
  alter column landlord_id set default auth.uid();

update public.houses set landlord_id = auth.uid() where landlord_id is null;

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'houses_landlord_id_fkey' and table_name = 'houses'
  ) then
    alter table public.houses
      add constraint houses_landlord_id_fkey
      foreign key (landlord_id) references auth.users(id) on delete cascade;
  end if;
end $$;

alter table public.houses alter column name set not null;

drop trigger if exists houses_set_updated_at on public.houses;
create trigger houses_set_updated_at
  before update on public.houses
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- rooms
-- ---------------------------------------------------------------------------
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid()
);

alter table public.rooms
  add column if not exists house_id       uuid,
  add column if not exists room_number    text,
  add column if not exists floor          text,
  add column if not exists rent_amount    numeric(14,2) not null default 0,
  add column if not exists deposit_amount numeric(14,2) not null default 0,
  add column if not exists status         text          not null default 'vacant',
  add column if not exists description    text,
  add column if not exists created_at     timestamptz   not null default now(),
  add column if not exists updated_at     timestamptz   not null default now();

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'rooms_house_id_fkey' and table_name = 'rooms'
  ) then
    alter table public.rooms
      add constraint rooms_house_id_fkey
      foreign key (house_id) references public.houses(id) on delete cascade;
  end if;
end $$;

-- Matches enum RoomStatus in lib/src/models/room.dart
alter table public.rooms drop constraint if exists rooms_status_check;
alter table public.rooms add constraint rooms_status_check
  check (status in ('vacant', 'occupied', 'maintenance', 'reserved'));

-- A room number is unique within its house.
create unique index if not exists rooms_house_number_uniq
  on public.rooms (house_id, lower(room_number));

create index if not exists rooms_house_id_idx on public.rooms (house_id);
create index if not exists rooms_status_idx   on public.rooms (status);

drop trigger if exists rooms_set_updated_at on public.rooms;
create trigger rooms_set_updated_at
  before update on public.rooms
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- tenants
-- ---------------------------------------------------------------------------
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid()
);

alter table public.tenants
  add column if not exists user_id           uuid,
  add column if not exists house_id          uuid,
  add column if not exists room_id           uuid,
  add column if not exists first_name        text,
  add column if not exists last_name         text,
  add column if not exists email             text,
  add column if not exists phone             text,
  add column if not exists national_id       text,
  add column if not exists emergency_contact text,
  add column if not exists monthly_rent      numeric(14,2) not null default 0,
  add column if not exists rent_due_day      integer       not null default 1,
  add column if not exists start_date        date          not null default current_date,
  add column if not exists lease_end_date    date,
  add column if not exists status            text          not null default 'active',
  add column if not exists created_at        timestamptz   not null default now(),
  add column if not exists updated_at        timestamptz   not null default now();

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'tenants_house_id_fkey' and table_name = 'tenants'
  ) then
    alter table public.tenants
      add constraint tenants_house_id_fkey
      foreign key (house_id) references public.houses(id) on delete cascade;
  end if;

  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'tenants_room_id_fkey' and table_name = 'tenants'
  ) then
    alter table public.tenants
      add constraint tenants_room_id_fkey
      foreign key (room_id) references public.rooms(id) on delete set null;
  end if;
end $$;

-- Matches enum TenantStatus in lib/src/models/tenant.dart. Note gracePeriod is
-- persisted as 'grace_period' (see Tenant.toSupabase).
alter table public.tenants drop constraint if exists tenants_status_check;
alter table public.tenants add constraint tenants_status_check
  check (status in ('active', 'overdue', 'grace_period', 'vacated', 'evicted'));

alter table public.tenants drop constraint if exists tenants_rent_due_day_check;
alter table public.tenants add constraint tenants_rent_due_day_check
  check (rent_due_day between 1 and 28);

create index if not exists tenants_house_id_idx on public.tenants (house_id);
create index if not exists tenants_room_id_idx  on public.tenants (room_id);
create index if not exists tenants_status_idx   on public.tenants (status);

-- Only one ACTIVE tenant per room. Vacated tenants keep their history but
-- release the room, which is what supabase_tenant_service.vacateTenant does.
create unique index if not exists tenants_one_active_per_room
  on public.tenants (room_id)
  where status = 'active' and room_id is not null;

drop trigger if exists tenants_set_updated_at on public.tenants;
create trigger tenants_set_updated_at
  before update on public.tenants
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- payments
-- ---------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid()
);

alter table public.payments
  add column if not exists tenant_id         uuid,
  add column if not exists house_id          uuid,
  add column if not exists room_id           uuid,
  add column if not exists amount            numeric(14,2) not null default 0,
  add column if not exists currency          text          not null default 'TZS',
  add column if not exists payment_type      text          not null default 'rent',
  add column if not exists payment_method    text          not null default 'cash',
  add column if not exists status            text          not null default 'completed',
  add column if not exists reference         text,
  add column if not exists order_tracking_id text,
  add column if not exists payment_date      timestamptz   not null default now(),
  add column if not exists receipt_number    text,
  add column if not exists receipt_url       text,
  add column if not exists notes             text,
  add column if not exists created_at        timestamptz   not null default now();

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'payments_tenant_id_fkey' and table_name = 'payments'
  ) then
    alter table public.payments
      add constraint payments_tenant_id_fkey
      foreign key (tenant_id) references public.tenants(id) on delete cascade;
  end if;

  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'payments_house_id_fkey' and table_name = 'payments'
  ) then
    alter table public.payments
      add constraint payments_house_id_fkey
      foreign key (house_id) references public.houses(id) on delete set null;
  end if;
end $$;

-- Matches the three enums in lib/src/models/payment.dart.
-- NOTE: bankTransfer serialises as 'bank_transfer' (Dart .name gives
-- 'bankTransfer', which is why payment.dart needed a fix alongside this).
alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check (payment_method in
    ('cash', 'mpesa', 'tigopesa', 'airtelmoney', 'bank_transfer', 'pesapal', 'stripe'));

alter table public.payments drop constraint if exists payments_type_check;
alter table public.payments add constraint payments_type_check
  check (payment_type in ('rent', 'deposit', 'utility', 'penalty', 'other'));

alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in ('initiated', 'pending', 'completed', 'failed', 'cancelled'));

alter table public.payments drop constraint if exists payments_amount_check;
alter table public.payments add constraint payments_amount_check
  check (amount >= 0);

create index if not exists payments_tenant_id_idx on public.payments (tenant_id);
create index if not exists payments_house_id_idx  on public.payments (house_id);
create index if not exists payments_date_idx      on public.payments (payment_date desc);
create unique index if not exists payments_receipt_number_uniq
  on public.payments (receipt_number) where receipt_number is not null;
