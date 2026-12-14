-- ===========================================================================
-- 0025_payment_hardening.sql
--
-- Online payment is OFF at launch: 0023 sets is_purchasable = false on every
-- paid plan, and the checkout functions answer PAYMENTS_OFF. The gateway code
-- stays, because the owner is waiting on AzamPay live access. This migration
-- is what makes it safe to switch back on.
--
-- 1. public.confirm_subscription_order() — CLAIM AND GRANT IN ONE TRANSACTION.
--
--    Until now each gateway callback confirmed a payment in two separate
--    PostgREST round trips: stamp the order completed, then read the profile
--    and write the new plan. That had three faults.
--
--      * If the second write failed, the customer had paid, the order said
--        "completed", and the plan never arrived. The callbacks could only log
--        "PAID BUT NOT UPGRADED" and hope somebody read it.
--      * The new end date was computed from a profile read made outside any
--        lock, so two different orders for the same landlord confirming at the
--        same moment could both extend from the same date. One month paid for,
--        never added.
--      * The date arithmetic was JavaScript's setMonth(), which overflows:
--        31 January + 1 month came out as 3 March. Postgres interval arithmetic
--        clamps to the end of the month instead (31 Jan + 1 month = 28/29 Feb).
--
--    It also never looked at subscription_orders.environment. A SANDBOX payment
--    — test money, available to anyone with a sandbox account — granted a real
--    plan exactly as a live one did.
--
--    Now one function does all of it, in one transaction: lock the order FOR
--    UPDATE, refuse an order already confirmed, refuse anything that is not a
--    live order (unless the caller says this is staging), refuse an amount that
--    is not the order's amount, refuse a gateway reference already used by
--    another order, then mark the order completed and write the profile. Both
--    writes land or neither does. The profile row is locked too, so two orders
--    for one landlord queue behind each other and the second extends from the
--    first one's new end date.
--
-- 2. public.open_subscription_order() — THE PENDING ORDER, RATE-LIMITED.
--
--    azampay-checkout made a stranger's handset ring for any Tanzanian number,
--    as often as a signed-in caller liked: push-prompt bombing, billed to
--    nobody. The limit is three pending orders per landlord and three push
--    requests per phone number in any 30 minutes. It lives here rather than in
--    the edge function because a count followed by an insert is a race: ten
--    parallel requests would all count zero. An advisory lock per landlord and
--    per phone makes them queue, so the fourth sees the first three.
--
-- Both functions are SECURITY DEFINER with a pinned search_path, and only
-- service_role may execute them — the edge functions hold the service role, no
-- browser or APK can reach either. 0015's column grants are untouched: the
-- billing columns on profiles stay unwritable by `authenticated`. The function
-- owner (postgres, which holds BYPASSRLS — see 0012) is what writes them here.
--
-- Errors meant for a person use the shared '<CODE>: <sentence>' form.
--
-- Safe to run repeatedly.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Indexes the rate limit counts against. Orders are few, but the count runs on
-- every checkout and should not become a sequential scan as the table grows.
-- ---------------------------------------------------------------------------
create index if not exists subscription_orders_user_created_idx
  on public.subscription_orders (user_id, created_at desc);

create index if not exists subscription_orders_msisdn_created_idx
  on public.subscription_orders (payer_msisdn, created_at desc)
  where payer_msisdn is not null;

