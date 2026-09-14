-- ===========================================================================
-- 0003_support_tables.sql
--
-- Tables backing the features ported over from the legacy Firebase app:
--   * utility_types / utility_bills  <- lib/src/models/utility.dart
--   * expenses                       <- lib/src/models/expense.dart
--   * reminders                      <- sms_service.dart + reminders_screen.dart
--
-- The live project has an orphaned `utilities` table with no model and no code
-- touching it. It is left alone (dropping a table is not reversible); the real
-- utilities feature uses the two properly-shaped tables below.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- utility_types — per-house definitions (Water, Electricity, Trash, ...)
-- ---------------------------------------------------------------------------
create table if not exists public.utility_types (
  id             uuid primary key default gen_random_uuid(),
  house_id       uuid not null references public.houses(id) on delete cascade,
  name           text not null,
  icon           text,
  -- enum UtilityBillingType: equalSplit | fixedPerTenant | customPerTenant | optInOnly
  billing_type   text not null default 'equalSplit',
  default_amount numeric(14,2),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.utility_types drop constraint if exists utility_types_billing_type_check;
alter table public.utility_types add constraint utility_types_billing_type_check
  check (billing_type in ('equalSplit', 'fixedPerTenant', 'customPerTenant', 'optInOnly'));

create index if not exists utility_types_house_id_idx on public.utility_types (house_id);

drop trigger if exists utility_types_set_updated_at on public.utility_types;
create trigger utility_types_set_updated_at
  before update on public.utility_types
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- utility_bills — one bill for one utility type for one month, split across
-- the tenants in the house. The per-tenant split and paid flags are jsonb maps
-- keyed by tenant id, exactly as UtilityBill modelled them in Firestore.
-- ---------------------------------------------------------------------------
create table if not exists public.utility_bills (
  id                 uuid primary key default gen_random_uuid(),
  house_id           uuid not null references public.houses(id) on delete cascade,
  utility_type_id    uuid references public.utility_types(id) on delete set null,
  utility_type_name  text not null,
  month              date not null,
  total_amount       numeric(14,2) not null default 0,
  tenant_amounts     jsonb not null default '{}'::jsonb,
  tenant_paid_status jsonb not null default '{}'::jsonb,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists utility_bills_house_id_idx on public.utility_bills (house_id);
create index if not exists utility_bills_month_idx    on public.utility_bills (month desc);

drop trigger if exists utility_bills_set_updated_at on public.utility_bills;
create trigger utility_bills_set_updated_at
  before update on public.utility_bills
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- expenses — powers the Reports page (income vs expenses vs net profit).
-- Previously SharedPreferences-only (expense_service.dart, key
-- 'expenses_data_v1'), so it never synced or survived a reinstall.
-- ---------------------------------------------------------------------------
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  landlord_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  house_id    uuid references public.houses(id) on delete set null,
  category    text not null default 'Other',
  amount      numeric(14,2) not null default 0,
  expense_date date not null default current_date,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses add constraint expenses_category_check
  check (category in ('Maintenance', 'Utilities', 'Taxes', 'Salaries', 'Other'));

create index if not exists expenses_landlord_id_idx on public.expenses (landlord_id);
create index if not exists expenses_date_idx        on public.expenses (expense_date desc);

drop trigger if exists expenses_set_updated_at on public.expenses;
create trigger expenses_set_updated_at
  before update on public.expenses
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- reminders — an audit trail for rent reminders. The legacy app fired SMS via
-- a `sms:` URL and kept no record, so "Last reminder" and "Reminders sent this
-- month" on the Overdue page had nothing real behind them.
-- ---------------------------------------------------------------------------
create table if not exists public.reminders (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  house_id    uuid references public.houses(id) on delete set null,
  channel     text not null default 'sms',
  message     text,
  amount_due  numeric(14,2),
  sent_at     timestamptz not null default now(),
  sent_by     uuid default auth.uid() references auth.users(id) on delete set null
);

alter table public.reminders drop constraint if exists reminders_channel_check;
alter table public.reminders add constraint reminders_channel_check
  check (channel in ('sms', 'whatsapp', 'email'));

create index if not exists reminders_tenant_id_idx on public.reminders (tenant_id);
create index if not exists reminders_sent_at_idx   on public.reminders (sent_at desc);

-- ---------------------------------------------------------------------------
-- support_inquiries — the Support page contact form. Previously this only
-- opened the user's mail client, so nothing was ever recorded.
-- ---------------------------------------------------------------------------
create table if not exists public.support_inquiries (
  id          uuid primary key default gen_random_uuid(),
  landlord_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject     text not null,
  description text not null,
  status      text not null default 'open',
  created_at  timestamptz not null default now()
);

alter table public.support_inquiries drop constraint if exists support_inquiries_status_check;
alter table public.support_inquiries add constraint support_inquiries_status_check
  check (status in ('open', 'in_progress', 'closed'));

create index if not exists support_inquiries_landlord_id_idx
  on public.support_inquiries (landlord_id);
