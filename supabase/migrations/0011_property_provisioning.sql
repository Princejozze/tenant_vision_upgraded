-- ===========================================================================
-- 0011_property_provisioning.sql
--
-- Two changes that belong together, because both come from the same principle:
-- the landlord describes reality once, and the system derives everything else.
--
-- 1. CAPACITY-FIRST PROPERTIES.
--    Until now a property was created empty and the landlord hand-built every
--    room afterwards, one modal at a time. A landlord with a three-storey block
--    of six units per floor had to do that eighteen times before they could
--    house anybody.
--
--    A property now declares what it is -- a storey block, a single ground-level
--    house of rooms, or a whole house let on one lease -- and how many rentable
--    spaces it holds. create_property_with_rooms() provisions the house and its
--    vacant rooms in one atomic call, so a property can never exist with a
--    declared capacity it has no rooms to back.
--
--    Any rentable space is a room. That is the whole taxonomy: an apartment on
--    the second floor, a room in a ground-level house, and an entire house let
--    to one family are all rows in `rooms`.
--
-- 2. THE RENT DUE DAY IS DERIVED, NOT ENTERED.
--    rent_due_day was a free-standing number defaulting to 1, which meant a
--    tenant who moved in on the 14th was billed on the 1st -- the app disagreed
--    with the tenancy it was describing. It is now the day-of-month of
--    start_date, computed server-side in assign_tenant so the two cannot drift.
--
--    p_lease_end_date goes with it. A tenancy runs for as long as it is paid
--    for; what the app shows is the derived paid-through date. lease_end_date
--    survives only as the move-out stamp written by vacate_tenant.
--
-- See architecture/sop_house_room_management.md section 3 and
--     architecture/sop_rental_billing.md sections 2.1-3.3.
--
-- Safe to run repeatedly.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- houses: what kind of property this is, and how many floors it has
-- ---------------------------------------------------------------------------
alter table public.houses
  add column if not exists property_type text    not null default 'single',
  add column if not exists floor_count   integer not null default 1;

alter table public.houses drop constraint if exists houses_property_type_check;
alter table public.houses add constraint houses_property_type_check
  check (property_type in ('storey', 'single', 'whole_house'));

alter table public.houses drop constraint if exists houses_floor_count_check;
alter table public.houses add constraint houses_floor_count_check
  check (floor_count >= 1);

comment on column public.houses.property_type is
  'storey = multi-floor block; single = one ground-level house of rooms; whole_house = the whole house let as one unit. Describes how the property was provisioned, not a lock on its rooms.';
comment on column public.houses.floor_count is
  'Number of floors provisioned. 1 for single and whole_house.';

-- ---------------------------------------------------------------------------
-- Effective due day: a tenancy starting on the 31st is due on the 28th in
-- February. Every due-day comparison goes through this, never the raw column.
-- ---------------------------------------------------------------------------
create or replace function public.effective_due_day(p_due_day integer, p_on date)
returns integer
language sql
immutable
as $fn$
  select least(
    greatest(coalesce(p_due_day, 1), 1),
    extract(day from (date_trunc('month', p_on) + interval '1 month' - interval '1 day'))::int
  );
$fn$;

grant execute on function public.effective_due_day(integer, date) to authenticated;

-- ---------------------------------------------------------------------------
-- expected_rent, corrected for short months. Same shape as before, but the day
-- comparison now clamps: without this a tenancy due on the 31st never counted
-- February as a payable month, because no day in February is >= 31.
-- ---------------------------------------------------------------------------
create or replace function public.expected_rent(
  monthly_rent numeric,
  start_date   date,
  rent_due_day integer
)
returns numeric
language sql
stable
as $fn$
  select greatest(
    0,
    monthly_rent * greatest(
      0,
      (extract(year from current_date)::int - extract(year from start_date)::int) * 12
      + (extract(month from current_date)::int - extract(month from start_date)::int)
      + case
          when extract(day from current_date)::int
               >= public.effective_due_day(rent_due_day, current_date)
          then 1 else 0
        end
    )
  );
$fn$;

