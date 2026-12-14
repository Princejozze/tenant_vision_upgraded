-- ===========================================================================
-- 0023_launch_core.sql   *** THE RULES THE DATABASE KEEPS ON ITS OWN ***
--
-- The app is about to take sign-ups from strangers. Until now a good number of
-- its rules lived in the clients, or nowhere. A rule only the browser checks
-- is a suggestion to anyone holding the public key and a user token, and the
-- web app and the Flutter app each had to remember every one of them. This
-- file moves them into the database, where both clients meet the same answer.
--
-- Errors raised by the new checks read '<CODE>: <plain sentence>', so either
-- client can tell a plan limit from a typo without parsing prose:
--
--   PLAN_LIMIT   the landlord's plan does not allow it ("Contact us to upgrade")
--   HAS_HISTORY  the row carries tenancies or payments, so archive, not delete
--   INVALID      the data does not add up
--   TOO_MANY     a request big enough to tie the database up
--
-- 1.  RENT DUE ON THE 29TH, 30TH OR 31ST. The due day is the day of the start
--     date (0011), but the check from 0001 only allowed 1-28, so any tenancy
--     starting on the 29th-31st failed with a constraint violation. Widened to
--     1-31. Every non-SMS place that turns the day into a date already goes
--     through effective_due_day(), which clamps it to short months
--     (expected_rent, rent_paid_through); the seed below only uses 1, 5, 10.
--
-- 2.  PLAN LIMITS THAT MEAN SOMETHING. plans.max_properties / max_rooms (0014)
--     were displayed and enforced nowhere. effective_plan() says which plan a
--     landlord may use right now -- a paid plan only while it is paid up -- and
--     triggers on houses and rooms hold every write path to it, including
--     restore_property(). create_property_with_rooms() also refuses absurd
--     sizes before inserting anything ('{100000}' used to tie the database up).
--     "Load sample data" is exempt for its own transaction.
--
-- 3.  PLANS RUN OUT. Nothing read subscription_end_date. A pg_cron job at
--     00:05 Dar es Salaam time moves lapsed paid plans back to free, and closes
--     checkout orders left pending for a day -- stamping confirmed_at so a
--     callback that turns up later is a no-op.
--
-- 4.  "DELETE PROPERTY" NO LONGER DESTROYS RECEIPTS. houses -> tenants and
--     tenants -> payments both cascade, so deleting a property silently took
--     every tenancy, payment and receipt with it. A property with history must
--     now be archived (0018). Account deletion and reset_my_data() still work.
--
-- 5.  UTILITY BILLS THAT ADD UP. Paid flags are flipped one tenant at a time
--     by set_utility_share_paid(), instead of the client writing back a whole
--     map it read earlier (two people marking two tenants paid overwrote each
--     other). Every bill is filed under the 1st of its month, its shares are
--     positive, belong to tenants of that property, and add up to the total.
--
-- 6.  PLANS ARE GRANTED BY HAND AT LAUNCH. Online payments are off; the owner
--     takes payment offline and runs admin_grant_plan() in the SQL editor,
--     which also files a completed 'manual' order so 0015's clean-up can never
--     mistake the grant for a self-service upgrade. Clients can no longer
--     insert orders at all, and no plan is purchasable online until switched
--     back on (one line, below).
--
-- 7.  NO TENANCY AT ZERO RENT. Rooms are provisioned unpriced, so the tenant
--     form pre-filled 0 and assign_tenant() took it. A running tenancy now
--     needs a rent above zero. Existing rows are left alone.
--
-- 8.  ROWS THAT POINT AT EACH OTHER AGREE. A tenant's room is in the tenant's
--     property; a payment's property and room are the tenant's; an expense's
--     property is the landlord's own.
--
-- 9.  RECEIPT NUMBERS CARRY THE PAYMENT'S DATE. record_payment() numbered by
--     the server's UTC write date; SOP section 3.2 says the payment date, in
--     Dar es Salaam. A trigger now allocates from payments.payment_date, so no
--     RPC signature changes.
--
-- 10. AVATARS CANNOT BE LISTED. The avatars read policy had no role, so the
--     public key could list the bucket and collect every user id in it. Photos
--     are still shown through their public URLs, which do not consult it.
--
-- 11. FUNCTIONS ONLY THE APP NEEDS TO CALL. Postgres grants EXECUTE to PUBLIC
--     and Supabase grants it to anon and authenticated by default, so every
--     helper and trigger function was callable over /rest/v1/rpc. The final
--     grant table is at the end of this file.
--
-- SMS functions and tables belong to 0024 and are not touched here.
--
-- Safe to run repeatedly.
-- ===========================================================================


-- ===========================================================================
-- 1. Rent due day 1-31
-- ===========================================================================
alter table public.tenants drop constraint if exists tenants_rent_due_day_check;
alter table public.tenants add constraint tenants_rent_due_day_check
  check (rent_due_day between 1 and 31);

comment on column public.tenants.rent_due_day is
  'Day of the month rent falls due: the day of start_date (tenants_sync_due_day, '
  '0011), 1-31. Never compare it to a date directly -- effective_due_day() '
  'clamps it to the length of the month, so the 31st is due on the 28th/29th '
  'in February and on the 30th in a 30-day month.';


-- ===========================================================================
-- 2. Plan limits
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Which plan a landlord may use right now.
--
-- plan_type alone is not the answer: it says what was bought, not whether it
-- is still paid for. A paid plan counts only while subscription_end_date is in
-- the future; anything else -- lapsed, never set, unknown -- is free.
--
-- SECURITY DEFINER so it can read the profile from inside triggers whatever
-- the caller can see. A signed-in caller may only ask about themselves; asked
-- about someone else it answers 'free', which tells them nothing. auth.uid()
-- is null for the service role, pg_cron and the SQL editor, which may ask
-- about anyone.
-- ---------------------------------------------------------------------------
create or replace function public.effective_plan(p_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(
    (select p.plan_type
       from public.profiles p
      where p.id = p_uid
        and p.plan_type in ('basic', 'pro', 'enterprise')
        and p.subscription_end_date > now()
        and (auth.uid() is null or auth.uid() = p_uid)),
    'free');
$fn$;

comment on function public.effective_plan(uuid) is
  'The plan a landlord may use now: profiles.plan_type if it is basic, pro or '
  'enterprise AND subscription_end_date is in the future, otherwise free. The '
  'plan limits, the SMS quotas and both clients all go by this, never by '
  'plan_type alone.';

-- ---------------------------------------------------------------------------
-- Properties.
--
-- Counted: the landlord's houses that are not archived. Checked when a house
-- is created, and when an archived one is brought back -- restore_property()
-- (0018) or a direct update -- because restoring returns its rooms to the
-- count as well.
--
-- Concurrent creates for the same landlord queue on an advisory lock, so two
-- requests cannot both read "0 of 1" and both insert.
--
-- seed_demo_data() sets tv.loading_sample_data for its own transaction only.
-- A client cannot set it: PostgREST runs each request as one transaction and
-- offers no way to call set_config() in it.
-- ---------------------------------------------------------------------------
create or replace function public.tg_houses_plan_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_plan    public.plans;
  v_houses  integer;
  v_rooms   integer;
  v_own     integer;
begin
  -- An archived house counts for nothing, and archiving only frees room.
  if new.archived_at is not null or new.landlord_id is null then
    return new;
  end if;

  -- An update that leaves an already-active house active changes no count.
  if tg_op = 'UPDATE' and old.archived_at is null then
    return new;
  end if;

  if current_setting('tv.loading_sample_data', true) = 'on' then
    return new;
  end if;

  select * into v_plan
    from public.plans
   where key = public.effective_plan(new.landlord_id);
  if not found then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('tv_plan_limits_' || new.landlord_id::text));

  if v_plan.max_properties >= 0 then
    select count(*) into v_houses
      from public.houses
     where landlord_id = new.landlord_id
       and archived_at is null
       and id <> new.id;

    if v_houses + 1 > v_plan.max_properties then
      raise exception 'PLAN_LIMIT: Your % plan allows % %. Contact us to upgrade.',
        v_plan.name, v_plan.max_properties,
        case when v_plan.max_properties = 1 then 'property' else 'properties' end
        using errcode = 'check_violation';
    end if;
  end if;

  -- Restoring brings the house's rooms back into the room count too.
  if tg_op = 'UPDATE' and v_plan.max_rooms >= 0 then
    select count(*) into v_rooms
      from public.rooms r
      join public.houses h on h.id = r.house_id
     where h.landlord_id = new.landlord_id
       and h.archived_at is null
       and h.id <> new.id;

    select count(*) into v_own from public.rooms where house_id = new.id;

    if v_rooms + v_own > v_plan.max_rooms then
      raise exception 'PLAN_LIMIT: Your % plan allows % % in total. Contact us to upgrade.',
        v_plan.name, v_plan.max_rooms,
        case when v_plan.max_rooms = 1 then 'room' else 'rooms' end
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end $fn$;

