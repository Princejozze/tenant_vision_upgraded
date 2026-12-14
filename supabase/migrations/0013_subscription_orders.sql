-- ===========================================================================
-- 0013_subscription_orders.sql
-- ===========================================================================

create table if not exists public.subscription_orders (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles(id) on delete cascade,
  plan_type             text not null check (plan_type in ('basic', 'pro', 'enterprise')),
  billing_period        text not null check (billing_period in ('monthly', 'yearly')),
  amount                numeric not null,
  pesapal_tracking_id   text unique,
  merchant_reference    text not null unique,
  status                text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'cancelled', 'invalid')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

alter table public.subscription_orders enable row level security;
alter table public.subscription_orders force row level security;

drop policy if exists subscription_orders_select_own on public.subscription_orders;
create policy subscription_orders_select_own on public.subscription_orders
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists subscription_orders_insert_own on public.subscription_orders;
create policy subscription_orders_insert_own on public.subscription_orders
  for insert to authenticated
  with check (user_id = auth.uid());

drop trigger if exists subscription_orders_set_updated_at on public.subscription_orders;
create trigger subscription_orders_set_updated_at
  before update on public.subscription_orders
  for each row execute function public.set_updated_at();

-- Revoke anon access
revoke all on public.subscription_orders from anon;
grant select, insert on public.subscription_orders to authenticated;
