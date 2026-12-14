-- ===========================================================================
-- 0017_azampay.sql
--
-- Adds AzamPay as a payment gateway alongside Pesapal.
--
-- subscription_orders was written when Pesapal was the only gateway, so its
-- one gateway-specific column is `pesapal_tracking_id`. Rather than add a
-- second provider-specific column (and a third later), this makes the table
-- provider-agnostic: `provider` says which gateway, `gateway_txn_id` holds
-- whatever reference that gateway issued.
--
-- WHY AZAMPAY NEEDS MORE THAN PESAPAL DID
--
-- Pesapal is a redirect flow: the person leaves for a hosted page, pays, and
-- comes back. AzamPay's MNO flow is a PUSH: we send a phone number and an
-- amount, the person gets a USSD prompt, and they approve it on the handset.
-- Two consequences the schema has to carry:
--
--   * the phone number is ours to collect, so it is worth storing — it is the
--     only way to tell, later, which handset actually approved a payment.
--
--   * AzamPay's checkout call returns `success: true` to mean "received and
--     being processed", NOT "paid". The money is only confirmed by the
--     callback. So an order can sit at 'pending' with a perfectly successful
--     checkout response behind it, and nothing may read that response as
--     payment.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Provider-agnostic order columns
-- ---------------------------------------------------------------------------
alter table public.subscription_orders
  add column if not exists provider       text,
  add column if not exists gateway_txn_id text,
  add column if not exists payer_msisdn   text;

-- Every existing row predates AzamPay, so it is Pesapal by definition.
update public.subscription_orders set provider = 'pesapal' where provider is null;

-- Carry the old Pesapal column into the generic one so a single code path can
-- read either gateway's reference.
update public.subscription_orders
   set gateway_txn_id = pesapal_tracking_id
 where gateway_txn_id is null
   and pesapal_tracking_id is not null;

alter table public.subscription_orders
  alter column provider set default 'pesapal',
  alter column provider set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'subscription_orders_provider_chk'
  ) then
    alter table public.subscription_orders
      add constraint subscription_orders_provider_chk
      check (provider in ('pesapal', 'azampay'));
  end if;
end $$;

-- A gateway reference must be unique WITHIN a gateway, not globally: two
-- providers could independently mint the same string and neither is wrong.
create unique index if not exists subscription_orders_gateway_txn_uidx
  on public.subscription_orders (provider, gateway_txn_id)
  where gateway_txn_id is not null;

-- The callback finds orders by merchant_reference (AzamPay echoes it back as
-- `utilityref`), and the claim filters on status. Without this the callback
-- does a sequential scan on every payment.
create index if not exists subscription_orders_ref_status_idx
  on public.subscription_orders (merchant_reference, status);

comment on column public.subscription_orders.provider is
  'Which gateway handled this order: pesapal or azampay.';
comment on column public.subscription_orders.gateway_txn_id is
  'The gateway''s own reference. Pesapal: order_tracking_id. AzamPay: transactionId.';
comment on column public.subscription_orders.payer_msisdn is
  'AzamPay only: the handset that was pushed, and that approved the payment.';

-- ---------------------------------------------------------------------------
-- 2. Raw gateway callbacks, kept
--
-- AzamPay posts a callback once. If our handler throws halfway through, the
-- money has moved and we have no record of being told. Writing the raw body
-- FIRST, before any interpretation, means a failed callback can be replayed by
-- hand instead of reconstructed from the gateway's dashboard.
--
-- This is also the audit trail for the thing a public callback URL cannot
-- otherwise prove: what was actually received, and when.
-- ---------------------------------------------------------------------------
create table if not exists public.gateway_callbacks (
  id           uuid primary key default gen_random_uuid(),
  provider     text        not null,
  environment  text,
  reference    text,                  -- utilityref / merchant_reference
  txn_id       text,                  -- the gateway's transaction id
  status_text  text,                  -- the gateway's own status word
  payload      jsonb       not null,
  verified     boolean     not null default false,
  applied      boolean     not null default false,
  note         text,
  created_at   timestamptz not null default now()
);

create index if not exists gateway_callbacks_reference_idx
  on public.gateway_callbacks (provider, reference);
create index if not exists gateway_callbacks_created_idx
  on public.gateway_callbacks (created_at desc);

-- Nobody reaches this table through the API. The callback function writes it
-- with the service role, which bypasses RLS; leaving RLS on with no policy
-- means any other route gets nothing rather than everything.
alter table public.gateway_callbacks enable row level security;
alter table public.gateway_callbacks force row level security;
revoke all on public.gateway_callbacks from anon, authenticated;

comment on table public.gateway_callbacks is
  'Raw gateway callbacks, written before interpretation so a failed handler can be replayed.';

-- ---------------------------------------------------------------------------
-- 3. Entitlement columns stay locked
--
-- Migration 0015 revoked UPDATE on public.profiles and granted it back column
-- by column, because any authenticated user could otherwise set their own
-- subscription_plan to 'enterprise' — which they could, and did, in testing.
--
-- Adding a gateway does not change that rule. This re-asserts it so the grant
-- list cannot drift as providers are added: the billing columns are absent
-- from the granted set on purpose, and only a SECURITY DEFINER function or the
-- service role may write them.
-- ---------------------------------------------------------------------------
revoke update on public.profiles from authenticated;
grant update (
  full_name, email, phone, region, role, photo_url,
  language, notifications_enabled, notification_frequency
) on public.profiles to authenticated;