drop trigger if exists houses_plan_limit on public.houses;
create trigger houses_plan_limit
  before insert or update of archived_at on public.houses
  for each row execute function public.tg_houses_plan_limit();

-- ---------------------------------------------------------------------------
-- Rooms.
--
-- Counted: every room in the landlord's non-archived houses. Checked when a
-- room is created and when one moves into an active house from somewhere it
-- was not counted. Rooms added to an archived house are checked when that
-- house is restored, above.
--
-- An unlimited plan (-1) returns before counting, so provisioning a large
-- Enterprise block does not re-count the portfolio once per room.
-- ---------------------------------------------------------------------------
create or replace function public.tg_rooms_plan_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_landlord     uuid;
  v_archived     timestamptz;
  v_old_landlord uuid;
  v_old_archived timestamptz;
  v_plan         public.plans;
  v_rooms        integer;
begin
  if tg_op = 'UPDATE' and new.house_id is not distinct from old.house_id then
    return new;
  end if;

  if current_setting('tv.loading_sample_data', true) = 'on' then
    return new;
  end if;

  select landlord_id, archived_at into v_landlord, v_archived
    from public.houses where id = new.house_id;
  if v_landlord is null or v_archived is not null then
    return new;
  end if;

  -- Moving a room between two of the same landlord's active houses leaves
  -- the total where it was.
  if tg_op = 'UPDATE' then
    select landlord_id, archived_at into v_old_landlord, v_old_archived
      from public.houses where id = old.house_id;
    if v_old_landlord = v_landlord and v_old_archived is null then
      return new;
    end if;
  end if;

  select * into v_plan
    from public.plans
   where key = public.effective_plan(v_landlord);
  if not found or v_plan.max_rooms < 0 then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('tv_plan_limits_' || v_landlord::text));

  select count(*) into v_rooms
    from public.rooms r
    join public.houses h on h.id = r.house_id
   where h.landlord_id = v_landlord
     and h.archived_at is null
     and r.id <> new.id;

  if v_rooms + 1 > v_plan.max_rooms then
    raise exception 'PLAN_LIMIT: Your % plan allows % % in total. Contact us to upgrade.',
      v_plan.name, v_plan.max_rooms,
      case when v_plan.max_rooms = 1 then 'room' else 'rooms' end
      using errcode = 'check_violation';
  end if;

  return new;
end $fn$;

drop trigger if exists rooms_plan_limit on public.rooms;
create trigger rooms_plan_limit
  before insert or update of house_id on public.rooms
  for each row execute function public.tg_rooms_plan_limit();

-- ---------------------------------------------------------------------------
-- create_property_with_rooms(), with a ceiling.
--
-- Same signature as 0011 -- tv-data.js and supabase_house_service.dart both
-- call it. The new part is the size check, done on the array before a single
-- row is written: p_units_per_floor => '{100000}' used to insert a hundred
-- thousand rooms, one trigger round each, inside one transaction.
--
--   at most 50 floors, 200 rentable spaces on a floor, 2000 in one call.
--
-- Storey numbering (floor * 100 + unit) only works while every floor has
-- fewer than 100 units: floor 1's 101st unit would be "201", which is floor
-- 2's first, and the rooms_house_number_uniq index would refuse the call. A
-- block of several floors with one that large is numbered floor * 1000 + unit
-- instead (1001, 1002 ... 2001). Everything smaller keeps 101, 102 ... 201.
--
-- The plan limits are not repeated here; the triggers above refuse the house
-- or the first room over the line, and the whole call rolls back.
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
  total   integer := 0;
  widest  integer := 0;
  step    integer := 100;
  f       integer;
  u       integer;
begin
  if p_property_type is null or p_property_type not in ('storey', 'single', 'whole_house') then
    raise exception 'Unknown property type "%".', p_property_type
      using errcode = 'check_violation';
  end if;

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

  if floors > 50 then
    raise exception 'TOO_MANY: A property can have at most 50 floors.'
      using errcode = 'check_violation';
  end if;

  for f in 1 .. floors loop
    if coalesce(units[f], 0) < 1 then
      raise exception 'Floor % needs at least one rentable space.', f
        using errcode = 'check_violation';
    end if;
    if units[f] > 200 then
      raise exception 'TOO_MANY: Floor % can have at most 200 rentable spaces.', f
        using errcode = 'check_violation';
    end if;
    total  := total + units[f];
    widest := greatest(widest, units[f]);
  end loop;

  if total > 2000 then
    raise exception 'TOO_MANY: A property can be created with at most 2000 rentable spaces.'
      using errcode = 'check_violation';
  end if;

  if p_property_type = 'storey' and floors > 1 and widest >= 100 then
    step := 1000;
  end if;

  insert into public.houses (
    name, location, address, description, has_utilities,
    property_type, floor_count
  )
  values (
    p_name, p_location, p_address, p_description, coalesce(p_has_utilities, false),
    p_property_type, floors
  )
  returning * into created;

  --   storey      -> 101, 102 ... 201, 202 ...   floor 'Floor 1', 'Floor 2'
  --                  (1001 ... 2001 ... when a floor holds 100 or more)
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
          when 'storey' then (f * step + u)::text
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

  -- Re-read so the caller gets the counters rooms_sync_counts (0006) kept.
  select * into created from public.houses where id = created.id;

  return created;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- seed_demo_data(), exempt from the limits for its own transaction.
