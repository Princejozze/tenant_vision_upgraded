-- ===========================================================================
-- 0004_rls.sql   *** THE SECURITY MIGRATION ***
--
-- Before this file runs, every table in this project answers HTTP 200 to the
-- public anon key — the key that is printed in landing/assets/tv-config.js and
-- compiled into the APK. Anyone who viewed source could read, edit and delete
-- every landlord's properties, tenants and payment records.
--
-- After it runs, the anon key can reach nothing, and an authenticated landlord
-- can reach only rows that trace back to a house they own.
--
-- The whole model hangs off ONE fact: houses.landlord_id = auth.uid().
-- Everything else is scoped by walking back to its house.
--
-- Safe to run repeatedly (policies are dropped before being created).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Helper: does the current user own this house?
--
-- STABLE + SECURITY DEFINER so the lookup itself is not subject to RLS (which
-- would otherwise recurse). Pinned search_path.
-- ---------------------------------------------------------------------------
create or replace function public.owns_house(target_house_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.houses h
    where h.id = target_house_id
      and h.landlord_id = auth.uid()
  );
$$;

revoke all on function public.owns_house(uuid) from public;
grant execute on function public.owns_house(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Turn RLS on everywhere. With RLS enabled and no matching policy, the answer
-- is "no rows" — so the anon role is locked out by default, because every
-- policy below is granted to `authenticated` only.
-- ---------------------------------------------------------------------------
alter table public.houses            enable row level security;
alter table public.rooms             enable row level security;
alter table public.tenants           enable row level security;
alter table public.payments          enable row level security;
alter table public.profiles          enable row level security;
alter table public.utility_types     enable row level security;
alter table public.utility_bills     enable row level security;
alter table public.expenses          enable row level security;
alter table public.reminders         enable row level security;
alter table public.support_inquiries enable row level security;

-- Belt and braces: also force it for the table owner, so a future
-- SECURITY DEFINER function cannot accidentally leak across landlords.
alter table public.houses   force row level security;
alter table public.rooms    force row level security;
alter table public.tenants  force row level security;
alter table public.payments force row level security;

-- The orphaned legacy table: no policies at all, so it is now fully sealed.
alter table if exists public.utilities enable row level security;

-- ---------------------------------------------------------------------------
-- profiles — you may only ever see and edit your own.
-- No INSERT policy: rows are created by the handle_new_user() trigger in 0002,
-- never by a client. No DELETE policy: removing a profile is a cascade from
-- deleting the auth user.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- houses — the root of ownership.
--
-- The WITH CHECK on insert is the important half: it stops a client from
-- creating a house owned by somebody else, even though landlord_id defaults to
-- auth.uid() and could otherwise be overridden in the request body.
-- ---------------------------------------------------------------------------
drop policy if exists houses_select_own on public.houses;
create policy houses_select_own on public.houses
  for select to authenticated
  using (landlord_id = auth.uid());

drop policy if exists houses_insert_own on public.houses;
create policy houses_insert_own on public.houses
  for insert to authenticated
  with check (landlord_id = auth.uid());

drop policy if exists houses_update_own on public.houses;
create policy houses_update_own on public.houses
  for update to authenticated
  using (landlord_id = auth.uid())
  with check (landlord_id = auth.uid());

drop policy if exists houses_delete_own on public.houses;
create policy houses_delete_own on public.houses
  for delete to authenticated
  using (landlord_id = auth.uid());

-- ---------------------------------------------------------------------------
-- rooms / tenants / utility_types / utility_bills — scoped by house_id.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['rooms', 'tenants', 'utility_types', 'utility_bills']
  loop
    execute format('drop policy if exists %I_owner on public.%I', t, t);
    execute format($f$
      create policy %I_owner on public.%I
        for all to authenticated
        using (public.owns_house(house_id))
        with check (public.owns_house(house_id))
    $f$, t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- payments — scoped through the tenant, because payments.house_id is nullable
-- (Payment.toSupabase only sends it "if houseId != null"). Going via tenant_id
-- means a payment can never be orphaned outside the ownership chain.
-- ---------------------------------------------------------------------------
drop policy if exists payments_owner on public.payments;
create policy payments_owner on public.payments
  for all to authenticated
  using (
    exists (
      select 1 from public.tenants t
      where t.id = payments.tenant_id
        and public.owns_house(t.house_id)
    )
  )
  with check (
    exists (
      select 1 from public.tenants t
      where t.id = payments.tenant_id
        and public.owns_house(t.house_id)
    )
  );

-- ---------------------------------------------------------------------------
-- reminders — scoped through the tenant, same reasoning as payments.
-- ---------------------------------------------------------------------------
drop policy if exists reminders_owner on public.reminders;
create policy reminders_owner on public.reminders
  for all to authenticated
  using (
    exists (
      select 1 from public.tenants t
      where t.id = reminders.tenant_id
        and public.owns_house(t.house_id)
    )
  )
  with check (
    exists (
      select 1 from public.tenants t
      where t.id = reminders.tenant_id
        and public.owns_house(t.house_id)
    )
  );

-- ---------------------------------------------------------------------------
-- expenses / support_inquiries — owned directly by the landlord.
-- ---------------------------------------------------------------------------
drop policy if exists expenses_owner on public.expenses;
create policy expenses_owner on public.expenses
  for all to authenticated
  using (landlord_id = auth.uid())
  with check (landlord_id = auth.uid());

drop policy if exists support_inquiries_owner on public.support_inquiries;
create policy support_inquiries_owner on public.support_inquiries
  for all to authenticated
  using (landlord_id = auth.uid())
  with check (landlord_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Explicitly strip the anonymous role. Supabase grants table privileges to
-- `anon` by default; RLS already blocks it, but revoking makes the intent
-- unambiguous and means a future accidental "allow all" policy still cannot be
-- reached by an unauthenticated caller.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