-- ---------------------------------------------------------------------------
-- 1. open_subscription_order
--
-- Records a pending order before any gateway is called, so a callback can
-- never arrive for an order this system has no memory of — and refuses with
-- TOO_MANY when the landlord, or the phone being pushed to, has had enough.
--
-- The price is NOT decided here: the caller (an edge function) read it from
-- public.plans. This only writes it down.
-- ---------------------------------------------------------------------------
create or replace function public.open_subscription_order(
  p_user_id            uuid,
  p_plan_type          text,
  p_billing_period     text,
  p_amount             numeric,
  p_merchant_reference text,
  p_provider           text,
  p_environment        text,
  p_payer_msisdn       text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  c_window constant interval := interval '30 minutes';
  c_limit  constant integer  := 3;
  v_msisdn text := nullif(btrim(coalesce(p_payer_msisdn, '')), '');
  v_count  integer;
  v_id     uuid;
begin
  -- The plan, period and provider are checked by the table's own constraints.
  -- These are the ones it has no constraint for.
  if p_user_id is null
     or p_amount is null or p_amount <= 0
     or nullif(btrim(coalesce(p_merchant_reference, '')), '') is null
     or p_environment is null or p_environment not in ('live', 'sandbox') then
    raise exception 'INVALID: That payment request is incomplete.';
  end if;

  -- Queue concurrent checkouts for the same landlord, then for the same phone.
  -- Always in that order, so two requests can never hold one each and wait on
  -- the other. Transaction-scoped: released at commit or rollback.
  perform pg_advisory_xact_lock(hashtext('tv_order_user'), hashtext(p_user_id::text));
  if v_msisdn is not null then
    perform pg_advisory_xact_lock(hashtext('tv_order_msisdn'), hashtext(v_msisdn));
  end if;

  -- Orders still waiting. One that was paid, failed or closed has stopped
  -- waiting and does not count; the window lets an abandoned one age out.
  select count(*) into v_count
    from public.subscription_orders
   where user_id = p_user_id
     and status = 'pending'
     and created_at > now() - c_window;

  if v_count >= c_limit then
    raise exception 'TOO_MANY: You already have % payments waiting to be approved. Approve one of them, or try again in 30 minutes.', c_limit;
  end if;

  -- Every push to a handset counts, whoever sent it and however it ended:
  -- a declined prompt still rang somebody's phone.
  if v_msisdn is not null then
    select count(*) into v_count
      from public.subscription_orders
     where payer_msisdn = v_msisdn
       and created_at > now() - c_window;

    if v_count >= c_limit then
      raise exception 'TOO_MANY: That phone number has already had % payment requests in the last 30 minutes. Try again later.', c_limit;
    end if;
  end if;

  insert into public.subscription_orders
    (user_id, plan_type, billing_period, amount, merchant_reference,
     provider, payer_msisdn, status, environment)
  values
    (p_user_id, p_plan_type, p_billing_period, p_amount, btrim(p_merchant_reference),
     p_provider, v_msisdn, 'pending', p_environment)
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.open_subscription_order(uuid, text, text, numeric, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.open_subscription_order(uuid, text, text, numeric, text, text, text, text)
  to service_role;

comment on function public.open_subscription_order(uuid, text, text, numeric, text, text, text, text) is
  'Writes a pending subscription order before a gateway is called. Refuses with '
  'TOO_MANY past 3 pending orders per landlord, or 3 push requests per phone, in '
  '30 minutes. service_role only — called by azampay-checkout and pesapal-checkout.';

-- ---------------------------------------------------------------------------
-- 2. confirm_subscription_order
--
-- The ONLY path from "the gateway says it was paid" to a plan. Called by
-- azampay-callback and pesapal-ipn once they have authenticated the gateway.
--
--   p_order_id      the order the gateway named
--   p_amount        what the gateway says was paid; NULL if it did not say
--   p_provider_ref  the gateway's transaction reference (AzamPay `reference`,
--                   Pesapal OrderTrackingId), stored as gateway_txn_id
--   p_note          kept on the order as gateway_note when it is granted
--   p_allow_sandbox true only on a staging deployment (the edge functions pass
--                   it when ALLOW_SANDBOX_GRANTS = 'true'). Default false: a
--                   sandbox order never grants a plan.
--
-- Business refusals are RETURNED, not raised, so the order can be marked in the
-- same transaction and the caller can answer the gateway 200 (a retry would not
-- change the answer). An exception means something on our side broke — the
-- transaction rolls back, nothing was half-written, and a gateway retry may
-- succeed.
--
-- Returns jsonb: { granted, outcome, order_id, ... } where outcome is one of
--   granted · already_confirmed (with the order's status: 'completed', or
--   'cancelled' if billing_housekeeping closed it unpaid) · not_found ·
--   sandbox_not_granted · amount_missing · amount_mismatch · duplicate_reference
-- ---------------------------------------------------------------------------

-- A four-argument version would make every call ambiguous next to this one.
drop function if exists public.confirm_subscription_order(uuid, numeric, text, text);

create or replace function public.confirm_subscription_order(
  p_order_id      uuid,
  p_amount        numeric,
  p_provider_ref  text,
  p_note          text    default null,
  p_allow_sandbox boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order     public.subscription_orders;
  v_profile   public.profiles;
  v_ref       text := left(nullif(btrim(coalesce(p_provider_ref, '')), ''), 200);
  v_note      text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
  v_now       timestamptz := now();
  v_grantable boolean;
  v_from      timestamptz;
  v_end       timestamptz;
  v_outcome   text;
  v_message   text;
begin
  select * into v_order
    from public.subscription_orders
   where id = p_order_id
   for update;

  if not found then
    return jsonb_build_object('granted', false, 'outcome', 'not_found', 'order_id', p_order_id);
  end if;

  -- Idempotent: gateways retry, and a replay must never add a second month.
  -- confirmed_at is also how billing_housekeeping() (0023) closes an order left
  -- pending for 24 hours: status 'cancelled', confirmed_at stamped, so a late
  -- payment grants nothing here and admin_grant_plan() is the repair. `status`
  -- is returned so the caller can tell "already paid" from "closed unpaid" and
  -- flag the second for a person.
  if v_order.confirmed_at is not null then
    return jsonb_build_object(
      'granted', false, 'outcome', 'already_confirmed',
      'order_id', v_order.id, 'status', v_order.status,
      'confirmed_at', v_order.confirmed_at);
  end if;

  -- Only a live order buys a plan. `is not distinct from`, never `=`: an order
  -- with no environment at all must come out FALSE here, and with `=` it comes
  -- out NULL — which an IF treats as "not refused".
  v_grantable := v_order.environment is not distinct from 'live'
              or (coalesce(p_allow_sandbox, false)
                  and v_order.environment is not distinct from 'sandbox');

  -- Which refusal, if any. gateway_note is shown to the landlord on the
  -- payment page, so it is written for them; the edge function keeps the
  -- technical detail in gateway_callbacks and the function log.
  if not v_grantable then
    v_outcome := 'sandbox_not_granted';
    v_message := 'Test payment: payments made in test mode never change your plan.';

  elsif p_amount is null then
    v_outcome := 'amount_missing';
    v_message := 'The payment confirmation did not say how much was paid, so your plan '
              || 'was not changed. Contact us with this reference.';

  elsif p_amount <> v_order.amount then
    v_outcome := 'amount_mismatch';
    v_message := 'TZS ' || trim(to_char(p_amount, 'FM999,999,999,990.99'), '.')
              || ' was paid but this plan costs TZS '
              || trim(to_char(v_order.amount, 'FM999,999,999,990.99'), '.')
              || ', so your plan was not changed. Contact us with this reference.';

  -- One gateway transaction pays for one order. The unique index on
  -- (provider, gateway_txn_id) would refuse it anyway, but as an exception
  -- that the gateway would retry forever; this refuses it as an answer.
  elsif v_ref is not null and exists (
          select 1
            from public.subscription_orders o
           where o.provider = v_order.provider
             and o.gateway_txn_id = v_ref
             and o.id <> v_order.id) then
    v_outcome := 'duplicate_reference';
    v_message := 'This payment is already recorded against another order, so your plan '
              || 'was not changed. Contact us with this reference.';
  end if;

  if v_outcome is not null then
    update public.subscription_orders
       set status       = 'invalid',
           gateway_note = v_message
     where id = v_order.id;

    return jsonb_build_object(
      'granted',     false,
      'outcome',     v_outcome,
      'order_id',    v_order.id,
      'environment', v_order.environment,
      'paid',        p_amount,
      'expected',    v_order.amount);
  end if;

  -- Lock the landlord's profile before reading the date it will extend, so a
  -- second order confirming for the same landlord waits here and then reads
  -- the end date this one wrote.
  select * into v_profile
    from public.profiles
   where id = v_order.user_id
   for update;

  if not found then
    raise exception 'confirm_subscription_order: order % has no profile %',
      v_order.id, v_order.user_id;
  end if;

  -- Extend from whichever is later: now, or a paid plan that has not run out.
  -- Renewing early must never shorten what is already paid for. A Free profile
  -- has nothing to extend, whatever date happens to be on it.
  v_from := case
    when v_profile.plan_type in ('basic', 'pro', 'enterprise')
     and v_profile.subscription_end_date > v_now
      then v_profile.subscription_end_date
    else v_now
  end;

  -- Counted on the landlord's calendar (East Africa Time, no daylight saving),
  -- so "one month from 14 November" is 14 December in Dar es Salaam, and a
  -- month from the 31st clamps to the last day of a shorter month.
  v_end := (
    (v_from at time zone 'Africa/Dar_es_Salaam')
    + case when v_order.billing_period = 'yearly'
           then interval '1 year'
           else interval '1 month' end
  ) at time zone 'Africa/Dar_es_Salaam';

  update public.subscription_orders
     set status         = 'completed',
         confirmed_at   = v_now,
         gateway_txn_id = coalesce(v_ref, gateway_txn_id),
         gateway_note   = coalesce(v_note, gateway_note)
   where id = v_order.id;

  update public.profiles
     set plan_type             = v_order.plan_type,
         subscription_status   = 'active',
         billing_period        = v_order.billing_period,
         subscription_end_date = v_end
   where id = v_order.user_id;

  return jsonb_build_object(
    'granted',               true,
    'outcome',               'granted',
    'order_id',              v_order.id,
    'user_id',               v_order.user_id,
    'plan_type',             v_order.plan_type,
    'billing_period',        v_order.billing_period,
    'environment',           v_order.environment,
    'previous_end_date',     v_profile.subscription_end_date,
    'subscription_end_date', v_end);
end $$;

revoke all on function public.confirm_subscription_order(uuid, numeric, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.confirm_subscription_order(uuid, numeric, text, text, boolean)
  to service_role;

comment on function public.confirm_subscription_order(uuid, numeric, text, text, boolean) is
  'Confirms a paid subscription order and grants its plan in one transaction: '
  'locks the order, refuses if already confirmed, if not a live order (unless '
  'p_allow_sandbox), if the amount differs from the order, or if the gateway '
  'reference already confirmed another order; then marks it completed and '
  'extends profiles.subscription_end_date from greatest(now, current end) by '
  'one month or one year. service_role only.';