--
-- "Load sample data" writes three properties and seventeen rooms, which a Free
-- account (1 property, 5 rooms) could never hold. Two ways out: shrink the
-- sample to fit each plan, or let the sample through. This takes the second.
-- The sample is the tour -- several properties, overdue tenants, a vacant room
-- -- and every tool that checks the seed expects 3 / 17 / 12.
--
-- The trade-off, stated plainly: a Free account holding sample data is over
-- its limits until it is cleared. While it is, nothing new can be added (the
-- triggers still count the sample), and the sample cannot be repurposed
-- cleanly either -- it carries twelve made-up tenancies and their payment
-- history. reset_my_data() clears it; the add-property error says why.
--
-- Otherwise this is 0010's version (advisory lock against a double click,
-- user_id stamped), with two changes:
--   * payments are written without receipt numbers; payments_receipt_number
--     (section 9) allocates them from each payment's own date. The old seed
--     numbered months of history with today's date.
--   * what has been billed so far is worked out inline, with the same
--     arithmetic as expected_rent(), rather than by calling it -- expected_rent()
--     belongs to the SMS migration and its grants are not this file's to rely on.
-- ---------------------------------------------------------------------------
create or replace function public.seed_demo_data()
returns text
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  uid          uuid := auth.uid();
  mikocheni    uuid;
  kinondoni    uuid;
  tegeta       uuid;
  r            record;
  room_id_     uuid;
  tenant_id_   uuid;
  rent_        numeric;
  start_       date;
  months_      integer;
  expected_    numeric;
  covered_     numeric;
  full_months_ integer;
  remainder_   numeric;
  i            integer;
  n_rooms      integer := 0;
  n_tenants    integer := 0;
  n_payments   integer := 0;
begin
  if uid is null then
    raise exception 'seed_demo_data() must be called by a signed-in user';
  end if;

  -- Held until this transaction ends; a concurrent call blocks here rather
  -- than racing past the guard below.
  perform pg_advisory_xact_lock(hashtext('tv_seed_' || uid::text));

  if exists (select 1 from public.houses where landlord_id = uid) then
    return 'skipped: this account already has properties';
  end if;

  perform set_config('tv.loading_sample_data', 'on', true);

  insert into public.houses (landlord_id, name, location, address, description, total_rooms, has_utilities)
  values (uid, 'Mikocheni House', 'Mikocheni, Dar es Salaam', 'Plot 44, Mikocheni B', 'Seven self-contained rooms, shared courtyard.', 7, true)
  returning id into mikocheni;

  insert into public.houses (landlord_id, name, location, address, description, total_rooms, has_utilities)
  values (uid, 'Kinondoni Flats', 'Kinondoni, Dar es Salaam', 'Plot 12, Kinondoni Road', 'Two-storey block, metered water and power.', 7, false)
  returning id into kinondoni;

  insert into public.houses (landlord_id, name, location, address, description, total_rooms, has_utilities)
  values (uid, 'Tegeta Annex', 'Tegeta, Dar es Salaam', 'Plot 7, Tegeta Nyuki', 'Small annex, three rooms.', 3, false)
  returning id into tegeta;

  for r in
    select * from (values
      (mikocheni, 'B-01', 'Ground', 280000, 'occupied'),
      (mikocheni, 'B-02', 'Ground', 280000, 'occupied'),
      (mikocheni, 'B-03', 'Ground', 280000, 'occupied'),
      (mikocheni, 'B-04', 'First',  280000, 'occupied'),
      (mikocheni, 'B-05', 'First',  280000, 'occupied'),
      (mikocheni, 'B-06', 'First',  280000, 'occupied'),
      (mikocheni, 'B-07', 'First',  280000, 'vacant'),
      (kinondoni, 'A-01', 'Ground', 340000, 'occupied'),
      (kinondoni, 'A-02', 'Ground', 340000, 'occupied'),
      (kinondoni, 'A-03', 'First',  340000, 'occupied'),
      (kinondoni, 'A-04', 'First',  340000, 'occupied'),
      (kinondoni, 'A-05', 'Second', 340000, 'occupied'),
      (kinondoni, 'A-06', 'Second', 340000, 'maintenance'),
      (kinondoni, 'A-07', 'Second', 340000, 'reserved'),
      (tegeta,    'C-01', 'Ground', 195000, 'occupied'),
      (tegeta,    'C-02', 'Ground', 195000, 'vacant'),
      (tegeta,    'C-03', 'First',  195000, 'vacant')
    ) as v(house_id, room_number, floor, rent_amount, status)
  loop
    insert into public.rooms (house_id, room_number, floor, rent_amount, deposit_amount, status)
    values (r.house_id, r.room_number, r.floor, r.rent_amount, r.rent_amount, r.status);
    n_rooms := n_rooms + 1;
  end loop;

  for r in
    select * from (values
      ('Asha',   'Mwinyi',  '0754118220', mikocheni, 'B-04',  18,  1,      0::numeric),
      ('Juma',   'Kileo',   '0762441018', mikocheni, 'B-02',  15,  1, 140000::numeric),
      ('Peter',  'Massawe', '0655380177', mikocheni, 'B-01',   6,  1,      0::numeric),
      ('Grace',  'Mollel',  '0713884512', mikocheni, 'B-03',  24,  5,      0::numeric),
      ('Emanuel','Shayo',   '0784110945', mikocheni, 'B-05',   9,  1,      0::numeric),
      ('Zawadi', 'Lyimo',   '0768223410', mikocheni, 'B-06',  11, 10,      0::numeric),
      ('Neema',  'Shirima', '0715903447', kinondoni, 'A-01',  32,  1, 340000::numeric),
      ('Baraka', 'Nyoni',   '0688274552', kinondoni, 'A-02',  21,  1,      0::numeric),
      ('Halima', 'Ndosi',   '0719660813', kinondoni, 'A-03',   7,  5, 170000::numeric),
      ('Fatuma', 'Juma',    '0745009238', kinondoni, 'A-04',  14,  1,      0::numeric),
      ('Daniel', 'Mkenda',  '0692117740', kinondoni, 'A-05',   4,  1,      0::numeric),
      ('Salma',  'Kimaro',  '0773512904', tegeta,    'C-01',  13,  1,      0::numeric)
    ) as v(first_name, last_name, phone, house_id, room_number, months_ago, due_day, target_balance)
  loop
    select id into room_id_
    from public.rooms
    where house_id = r.house_id and room_number = r.room_number;

    insert into public.tenants (
      user_id, house_id, room_id, first_name, last_name, email, phone,
      monthly_rent, rent_due_day, start_date, status
    )
    values (
      uid,
      r.house_id,
      room_id_,
      r.first_name,
      r.last_name,
      lower(r.first_name || '.' || r.last_name || '@example.co.tz'),
      r.phone,
      (select rent_amount from public.rooms where id = room_id_),
      r.due_day,
      (date_trunc('month', current_date) - (r.months_ago || ' months')::interval
        + (r.due_day - 1 || ' days')::interval)::date,
      'active'
    )
    returning id, monthly_rent, start_date into tenant_id_, rent_, start_;

    n_tenants := n_tenants + 1;

    -- Months billed so far: every month since the start, plus this one once
    -- its (clamped) due day has come.
    months_ :=
        (extract(year from current_date)::int - extract(year from start_)::int) * 12
      + (extract(month from current_date)::int - extract(month from start_)::int)
      + case
          when extract(day from current_date)::int >= least(
                 r.due_day,
                 extract(day from (date_trunc('month', current_date)
                                   + interval '1 month' - interval '1 day'))::int)
          then 1 else 0
        end;
    expected_ := rent_ * greatest(months_, 0);

    -- Write payments covering everything except the intended shortfall.
    covered_     := greatest(0, expected_ - r.target_balance);
    full_months_ := floor(covered_ / rent_);
    remainder_   := covered_ - full_months_ * rent_;

    for i in 0 .. full_months_ - 1 loop
      insert into public.payments (
        tenant_id, house_id, room_id, amount, payment_type, payment_method,
        status, payment_date, notes
      )
      values (
        tenant_id_,
        r.house_id,
        room_id_,
        rent_,
        'rent',
        (array['cash', 'mpesa', 'tigopesa', 'airtelmoney', 'bank_transfer'])[1 + (i % 5)],
        'completed',
        start_ + (i || ' months')::interval,
        'Rent for ' || to_char(start_ + (i || ' months')::interval, 'Mon YYYY')
      );
      n_payments := n_payments + 1;
    end loop;

    if remainder_ > 0 then
      insert into public.payments (
        tenant_id, house_id, room_id, amount, payment_type, payment_method,
        status, payment_date, notes
      )
      values (
        tenant_id_, r.house_id, room_id_, remainder_, 'rent', 'mpesa', 'completed',
        current_date - 5, 'Part payment'
      );
      n_payments := n_payments + 1;
    end if;
  end loop;

  update public.houses h
  set total_rooms    = (select count(*) from public.rooms rm where rm.house_id = h.id),
      occupied_rooms = (select count(*) from public.rooms rm
                        where rm.house_id = h.id and rm.status = 'occupied')
  where h.landlord_id = uid;

  insert into public.utility_types (house_id, name, icon, billing_type, default_amount)
  values (mikocheni, 'Water',       'droplet', 'equalSplit',     30000),
         (mikocheni, 'Electricity', 'zap',     'customPerTenant', null);

  insert into public.expenses (landlord_id, house_id, category, amount, expense_date, notes)
  values (uid, mikocheni, 'Maintenance', 180000, current_date - 12, 'Roof repair, block B'),
         (uid, kinondoni, 'Utilities',    95000, current_date - 20, 'Shared water bill'),
         (uid, tegeta,    'Taxes',       120000, current_date - 40, 'Municipal levy');

  perform set_config('tv.loading_sample_data', 'off', true);

  return format('seeded 3 properties, %s rooms, %s tenants, %s payments',
                n_rooms, n_tenants, n_payments);
