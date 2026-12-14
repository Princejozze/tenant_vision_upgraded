-- ===========================================================================
-- 0015_lock_billing_columns.sql
--
-- CRITICAL: until this migration, the payment functions were optional.
--
-- `profiles_update_own` (0004) lets a landlord update their own profile row:
--
--     create policy profiles_update_own on public.profiles
--       for update to authenticated
--       using (id = auth.uid()) with check (id = auth.uid());
--
-- Correct as far as it goes — you may only write your own row — but it says
-- nothing about WHICH COLUMNS. `plan_type`, `subscription_status`,
-- `billing_period` and `subscription_end_date` live on that same row, and they
-- are exactly what pesapal-ipn writes after a real payment and what every
-- client reads to decide which plan someone is on.
--
-- So one request with an ordinary user token was a free Enterprise plan:
--
--     PATCH /rest/v1/profiles?id=eq.<own uid>
--     Authorization: Bearer <user jwt>
--     {"plan_type":"enterprise","subscription_status":"active",
--      "subscription_end_date":"2099-12-31T00:00:00Z"}
--
-- Confirmed against this project before the fix: a throwaway account went from
-- free to enterprise, HTTP 200, without Pesapal being called at all.
--
-- RLS cannot express "this row, but not these columns" — a policy is row-level
-- by definition. Column-level GRANTs can, and they are checked before RLS, so
-- the two compose: the GRANT decides which columns `authenticated` may write at
-- all, and the policy still decides which row.
--
-- The edge functions are unaffected. They hold the service role, which bypasses
-- both, and they remain the only way a plan can change.
--
-- Safe to run repeatedly.
-- ===========================================================================

-- Take away the blanket UPDATE the role had...
revoke update on public.profiles from authenticated;

-- ...and hand back only what a landlord edits about themselves in Settings.
-- Anything not listed here — every billing column, id, created_at, updated_at —
-- is now writable only by the service role.
grant update (
  full_name,
  email,
  phone,
  region,
  role,
  photo_url,
  language,
  notifications_enabled,
  notification_frequency
) on public.profiles to authenticated;

-- `anon` never had a reason to write a profile.
revoke update on public.profiles from anon;

comment on column public.profiles.plan_type is
  'Which plan this landlord is on. Written ONLY by pesapal-ipn after Pesapal confirms a payment — clients have no UPDATE grant on this column (migration 0015).';

-- ---------------------------------------------------------------------------
-- Anyone who already helped themselves.
--
-- A plan is legitimate only if a completed order paid for it. This finds live
-- paid plans with no completed subscription_order behind them and puts them
-- back on free. Seeded demo accounts are all free, so in practice this touches
-- only accounts that used the hole — but it is written to be exact rather than
-- to assume that.
-- ---------------------------------------------------------------------------
-- subscription_status is NOT NULL and defaults to 'inactive', so it is reset to
-- that rather than to null.
update public.profiles p
set plan_type = 'free',
    subscription_status = 'inactive',
    billing_period = null,
    subscription_end_date = null
where p.plan_type is distinct from 'free'
  and not exists (
    select 1 from public.subscription_orders o
    where o.user_id = p.id
      and o.status = 'completed'
      and o.confirmed_at is not null
  );
