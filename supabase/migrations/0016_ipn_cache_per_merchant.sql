-- ===========================================================================
-- 0016_ipn_cache_per_merchant.sql
--
-- `gateway_ipn` cached the registered IPN id under (provider, environment, url).
-- That is one key too few: an `ipn_id` belongs to a MERCHANT ACCOUNT, not to an
-- environment. Two different merchants can both be "pesapal / sandbox" pointing
-- at the same listener URL, and they are issued different ids.
--
-- This stopped being theoretical the moment the sandbox credentials changed from
-- Pesapal's Kenyan demo merchant to their Tanzanian one. Same provider, same
-- environment, same URL — so the cache would have handed the Tanzanian account
-- an id registered by the Kenyan account, and notifications would have been
-- routed against a merchant that never made the order.
--
-- The fix is to key the cache by which credentials registered it. The consumer
-- key itself is not stored: a SHA-256 prefix is enough to tell two accounts
-- apart, and there is no reason to keep credential material in a table that
-- exists only to save a round trip.
--
-- Safe to run repeatedly.
-- ===========================================================================

alter table public.gateway_ipn
  add column if not exists consumer_key_ref text not null default 'legacy';

comment on column public.gateway_ipn.consumer_key_ref is
  'SHA-256 prefix of the consumer key that registered this IPN. Distinguishes two merchant accounts on the same provider, environment and URL. Never the key itself.';

-- Rebuild the primary key to include it.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.gateway_ipn'::regclass and contype = 'p'
  ) then
    alter table public.gateway_ipn drop constraint gateway_ipn_pkey;
  end if;
end $$;

-- Rows cached before this migration were registered by whichever credentials
-- were in use then. They cannot be attributed now, and an IPN id reused across
-- accounts is exactly what this migration exists to prevent — so they go. The
-- checkout function simply re-registers on the next order.
delete from public.gateway_ipn where consumer_key_ref = 'legacy';

alter table public.gateway_ipn
  add constraint gateway_ipn_pkey primary key (provider, environment, url, consumer_key_ref);