end;
$fn$;


-- ===========================================================================
-- 3. Plans run out
--
-- effective_plan() already treats a lapsed plan as free the moment it lapses,
-- so nothing waits on this job to be correct. What it does is make the stored
-- row say so, once a day, at 00:05 in Dar es Salaam (21:05 UTC; pg_cron runs
-- on UTC):
--
--   * a paid plan_type whose end date has passed -- or that never had one,
--     which effective_plan() already reads as free -- goes back to 'free' /
--     'inactive'. subscription_end_date is kept as the record of when it
--     lapsed. ('inactive' is the column's default and what 0015 resets to;
--     the column has no check constraint, and nothing else is in use.)
--
--   * a checkout order still 'pending' after 24 hours is 'cancelled' (allowed
--     by the status check from 0013) and stamped confirmed_at. Both callbacks
--     check confirmed_at before they act on an order -- azampay-callback and
--     pesapal-ipn answer "already applied" -- so a payment confirmed after the
--     order was closed changes nothing. azampay-callback still logs it in
--     gateway_callbacks; if real money did move, admin_grant_plan() is the
--     repair.
-- ===========================================================================
create or replace function public.billing_housekeeping()
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_downgraded integer;
  v_closed     integer;
begin
  update public.profiles
     set plan_type           = 'free',
         subscription_status = 'inactive',
         billing_period      = null
   where plan_type <> 'free'
     and (subscription_end_date is null or subscription_end_date <= now());
  get diagnostics v_downgraded = row_count;

  update public.subscription_orders
     set status       = 'cancelled',
         confirmed_at = now(),
         gateway_note = left(
           coalesce(gateway_note || ' | ', '')
             || 'closed unpaid: no confirmation within 24 hours', 500)
   where status = 'pending'
     and confirmed_at is null
     and created_at < now() - interval '24 hours';
  get diagnostics v_closed = row_count;

  return jsonb_build_object(
    'plans_downgraded', v_downgraded,
    'orders_closed',    v_closed,
    'ran_at',           now()
  );
end $fn$;

comment on function public.billing_housekeeping() is
  'Daily (pg_cron tv_billing_daily, 00:05 EAT): lapsed paid plans back to free; '
  'checkout orders pending for over 24 hours cancelled and stamped confirmed_at '
  'so late callbacks are no-ops. Returns what it changed.';

select cron.unschedule('tv_billing_daily') where exists (
  select 1 from cron.job where jobname = 'tv_billing_daily');

select cron.schedule('tv_billing_daily', '5 21 * * *', $cron$
  select public.billing_housekeeping();
$cron$);


-- ===========================================================================
-- 4. A property with history is archived, not deleted
--
-- Deleting a house cascades to its tenants (0001), and deleting a tenant
-- cascades to their payments (0001), so the "Delete property" button destroyed
-- every receipt ever issued there. archive_property() (0018) is the way to
-- take a property off the list; this makes it the only way once a property
-- has tenants or payments. An empty property -- rooms, no tenancies, no
-- payments -- can still be deleted.
--
-- Two deletes must still go through:
--
--   * cascades from auth.users -- account deletion, test-account clean-up.
--     A cascade reaches houses through the foreign-key trigger on auth.users,
--     so this trigger runs one level down: pg_trigger_depth() > 1. A client's
--     own DELETE always arrives at depth 1.
--
--   * reset_my_data() -- "Clear all your data" / account closure in Settings.
--     It sets tv.allow_house_delete for its own transaction, which no client
--     request can do.
--
-- To remove one by hand from the SQL editor, in a single run:
--   select set_config('tv.allow_house_delete', 'on', true);
--   delete from public.houses where id = '<house id>';
-- ===========================================================================
create or replace function public.tg_houses_guard_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;

  if current_setting('tv.allow_house_delete', true) = 'on' then
    return old;
  end if;

  if exists (select 1 from public.tenants  where house_id = old.id)
     or exists (select 1 from public.payments where house_id = old.id) then
    raise exception 'HAS_HISTORY: This property has tenants or payment records, so it can''t be deleted. Archive it instead.'
      using errcode = 'foreign_key_violation';
  end if;

  return old;
end $fn$;

drop trigger if exists houses_guard_delete on public.houses;
create trigger houses_guard_delete
  before delete on public.houses
  for each row execute function public.tg_houses_guard_delete();

-- reset_my_data(), as in 0005, plus the flag above.
create or replace function public.reset_my_data()
returns text
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  uid uuid := auth.uid();
  n   integer;
begin
  if uid is null then
    raise exception 'reset_my_data() must be called by a signed-in user';
  end if;

  perform set_config('tv.allow_house_delete', 'on', true);

  delete from public.expenses where landlord_id = uid;
  delete from public.houses   where landlord_id = uid;
  get diagnostics n = row_count;

  perform set_config('tv.allow_house_delete', 'off', true);

  return format('removed %s properties and everything under them', n);
end;
$fn$;


