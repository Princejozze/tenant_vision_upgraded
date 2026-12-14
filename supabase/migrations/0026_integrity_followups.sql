-- ===========================================================================
-- 0026 — Integrity follow-ups: two rules the apps enforce, now enforced here
--
-- The launch-hardening review found two rules that lived only in the clients.
-- Anyone holding a landlord's session token could skip both by calling the
-- REST API directly. Both apps already behave this way, so nothing changes for
-- a landlord using the web app or the Android app.
--
-- 1. A payment is VOIDED, never deleted or edited.
--    A receipt is a numbered record. Both apps void a mistaken payment by
--    setting status 'cancelled' (TVData.voidPayment / tv-actions.js voidCall),
--    which keeps its receipt number used and stops it counting. But the
--    payments_owner policy (0004) is FOR ALL, so the API still let an owner
--    DELETE a payment, or rewrite its amount, date or type after the receipt
--    went out.
--      * DELETE is revoked from authenticated. Cascades still work: deleting
--        a house in reset_my_data() or deleting an auth user removes payments
--        through ON DELETE CASCADE, which runs with the table owner's rights.
--      * UPDATE is narrowed to the status column, and a signed-in client may
--        only move a payment from 'completed' to 'cancelled'.
--      * INSERT stays: record_payment() (0023) is SECURITY INVOKER and inserts
--        as the caller; triggers from 0023 stamp the house/room and number the
--        receipt.
--    Requests without a user (SQL editor, service role, cron) are not limited.
--
-- 2. Monthly rent is locked once rent has been paid.
--    Rent is charged per due date at the CURRENT monthly_rent (tv-data.js
--    expectedRent, tenant.dart, sms_rent_state in 0024). Changing it after
--    payments re-prices every past month, so a tenant who was up to date
--    suddenly shows months overdue. Both apps disable the field once a
--    completed rent payment exists; this makes the database refuse it too.
--    The way to change rent is to vacate and re-assign the tenant at the new
--    rent (rent periods are a later feature).
--
-- Safe to re-run.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Payments: void only
-- ---------------------------------------------------------------------------
revoke delete on public.payments from authenticated;
revoke update on public.payments from authenticated;
grant  update (status) on public.payments to authenticated;

create or replace function public.tg_payments_void_only()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  -- No signed-in user: SQL editor, service role, cron, gateway callbacks.
  if auth.uid() is null then
    return new;
  end if;

  if new.status is distinct from old.status
     and not (old.status = 'completed' and new.status = 'cancelled') then
    raise exception using
      errcode = '23514',
      message = 'INVALID: A recorded payment can only be voided. Void it and record the correct payment instead.';
  end if;

  return new;
end;
$fn$;

drop trigger if exists payments_void_only on public.payments;
create trigger payments_void_only
  before update of status on public.payments
  for each row execute function public.tg_payments_void_only();

-- ---------------------------------------------------------------------------
-- 2. Tenants: rent locked after the first completed rent payment
-- ---------------------------------------------------------------------------
create or replace function public.tg_tenants_lock_rent()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  if auth.uid() is null then
    return new;
  end if;

  if new.monthly_rent is distinct from old.monthly_rent
     and exists (
       select 1
         from public.payments p
        where p.tenant_id = old.id
          and p.status = 'completed'
          and coalesce(p.payment_type, 'rent') = 'rent'
     ) then
    raise exception using
      errcode = '23514',
      message = 'INVALID: Rent can''t be changed after rent payments are recorded, because it would re-price past months. To change it, vacate and re-assign the tenant at the new rent.';
  end if;

  return new;
end;
$fn$;

drop trigger if exists tenants_lock_rent on public.tenants;
create trigger tenants_lock_rent
  before update of monthly_rent on public.tenants
  for each row execute function public.tg_tenants_lock_rent();

-- Trigger functions are never called directly.
revoke all on function public.tg_payments_void_only() from public, anon, authenticated;
revoke all on function public.tg_tenants_lock_rent()  from public, anon, authenticated;
