-- ===========================================================================
-- 0002_profiles.sql
--
-- The landlord profile. This is the Supabase replacement for the old Firebase
-- `landlords/{uid}` document that auth_service.dart maintained via
-- _ensureLandlordDoc().
--
-- A trigger on auth.users creates the row automatically at sign-up, using the
-- metadata the sign-up form passes (full_name, phone, region, role), so the
-- client never has to do a second write that could silently fail.
-- ===========================================================================

create table if not exists public.profiles (
  id                    uuid primary key references auth.users(id) on delete cascade,
  full_name             text,
  email                 text,
  phone                 text,
  region                text,
  role                  text        default 'Landlord',
  photo_url             text,

  -- Plan tier. Mirrors enum SubscriptionPlan in the legacy app
  -- (lib/src/models/subscription_plan.dart). The Pesapal flow that fills these
  -- in is deliberately not ported yet — see SUPABASE_SETUP.md.
  plan_type             text        not null default 'free',
  subscription_status   text        not null default 'inactive',
  subscription_end_date timestamptz,
  billing_period        text,

  -- UI preferences that used to live in SharedPreferences on the device, so
  -- they now follow the landlord across web and Android.
  language              text        not null default 'en',
  notifications_enabled boolean     not null default true,
  notification_frequency text       not null default 'every_morning',

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

alter table public.profiles drop constraint if exists profiles_plan_type_check;
alter table public.profiles add constraint profiles_plan_type_check
  check (plan_type in ('free', 'basic', 'pro', 'enterprise'));

alter table public.profiles drop constraint if exists profiles_language_check;
alter table public.profiles add constraint profiles_language_check
  check (language in ('en', 'sw'));

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Auto-create the profile on sign-up.
--
-- SECURITY DEFINER because the trigger runs in the context of the auth schema
-- insert, before the new user has any privileges of their own. search_path is
-- pinned to defeat search-path hijacking.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, phone, region, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name',
             new.raw_user_meta_data ->> 'name',
             split_part(coalesce(new.email, ''), '@', 1)),
    new.raw_user_meta_data ->> 'phone',
    new.raw_user_meta_data ->> 'region',
    coalesce(new.raw_user_meta_data ->> 'role', 'Landlord')
  )
  on conflict (id) do update
    set email     = excluded.email,
        full_name = coalesce(public.profiles.full_name, excluded.full_name);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill anyone who signed up before this migration ran.
insert into public.profiles (id, email, full_name)
select u.id,
       u.email,
       coalesce(u.raw_user_meta_data ->> 'full_name', split_part(coalesce(u.email, ''), '@', 1))
from auth.users u
on conflict (id) do nothing;