-- ===========================================================================
-- 5. Utility bills
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- One month, one date. Both clients send whatever the date picker held, so
-- "October" was sometimes the 1st and sometimes the 17th, and two bills for
-- the same month did not look like the same month.
--
-- Once utility_bills_type_month_uniq exists (end of this section), a second
-- bill for the same utility and month is refused here first, in words, rather
-- than by the index in SQLSTATE -- the Flutter app shows database messages as
-- they come. The index stays the backstop for two saves racing each other.
-- Until it exists (older duplicates kept it from being built) nothing is
-- enforced, which is also what keeps the backfill below from tripping over
-- rows it has itself just moved to the 1st.
-- ---------------------------------------------------------------------------
create or replace function public.tg_utility_bills_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.month is not null then
    new.month := date_trunc('month', new.month)::date;
  end if;

  if new.utility_type_id is not null
     and to_regclass('public.utility_bills_type_month_uniq') is not null then
    if exists (
      select 1 from public.utility_bills b
       where b.utility_type_id = new.utility_type_id
         and b.month = new.month
         and b.id <> new.id
    ) then
      raise exception 'INVALID: % for % has already been raised. Open that bill instead of raising another.',
        new.utility_type_name, to_char(new.month, 'FMMonth YYYY')
        using errcode = 'unique_violation';
    end if;
  end if;

  return new;
end $fn$;

drop trigger if exists utility_bills_month on public.utility_bills;
create trigger utility_bills_month
  before insert or update of month, utility_type_id on public.utility_bills
  for each row execute function public.tg_utility_bills_month();

update public.utility_bills
   set month = date_trunc('month', month)::date
 where month <> date_trunc('month', month)::date;