-- ---------------------------------------------------------------------------
-- Paid-through date: what a tenant's payments have bought, in time.
-- months_paid = floor(total_paid / monthly_rent) is computed by the caller,
-- because only the caller knows which payments are 'completed'.
-- ---------------------------------------------------------------------------
create or replace function public.rent_paid_through(
  p_start       date,
  p_due_day     integer,
  p_months_paid integer
)
returns date
language sql
immutable
as $fn$
  select (date_trunc('month', p_start)
          + (greatest(coalesce(p_months_paid, 0), 0) || ' months')::interval)::date
       + (public.effective_due_day(
            p_due_day,
            (date_trunc('month', p_start)
             + (greatest(coalesce(p_months_paid, 0), 0) || ' months')::interval)::date
          ) - 1);
$fn$;

grant execute on function public.rent_paid_through(date, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Provision a property together with its rentable spaces.
--
-- p_units_per_floor holds one positive integer per floor:
--   storey      -> one element per floor, e.g. {4,6,6}
--   single      -> exactly one element, the rentable-room count
--   whole_house -> forced to {1}
--
-- SECURITY INVOKER: runs as the caller, so the RLS policies from 0004 apply in
-- full. houses.landlord_id defaults to auth.uid(), and the rooms insert passes
-- owns_house() because the house is already in this transaction.
-- ---------------------------------------------------------------------------
create or replace function public.create_property_with_rooms(
  p_name            text,
  p_location        text,
  p_address         text,
  p_property_type   text,
  p_units_per_floor integer[],
  p_description     text    default null,
  p_has_utilities   boolean default false,
  p_default_rent    numeric default 0,
  p_default_deposit numeric default 0
)
returns public.houses
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  created public.houses;
  units   integer[] := p_units_per_floor;
  floors  integer;
  f       integer;
  u       integer;
begin
  if p_property_type not in ('storey', 'single', 'whole_house') then
    raise exception 'Unknown property type "%".', p_property_type
      using errcode = 'check_violation';
  end if;

  -- A whole house is one rentable space by definition; a single-storey house
  -- has one floor. Neither takes a per-floor breakdown.
  if p_property_type = 'whole_house' then
    units := array[1];
  elsif p_property_type = 'single' then
    units := array[coalesce(units[1], 0)];
  end if;

  floors := coalesce(array_length(units, 1), 0);
  if floors < 1 then
    raise exception 'Say how many rentable spaces this property has.'
      using errcode = 'check_violation';
  end if;

  for f in 1 .. floors loop
    if coalesce(units[f], 0) < 1 then
      raise exception 'Floor % needs at least one rentable space.', f
        using errcode = 'check_violation';
    end if;
  end loop;

  insert into public.houses (
    name, location, address, description, has_utilities,
    property_type, floor_count
  )
  values (
    p_name, p_location, p_address, p_description, coalesce(p_has_utilities, false),
    p_property_type, floors
  )
  returning * into created;

  -- Naming is deterministic so a later hand-added room cannot collide with the
  -- rooms_house_number_uniq index:
  --   storey      -> 101, 102 ... 201, 202 ...   floor 'Floor 1', 'Floor 2'
  --   single      -> 'Room 1', 'Room 2' ...      floor 'Ground'
  --   whole_house -> 'Whole house'               floor null
  for f in 1 .. floors loop
    for u in 1 .. units[f] loop
      insert into public.rooms (
        house_id, room_number, floor, rent_amount, deposit_amount, status
      )
      values (
        created.id,
        case p_property_type
          when 'storey' then (f * 100 + u)::text
          when 'single' then 'Room ' || u::text
          else               'Whole house'
        end,
        case p_property_type
          when 'storey' then 'Floor ' || f::text
          when 'single' then 'Ground'
          else null
        end,
        greatest(coalesce(p_default_rent, 0), 0),
        greatest(coalesce(p_default_deposit, 0), 0),
        'vacant'
      );
    end loop;
  end loop;

  -- total_rooms / occupied_rooms are maintained by rooms_sync_counts (0006),
  -- which has already fired for every row above. Re-read so the caller gets the
  -- counters rather than the zeroes the house was inserted with.
  select * into created from public.houses where id = created.id;

  return created;
end;
$fn$;

revoke all on function public.create_property_with_rooms(
  text, text, text, text, integer[], text, boolean, numeric, numeric
) from public, anon;
grant execute on function public.create_property_with_rooms(
  text, text, text, text, integer[], text, boolean, numeric, numeric
) to authenticated;

-- ---------------------------------------------------------------------------
-- assign_tenant, without p_rent_due_day and p_lease_end_date.
--
-- The old twelve-argument signature has to go rather than keep the arguments
-- and ignore them: a client still passing p_rent_due_day would silently get a
-- due day that the server discards, which is worse than a hard error at the
-- call site. Both clients are updated in the same change.
-- ---------------------------------------------------------------------------
drop function if exists public.assign_tenant(
  uuid, uuid, text, text, numeric, date, integer, text, text, text, text, date
);

create or replace function public.assign_tenant(
  p_house_id          uuid,
  p_room_id           uuid,
  p_first_name        text,
  p_last_name         text,
  p_monthly_rent      numeric,
  p_start_date        date,
  p_email             text default null,
  p_phone             text default null,
  p_national_id       text default null,
  p_emergency_contact text default null
)
returns public.tenants
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  created     public.tenants;
  room_status text;
  due_day     integer;
begin
  if p_start_date is null then
    raise exception 'A tenancy needs a start date -- it sets the rent due day.'
      using errcode = 'check_violation';
  end if;

  select status into room_status
  from public.rooms
  where id = p_room_id and house_id = p_house_id
  for update;

  if not found then
    raise exception 'That room does not exist in this property.'
      using errcode = 'no_data_found';
  end if;

  if room_status = 'occupied' then
    raise exception 'That room already has a tenant. Vacate it first.'
      using errcode = 'unique_violation';
  end if;

  -- The day the landlord handed over the room is the day rent falls due, every
  -- month, for as long as the tenancy lasts.
  due_day := extract(day from p_start_date)::int;

  insert into public.tenants (
    house_id, room_id, first_name, last_name, email, phone,
    national_id, emergency_contact, monthly_rent, rent_due_day,
    start_date, lease_end_date, status
  )
  values (
    p_house_id, p_room_id, p_first_name, p_last_name, p_email, p_phone,
    p_national_id, p_emergency_contact, p_monthly_rent, due_day,
    p_start_date, null, 'active'
  )
  returning * into created;

  -- Keep the room's headline rent in step with what was actually agreed.
  update public.rooms
  set status = 'occupied',
      rent_amount = p_monthly_rent
  where id = p_room_id;

  return created;
end;
$fn$;

revoke all on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, text, text, text, text
) from public, anon;
grant execute on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, text, text, text, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- Keep a tenant's due day honest when their start date is edited.
--
-- The tenant form no longer offers a due day, but it does let the landlord
-- correct a start date, and a plain UPDATE would leave the old derived day
-- behind. Deriving it in a trigger means every write path -- the RPC, the edit
-- form, a manual fix in the SQL editor -- lands on the same rule.
-- ---------------------------------------------------------------------------
create or replace function public.sync_rent_due_day()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  if new.start_date is not null then
    new.rent_due_day := extract(day from new.start_date)::int;
  end if;
  return new;
end;
$fn$;

drop trigger if exists tenants_sync_due_day on public.tenants;
create trigger tenants_sync_due_day
  before insert or update of start_date on public.tenants
  for each row execute function public.sync_rent_due_day();

-- ---------------------------------------------------------------------------
-- Bring existing rows onto the new rules.
--
-- Every tenant created before this migration carries whatever due day the form
-- defaulted to, usually 1. Leaving them alone would mean two billing rules
-- running side by side in one ledger, so they are re-derived from the start
-- date they were actually given.
-- ---------------------------------------------------------------------------
update public.tenants
set rent_due_day = extract(day from start_date)::int
where start_date is not null
  and rent_due_day is distinct from extract(day from start_date)::int;

-- An active tenancy has no end date; only a move-out has one.
update public.tenants
set lease_end_date = null
where status = 'active' and lease_end_date is not null;

-- Existing properties predate the type, and a plain house of rooms is the
-- honest default for them. floor_count follows the distinct floors their rooms
-- already record, where they record any.
update public.houses h
set floor_count = greatest(
  1,
  (select count(distinct r.floor) from public.rooms r
    where r.house_id = h.id and r.floor is not null)::int
)
where h.floor_count = 1;
