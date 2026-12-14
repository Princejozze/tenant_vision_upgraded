-- ===========================================================================
-- 0014_billing_plans.sql
--
-- Two tables the payment flow needs before it can be trusted.
--
-- 1. public.plans — WHAT A PLAN COSTS, SERVER-SIDE.
--
--    The checkout route that existed in landing-next took `amount` from the
--    request body and handed it straight to Pesapal. Anyone who can open the
--    network tab could have bought Enterprise for one shilling. The amount is
--    now never supplied by a client: the checkout function is given a plan key
--    and a billing period, and looks the price up here.
--
--    The display copies in landing/assets/tv-config.js and the Flutter plans
--    screen are allowed to exist, because they only decide what a card looks
--    like. This table decides what is charged.
--
-- 2. public.gateway_ipn — THE REGISTERED IPN, CACHED.
--
--    Pesapal expects an IPN URL to be registered once and its id reused on
--    every order. The old route called RegisterIPN on every single checkout,
--    creating a fresh registration per transaction. The id is cached here and
--    re-registered only when the URL or environment actually changes.
--
-- Safe to run repeatedly.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- plans
-- ---------------------------------------------------------------------------
create table if not exists public.plans (
  key            text primary key,
  name           text        not null,
  price_monthly  numeric(12,2) not null default 0,
  price_yearly   numeric(12,2) not null default 0,
  max_properties integer     not null default 0,   -- -1 means unlimited
  max_rooms      integer     not null default 0,   -- -1 means unlimited
  sort_order     integer     not null default 0,
  is_purchasable boolean     not null default true,
  updated_at     timestamptz not null default now()
);

comment on table public.plans is
  'Authoritative plan pricing. The checkout function reads the amount from here; clients never supply it.';

-- Yearly is ten months for twelve — the two-months-free convention — written
-- out as a real column rather than left as a formula hidden in a function, so
-- changing it is a data edit and not a code deploy.
insert into public.plans as p
  (key, name, price_monthly, price_yearly, max_properties, max_rooms, sort_order, is_purchasable)
values
  ('free',       'Free',            0,      0,  1,  5, 1, false),
  ('basic',      'Basic',       10000, 100000,  3, 15, 2, true),
  ('pro',        'Pro',         25000, 250000, 10, 60, 3, true),
  ('enterprise', 'Enterprise',  50000, 500000, -1, -1, 4, true)
on conflict (key) do update
  set name           = excluded.name,
      price_monthly  = excluded.price_monthly,
      price_yearly   = excluded.price_yearly,
      max_properties = excluded.max_properties,
      max_rooms      = excluded.max_rooms,
      sort_order     = excluded.sort_order,
      is_purchasable = excluded.is_purchasable,
      updated_at     = now();

-- Prices are not secret: every client shows them. Readable by anyone signed in,
-- writable by nobody through the API — changes go through a migration.
alter table public.plans enable row level security;

drop policy if exists plans_read_all on public.plans;
create policy plans_read_all on public.plans
  for select to authenticated, anon
  using (true);

revoke all on public.plans from anon, authenticated;
grant select on public.plans to anon, authenticated;

-- ---------------------------------------------------------------------------
-- gateway_ipn
-- ---------------------------------------------------------------------------
create table if not exists public.gateway_ipn (
  provider    text not null,
  environment text not null,
  url         text not null,
  ipn_id      text not null,
  created_at  timestamptz not null default now(),
  primary key (provider, environment, url)
);

comment on table public.gateway_ipn is
  'Cache of IPN ids already registered with a payment gateway, so a checkout does not re-register on every order.';

-- Only the edge functions touch this, and they run with the service role, which
-- bypasses RLS. No policy is defined, so no client can read or write it.
alter table public.gateway_ipn enable row level security;
revoke all on public.gateway_ipn from anon, authenticated;

-- ---------------------------------------------------------------------------
-- subscription_orders: a couple of gaps for a real gateway round trip
-- ---------------------------------------------------------------------------
alter table public.subscription_orders
  add column if not exists environment  text,
  add column if not exists confirmed_at timestamptz,
  add column if not exists gateway_note text;

comment on column public.subscription_orders.environment is
  'sandbox or live — so a test order can never be mistaken for a real one.';
comment on column public.subscription_orders.confirmed_at is
  'When the IPN verified this order with the gateway. Null until then; also what makes applying an order idempotent.';