-- ---------------------------------------------------------------------------
-- The shares have to be a real split of the bill.
--
--   * at least one share, every share a number above zero with at most two
--     decimals (numbers sent as numeric strings are stored as numbers --
--     the Flutter model reads them as num and would throw on a string);
--   * every key is a tenant of the bill's property (a vacated tenant still
--     is; they keep their house);
--   * the shares add up to total_amount exactly -- not to within a shilling;
--   * utility_type_id, when set, is one of the same property's types.
--
-- Fires only when the shares, the total, the property or the type are written.
-- Marking a share paid writes tenant_paid_status alone, and must never be
-- refused because of an old bill that predates these rules. Cascades (a type
-- deleted, nulling utility_type_id) pass straight through.
-- ---------------------------------------------------------------------------
create or replace function public.tg_utility_bills_check_shares()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_full  boolean;
  k       text;
  v       jsonb;
  amt     numeric;
  v_sum   numeric := 0;
  v_clean jsonb := '{}'::jsonb;
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_full := true;
  else
    v_full := new.tenant_amounts is distinct from old.tenant_amounts
           or new.total_amount   is distinct from old.total_amount
           or new.house_id       is distinct from old.house_id;
  end if;

  if new.utility_type_id is not null then
    if tg_op = 'INSERT' or v_full
       or new.utility_type_id is distinct from old.utility_type_id then
      if not exists (
        select 1 from public.utility_types ut
         where ut.id = new.utility_type_id and ut.house_id = new.house_id
      ) then
        raise exception 'INVALID: That utility type belongs to a different property.'
          using errcode = 'check_violation';
      end if;
    end if;
  end if;

  if not v_full then
    return new;
  end if;

  if new.tenant_amounts is null
     or jsonb_typeof(new.tenant_amounts) <> 'object'
     or new.tenant_amounts = '{}'::jsonb then
    raise exception 'INVALID: A bill needs at least one tenant''s share.'
      using errcode = 'check_violation';
  end if;

  for k, v in select e.key, e.value from jsonb_each(new.tenant_amounts) e loop
    if k !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'INVALID: Every share must belong to a tenant of this property.'
        using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.tenants t
       where t.id = k::uuid and t.house_id = new.house_id
    ) then
      raise exception 'INVALID: Every share must belong to a tenant of this property.'
        using errcode = 'check_violation';
    end if;

    if jsonb_typeof(v) = 'number' then
      amt := (v #>> '{}')::numeric;
    elsif jsonb_typeof(v) = 'string'
          and btrim(v #>> '{}') ~ '^[0-9]+(\.[0-9]+)?$' then
      amt := btrim(v #>> '{}')::numeric;
    else
      raise exception 'INVALID: Every share must be an amount in shillings.'
        using errcode = 'check_violation';
    end if;

    if amt <= 0 then
      raise exception 'INVALID: Every share must be more than 0.'
        using errcode = 'check_violation';
    end if;
    if amt <> round(amt, 2) then
      raise exception 'INVALID: A share can have at most two decimal places.'
        using errcode = 'check_violation';
    end if;

    v_sum   := v_sum + amt;
    v_clean := v_clean || jsonb_build_object(k, amt);
  end loop;

  if v_sum <> new.total_amount then
    raise exception 'INVALID: The shares add up to TZS % but the bill is TZS %. They must match exactly.',
      rtrim(rtrim(to_char(v_sum, 'FM999,999,999,990.00'), '0'), '.'),
      rtrim(rtrim(to_char(new.total_amount, 'FM999,999,999,990.00'), '0'), '.')
      using errcode = 'check_violation';
  end if;

  new.tenant_amounts := v_clean;
  return new;
end $fn$;

drop trigger if exists utility_bills_check_shares on public.utility_bills;
create trigger utility_bills_check_shares
  before insert or update of tenant_amounts, total_amount, house_id, utility_type_id
  on public.utility_bills
  for each row execute function public.tg_utility_bills_check_shares();

-- ---------------------------------------------------------------------------
-- Mark one tenant's share paid or unpaid.
--
-- utilities.js and supabase_utility_service.dart both read the bill, flip a
-- flag in their copy of the whole tenant_paid_status map, and write the map
-- back. Two people marking two different tenants paid at the same time each
-- wrote back a map with only their own change in it, and the second save
-- erased the first.
--
-- This changes one key, with jsonb_set, inside the UPDATE itself -- so it is
-- applied to whatever the row holds at that moment, not to a stale copy.
-- SECURITY INVOKER: the utility_bills_owner policy (0004) decides whose bill
-- it is; the explicit check only gives a better message.
-- ---------------------------------------------------------------------------
create or replace function public.set_utility_share_paid(
  p_bill_id   uuid,
  p_tenant_id uuid,
  p_paid      boolean
)
returns public.utility_bills
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  v_bill public.utility_bills;
begin
  select * into v_bill
    from public.utility_bills
   where id = p_bill_id
   for update;

  if not found or not public.owns_house(v_bill.house_id) then
    raise exception 'INVALID: That bill is not yours, or no longer exists.'
      using errcode = 'no_data_found';
  end if;

  if p_tenant_id is null
     or not (coalesce(v_bill.tenant_amounts, '{}'::jsonb) ? p_tenant_id::text) then
    raise exception 'INVALID: That tenant has no share in this bill.'
      using errcode = 'check_violation';
  end if;

  update public.utility_bills
     set tenant_paid_status = jsonb_set(
           case when jsonb_typeof(tenant_paid_status) = 'object'
                then tenant_paid_status else '{}'::jsonb end,
           array[p_tenant_id::text],
           to_jsonb(coalesce(p_paid, false)),
           true)
   where id = p_bill_id
   returning * into v_bill;

  return v_bill;
end $fn$;

comment on function public.set_utility_share_paid(uuid, uuid, boolean) is
  'Sets ONE tenant''s paid flag on a utility bill, atomically, leaving every '
  'other flag as the database holds it. Use instead of writing '
  'tenant_paid_status from a client-side copy.';

-- ---------------------------------------------------------------------------
-- One bill per utility type per month -- if the data already allows it. A
-- second "Water, October" is almost always a double-click, but bills already
-- written are not this migration's to delete, so if duplicates exist the index
-- waits and the migration says so.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1
      from public.utility_bills
     where utility_type_id is not null
     group by utility_type_id, month
    having count(*) > 1
  ) then
    raise notice 'utility_bills: more than one bill for the same utility type and month '
                 'already exists, so utility_bills_type_month_uniq was NOT created. '
                 'Merge or delete the duplicates, then re-run 0023.';
  else
    create unique index if not exists utility_bills_type_month_uniq
      on public.utility_bills (utility_type_id, month)
      where utility_type_id is not null;
  end if;
end $$;


-- ===========================================================================
-- 6. Subscription orders and manual plan grants
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Clients read their orders and never write them. Both checkout functions
-- insert with the service role, and both callbacks update with it. The insert
-- policy from 0013 let a signed-in user file orders of their own, at any price
-- and even marked 'completed' -- nothing would have granted a plan for one,
-- but they would sit in the one table that records money, looking like sales.
-- ---------------------------------------------------------------------------
drop policy if exists subscription_orders_insert_own on public.subscription_orders;

revoke all on public.subscription_orders from anon, authenticated;
grant select on public.subscription_orders to authenticated;

alter table public.subscription_orders drop constraint if exists subscription_orders_provider_chk;
alter table public.subscription_orders add constraint subscription_orders_provider_chk
  check (provider in ('pesapal', 'azampay', 'manual'));

comment on column public.subscription_orders.provider is
  'Which gateway handled this order: pesapal or azampay -- or manual, for a plan '
  'granted by hand with admin_grant_plan() after an offline payment.';

comment on column public.subscription_orders.confirmed_at is
  'When this order was settled: verified with the gateway, granted by hand '
  '(provider manual), or closed unpaid after 24 hours by billing_housekeeping(). '
  'Null while still open. Every callback checks it first, so once it is set a '
  'late callback changes nothing.';

comment on column public.profiles.plan_type is
  'The plan bought. Written only by the payment callbacks (service role), '
  'admin_grant_plan() and billing_housekeeping() -- clients have no UPDATE '
  'grant on it (0015). What a landlord may USE is effective_plan(): this plan '
  'only while subscription_end_date is in the future.';

-- ---------------------------------------------------------------------------
-- Granting a plan by hand. Run in the SQL editor after an offline payment:
--
--   select public.admin_grant_plan('landlord@example.com', 'basic', 1);
--   select public.admin_grant_plan('landlord@example.com', 'pro', 12, 'M-Pesa QX12AB34');
--
-- Extends from whichever is later: now, or a paid plan that has not run out --
-- the same rule, and the same Dar es Salaam calendar, as the gateway path
-- (confirm_subscription_order, 0025), so paying early never shortens what was
-- already paid for. Twelve months (or any multiple) is filed as yearly.
--
-- It files a completed order with provider 'manual' as it goes. 0015 put every
-- paid plan with no completed order back on free; with the order on record, a
-- re-run of 0015 can never mistake a manual grant for the self-upgrade hole it
-- closed. The amount is the list price from public.plans, for the record.
--
-- Not callable over the API by anyone, the service role included.
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_plan(
  p_email  text,
  p_plan   text,
  p_months integer,
  p_note   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_plan    public.plans;
  v_uid     uuid;
  v_email   text;
  v_profile public.profiles;
  v_from    timestamptz;
  v_until   timestamptz;
  v_period  text;
  v_amount  numeric;
  v_ref     text;
  v_order   uuid;
begin
  if p_email is null or btrim(p_email) = '' then
    raise exception 'INVALID: Give the email address the landlord signs in with.';
  end if;

  select * into v_plan from public.plans where key = lower(btrim(coalesce(p_plan, '')));
  if not found or v_plan.key = 'free' then
    raise exception 'INVALID: "%" is not a plan that can be granted. Use basic, pro or enterprise.', p_plan;
  end if;

  if p_months is null or p_months < 1 or p_months > 60 then
    raise exception 'INVALID: Months must be between 1 and 60.';
  end if;

  select u.id, u.email into v_uid, v_email
    from auth.users u
   where lower(u.email) = lower(btrim(p_email))
   limit 1;

  if v_uid is null then
    select p.id, p.email into v_uid, v_email
      from public.profiles p
     where lower(p.email) = lower(btrim(p_email))
     limit 1;
  end if;

  if v_uid is null then
    raise exception 'INVALID: No account signs in with %.', p_email;
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception 'INVALID: % has an account but no profile row.', p_email;
  end if;

  v_from := case
              when v_profile.plan_type in ('basic', 'pro', 'enterprise')
                   and v_profile.subscription_end_date > now()
              then v_profile.subscription_end_date
              else now()
            end;
  -- Months are counted on the landlord's calendar, as confirm_subscription_order
  -- (0025) counts them: a month from 31 January is 28 February in Dar es
  -- Salaam, whatever the date happens to be in UTC at that hour.
  v_until  := ((v_from at time zone 'Africa/Dar_es_Salaam')
               + make_interval(months => p_months))
              at time zone 'Africa/Dar_es_Salaam';
  v_period := case when p_months % 12 = 0 then 'yearly' else 'monthly' end;
  v_amount := case
                when v_period = 'yearly' then v_plan.price_yearly * (p_months / 12)
                else v_plan.price_monthly * p_months
              end;
  v_ref := 'MANUAL-'
        || to_char(now() at time zone 'Africa/Dar_es_Salaam', 'YYYYMMDD-HH24MISS')
        || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8);

  insert into public.subscription_orders (
    user_id, plan_type, billing_period, amount, merchant_reference,
    status, provider, environment, confirmed_at, gateway_note
  )
  values (
    v_uid, v_plan.key, v_period, v_amount, v_ref,
    'completed', 'manual', 'live', now(),
    left(coalesce(nullif(btrim(p_note), ''), 'granted by hand'), 500)
  )
  returning id into v_order;

  update public.profiles
     set plan_type             = v_plan.key,
         subscription_status   = 'active',
         billing_period        = v_period,
         subscription_end_date = v_until
   where id = v_uid;

  return jsonb_build_object(
    'user_id',            v_uid,
    'email',              v_email,
    'plan',               v_plan.key,
    'months',             p_months,
    'from',               v_from,
    'until',              v_until,
    'order_id',           v_order,
    'merchant_reference', v_ref,
    'amount',             v_amount
  );
end $fn$;

comment on function public.admin_grant_plan(text, text, integer, text) is
  'SQL editor only. Grants basic/pro/enterprise for p_months to the account '
  'that signs in with p_email, extending a plan that has not run out, and files '
  'a completed manual order as the record. Returns a summary.';

-- ---------------------------------------------------------------------------
-- Nothing is for sale online at launch. Both checkout functions refuse a plan
-- whose is_purchasable is false, so this is the off switch for card and
-- mobile-money checkout until AzamPay goes live. To sell online again, one
-- line in the SQL editor:
--
--   update public.plans set is_purchasable = true where key in ('basic', 'pro', 'enterprise');
--
-- (Re-running this migration switches them off again.)
-- ---------------------------------------------------------------------------
update public.plans
   set is_purchasable = false,
       updated_at     = now()
 where key <> 'free'
   and is_purchasable;


-- ===========================================================================
-- 7. A running tenancy has a rent
--
-- Rent is agreed per tenancy and rooms are provisioned unpriced, so the
-- assign form arrived pre-filled with the room's 0 and assign_tenant() wrote
-- it. A tenancy at zero accrues nothing, is never overdue and texts the
-- tenant "rent is TZS 0". Checked when a tenancy is created, when its rent is
-- changed, and when an ended one is made current again. A vacated or evicted
-- row is history and keeps whatever it had; so does any existing row whose
-- rent is not being touched.
-- ===========================================================================
create or replace function public.tg_tenants_rent_positive()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  if new.status in ('vacated', 'evicted') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.monthly_rent is not distinct from old.monthly_rent
     and old.status not in ('vacated', 'evicted') then
    return new;
  end if;

  if coalesce(new.monthly_rent, 0) <= 0 then
    raise exception 'INVALID: Monthly rent must be more than 0.'
      using errcode = 'check_violation';
  end if;

  return new;
end $fn$;

drop trigger if exists tenants_rent_positive on public.tenants;
create trigger tenants_rent_positive
  before insert or update of monthly_rent, status on public.tenants
  for each row execute function public.tg_tenants_rent_positive();


-- ===========================================================================
-- 8. Rows that point at each other agree
--
-- RLS (0004) proves a row is yours. It does not prove that the rows it points
-- at belong together: a tenant could name a room in another of your
-- properties, and a payment -- policed through its tenant -- could name ANY
-- house id, including another landlord's, where it would count against the
-- delete guard above. Each check below runs only when the columns it is about
-- are written, and lets foreign-key cascades (which only ever null a column)
-- through, so existing rows and the Flutter app's full-row updates are not
-- re-judged.
-- ===========================================================================

-- A tenant's room is in the tenant's property.
create or replace function public.tg_tenants_room_in_house()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_house uuid;
begin
  if pg_trigger_depth() > 1 or new.room_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.room_id  is not distinct from old.room_id
     and new.house_id is not distinct from old.house_id then
    return new;
  end if;

  select house_id into v_house from public.rooms where id = new.room_id;

  if v_house is distinct from new.house_id then
    raise exception 'INVALID: That room is not in this property.'
      using errcode = 'check_violation';
  end if;

  return new;
end $fn$;

drop trigger if exists tenants_room_in_house on public.tenants;
create trigger tenants_room_in_house
  before insert or update of house_id, room_id on public.tenants
  for each row execute function public.tg_tenants_room_in_house();

-- A payment's property and room are its tenant's.
--
-- A new payment for a tenant who has a room is simply stamped with that room
-- and its property -- what record_payment() and the seed send anyway. A tenant
-- who has moved out has no room, so a payment for them (arrears settled later)
-- keeps the property it names, defaulting to the tenant's own, provided it is
-- one of the same landlord's; a room it names must be in that property. Edits
-- are checked the same way, without overwriting history.
create or replace function public.tg_payments_match_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_found        boolean := false;
  v_tenant_house uuid;
  v_tenant_room  uuid;
  v_landlord     uuid;
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.tenant_id is not distinct from old.tenant_id
     and new.house_id  is not distinct from old.house_id
     and new.room_id   is not distinct from old.room_id then
    return new;
  end if;

  if new.tenant_id is not null then
    select t.house_id, t.room_id, h.landlord_id
      into v_tenant_house, v_tenant_room, v_landlord
      from public.tenants t
      left join public.houses h on h.id = t.house_id
     where t.id = new.tenant_id;
    v_found := found;
  end if;

  if v_found and tg_op = 'INSERT' then
    if v_tenant_room is not null then
      new.house_id := v_tenant_house;
      new.room_id  := v_tenant_room;
      return new;
    end if;
    if new.house_id is null then
      new.house_id := v_tenant_house;
    end if;
  end if;

  if v_found and new.house_id is not null then
    if not exists (
      select 1 from public.houses h
       where h.id = new.house_id and h.landlord_id = v_landlord
    ) then
      raise exception 'INVALID: That property is not one of yours.'
        using errcode = 'check_violation';
    end if;
  end if;

  if new.room_id is not null then
    if not exists (
      select 1 from public.rooms r
       where r.id = new.room_id and r.house_id = new.house_id
    ) then
      raise exception 'INVALID: That room is not in this property.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end $fn$;

drop trigger if exists payments_match_tenant on public.payments;
create trigger payments_match_tenant
  before insert or update of tenant_id, house_id, room_id on public.payments
  for each row execute function public.tg_payments_match_tenant();

-- An expense's property is the landlord's own.
create or replace function public.tg_expenses_house_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if pg_trigger_depth() > 1 or new.house_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.house_id    is not distinct from old.house_id
     and new.landlord_id is not distinct from old.landlord_id then
    return new;
  end if;

  if not exists (
    select 1 from public.houses h
     where h.id = new.house_id and h.landlord_id = new.landlord_id
  ) then
    raise exception 'INVALID: That property is not one of yours.'
      using errcode = 'check_violation';
  end if;

  return new;
end $fn$;

drop trigger if exists expenses_house_owner on public.expenses;
create trigger expenses_house_owner
  before insert or update of house_id, landlord_id on public.expenses
  for each row execute function public.tg_expenses_house_owner();


-- ===========================================================================
-- 9. Receipt numbers carry the payment's date, in Dar es Salaam
--
-- SOP payment procedures section 3.2: REC-YYYYMMDD-XXXX, where YYYYMMDD is the
-- date of the PAYMENT. record_payment() called next_receipt_number(), which
-- used current_date -- the server's UTC date of the write. A payment taken at
-- 01:30 in Dar es Salaam was numbered with yesterday, and one back-dated a
-- week was numbered with today.
--
-- The number is now allocated by a trigger, from payment_date converted to
-- Africa/Dar_es_Salaam, for every completed payment that arrives without one --
-- record_payment(), the seed, and any direct insert. A number a writer did
-- supply is kept (the global unique index still guards it). The trigger is
-- SECURITY DEFINER, which is also what lets section 11 take
-- next_receipt_number() away from the client roles: it is no longer called
-- in a client's own context.
-- ===========================================================================
create or replace function public.tg_payments_receipt_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.receipt_number is null and new.status = 'completed' then
    new.receipt_number := public.next_receipt_number(
      (coalesce(new.payment_date, now()) at time zone 'Africa/Dar_es_Salaam')::date);
  end if;
  return new;
end $fn$;

drop trigger if exists payments_receipt_number on public.payments;
create trigger payments_receipt_number
  before insert or update of status on public.payments
  for each row execute function public.tg_payments_receipt_number();

-- The no-argument form, for anyone still calling it from the SQL editor: today
-- in Dar es Salaam, not today in UTC.
create or replace function public.next_receipt_number()
returns text
language sql
security definer
set search_path = public
as $fn$
  select public.next_receipt_number((now() at time zone 'Africa/Dar_es_Salaam')::date);
$fn$;

-- record_payment(), signature unchanged from 0007. The receipt number is left
-- to payments_receipt_number above.
create or replace function public.record_payment(
  p_tenant_id      uuid,
  p_amount         numeric,
  p_payment_method text default 'cash',
  p_payment_type   text default 'rent',
  p_reference      text default null,
  p_notes          text default null,
  p_payment_date   timestamptz default now()
)
returns public.payments
language plpgsql
security invoker
set search_path = public
as $fn$
declare
  created public.payments;
  t       public.tenants;
begin
  select * into t from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'That tenant no longer exists.' using errcode = 'no_data_found';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount greater than zero.' using errcode = 'check_violation';
  end if;

  insert into public.payments (
    tenant_id, house_id, room_id, amount, currency,
    payment_type, payment_method, status,
    reference, notes, payment_date
  )
  values (
    p_tenant_id, t.house_id, t.room_id, p_amount, 'TZS',
    p_payment_type, p_payment_method, 'completed',
    p_reference, p_notes, coalesce(p_payment_date, now())
  )
  returning * into created;

  return created;
end;
$fn$;


-- ===========================================================================
-- 10. Avatars: shown to anyone, listed by no one
--
-- 0009's avatars_public_read had no TO clause, so it applied to every role,
-- anon included -- and SELECT on storage.objects is also what the list
-- endpoint uses. Anyone with the public key could list the bucket, and every
-- object name starts with its owner's user id.
--
-- Displaying an avatar never needed the policy: the bucket is public, and
-- both apps show avatars through getPublicUrl(), which the storage server
-- answers without consulting RLS. What does need SELECT is the owner's own
-- upsert and remove (Storage checks the existing object before overwriting or
-- deleting it), so the owner keeps read access to their own folder.
-- ===========================================================================
drop policy if exists avatars_public_read on storage.objects;
drop policy if exists avatars_owner_read on storage.objects;
create policy avatars_owner_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );


-- ===========================================================================
-- 11. Who may call what
--
-- Postgres grants EXECUTE on a new function to PUBLIC, and Supabase's default
-- privileges grant it to anon, authenticated and service_role as well -- so
-- revoking from PUBLIC alone changes nothing for the API roles. Every non-SMS
-- function is settled explicitly below. Trigger functions fire without the
-- caller holding EXECUTE, so they need no client grant at all.
--
-- Final state (anon: nothing, on every function listed; service_role: the
-- Supabase default, untouched, unless the row says otherwise):
--
--   function                                    authenticated  why
--   ------------------------------------------  -------------  ----------------------------------
--   create_property_with_rooms(9 args)          yes            client RPC (web, Flutter)
--   assign_tenant(10 args)                      yes            client RPC (web, Flutter)
--   vacate_tenant(uuid)                         yes            client RPC (web, Flutter)
--   record_payment(7 args)                      yes            client RPC (web, Flutter)
--   seed_demo_data()                            yes            client RPC (web)
--   reset_my_data()                             yes            client RPC (web)
--   archive_property(uuid, text)                yes            client RPC (Flutter, web)
--   restore_property(uuid)                      yes            client RPC (Flutter, web)
--   set_utility_share_paid(uuid, uuid, boolean) yes            client RPC (new)
--   effective_plan(uuid)                        yes            contract; service_role too
--   owns_house(uuid)                            yes            every RLS policy calls it as the user
--   effective_due_day(integer, date)            yes            pure arithmetic; expected_rent() runs
--                                                              it in the caller's own context
--   rent_paid_through(date, integer, integer)   yes            pure arithmetic, no table access
--   next_receipt_number() / (date)              no             only payments_receipt_number allocates
--   set_updated_at(), handle_new_user(),        no             trigger functions
--     sync_house_room_counts(), sync_rent_due_day(),
--     tg_houses_plan_limit(), tg_rooms_plan_limit(),
--     tg_houses_guard_delete(), tg_tenants_rent_positive(),
--     tg_tenants_room_in_house(), tg_payments_match_tenant(),
--     tg_payments_receipt_number(), tg_expenses_house_owner(),
--     tg_utility_bills_month(), tg_utility_bills_check_shares()
--   billing_housekeeping()                      no             pg_cron only; service_role: no
--   admin_grant_plan(4 args)                    no             SQL editor only; service_role: no
--
-- SMS functions (queue_sms, render_sms, normalise_msisdn, default_sms_body,
-- seed_sms_defaults, kick_sms_dispatch, sweep_rent_sms, expected_rent,
-- tg_seed_sms_for_new_profile, tg_sms_*) are 0024's to settle.
-- ===========================================================================

-- Client RPCs.
revoke all on function public.create_property_with_rooms(
  text, text, text, text, integer[], text, boolean, numeric, numeric
) from public, anon;
grant execute on function public.create_property_with_rooms(
  text, text, text, text, integer[], text, boolean, numeric, numeric
) to authenticated;

revoke all on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, text, text, text, text
) from public, anon;
grant execute on function public.assign_tenant(
  uuid, uuid, text, text, numeric, date, text, text, text, text
) to authenticated;

revoke all on function public.vacate_tenant(uuid) from public, anon;
grant execute on function public.vacate_tenant(uuid) to authenticated;

revoke all on function public.record_payment(uuid, numeric, text, text, text, text, timestamptz)
  from public, anon;
grant execute on function public.record_payment(uuid, numeric, text, text, text, text, timestamptz)
  to authenticated;

revoke all on function public.seed_demo_data() from public, anon;
grant execute on function public.seed_demo_data() to authenticated;

revoke all on function public.reset_my_data() from public, anon;
grant execute on function public.reset_my_data() to authenticated;

revoke all on function public.archive_property(uuid, text) from public, anon;
grant execute on function public.archive_property(uuid, text) to authenticated;

revoke all on function public.restore_property(uuid) from public, anon;
grant execute on function public.restore_property(uuid) to authenticated;

revoke all on function public.set_utility_share_paid(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_utility_share_paid(uuid, uuid, boolean) to authenticated;

-- Helpers a signed-in context needs.
revoke all on function public.effective_plan(uuid) from public, anon;
grant execute on function public.effective_plan(uuid) to authenticated, service_role;

revoke all on function public.owns_house(uuid) from public, anon;
grant execute on function public.owns_house(uuid) to authenticated;

revoke all on function public.effective_due_day(integer, date) from public, anon;
grant execute on function public.effective_due_day(integer, date) to authenticated;

revoke all on function public.rent_paid_through(date, integer, integer) from public, anon;
grant execute on function public.rent_paid_through(date, integer, integer) to authenticated;

-- Internal: the receipt allocator.
revoke all on function public.next_receipt_number()     from public, anon, authenticated;
revoke all on function public.next_receipt_number(date) from public, anon, authenticated;

-- Trigger functions.
revoke all on function public.set_updated_at()                   from public, anon, authenticated;
revoke all on function public.handle_new_user()                  from public, anon, authenticated;
revoke all on function public.sync_house_room_counts()           from public, anon, authenticated;
revoke all on function public.sync_rent_due_day()                from public, anon, authenticated;
revoke all on function public.tg_houses_plan_limit()             from public, anon, authenticated;
revoke all on function public.tg_rooms_plan_limit()              from public, anon, authenticated;
revoke all on function public.tg_houses_guard_delete()           from public, anon, authenticated;
revoke all on function public.tg_tenants_rent_positive()         from public, anon, authenticated;
revoke all on function public.tg_tenants_room_in_house()         from public, anon, authenticated;
revoke all on function public.tg_payments_match_tenant()         from public, anon, authenticated;
revoke all on function public.tg_payments_receipt_number()       from public, anon, authenticated;
revoke all on function public.tg_expenses_house_owner()          from public, anon, authenticated;
revoke all on function public.tg_utility_bills_month()           from public, anon, authenticated;
revoke all on function public.tg_utility_bills_check_shares()    from public, anon, authenticated;

-- Operator-only.
revoke all on function public.billing_housekeeping() from public, anon, authenticated, service_role;
revoke all on function public.admin_grant_plan(text, text, integer, text)
  from public, anon, authenticated, service_role;
