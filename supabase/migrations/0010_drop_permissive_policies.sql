-- ===========================================================================
-- 0010_drop_permissive_policies.sql   *** SECURITY FIX ***
--
-- Migration 0004 enabled row level security and added owner-scoped policies,
-- and the verification script confirmed the anonymous key could no longer read
-- anything. That check passed for the wrong reason.
--
-- The project already had these policies, created by the original ad-hoc
-- schema migration that was never checked in:
--
--     Allow anon all on houses            ALL  to anon           using (true)
--     Allow authenticated all on houses   ALL  to authenticated  using (true)
--     ... and the same pair on rooms, tenants, payments, utilities.
--
-- PostgreSQL combines permissive policies with OR. So the real rule on houses
-- was:
--
--     true OR (landlord_id = auth.uid())     -- i.e. always true
--
-- The anon key still came back 401 only because 0004 also revoked its table
-- privileges, and a missing GRANT is checked before any policy. That masked the
-- problem completely: the anon test passed while every SIGNED-IN user could
-- still read and write every other landlord's properties, tenants and payments.
--
-- It surfaced when a brand-new account was found already "owning" three houses
-- it had never created — they belonged to a different test account.
--
-- Dropping the permissive pairs leaves only the owner-scoped policies from
-- 0004, which is what was intended all along.
--
-- `utilities` is the orphaned legacy table: it gets no replacement policy, so
-- after this it is sealed to everyone, which is correct — nothing reads it.
-- ===========================================================================

do $$
declare
  pol record;
  dropped int := 0;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and (qual = 'true' or with_check = 'true')
      -- Only the blanket ones. A policy that is genuinely unconditional for a
      -- good reason would not be named like these.
      and policyname like 'Allow %'
  loop
    execute format('drop policy if exists %I on %I.%I',
                   pol.policyname, pol.schemaname, pol.tablename);
    dropped := dropped + 1;
    raise notice 'dropped % on %', pol.policyname, pol.tablename;
  end loop;

  raise notice '% permissive policies removed', dropped;
end $$;

-- Fail loudly if any survive, so this cannot silently half-apply.
do $$
declare
  remaining int;
begin
  select count(*) into remaining
  from pg_policies
  where schemaname = 'public'
    and (qual = 'true' or with_check = 'true');

  if remaining > 0 then
    raise exception 'still % unconditional policies in public schema', remaining;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- While here: make seed_demo_data safe against a double-click.
--
-- Its "have you already got properties?" guard is checked and acted on in two
-- steps, so two calls arriving together both saw an empty account and both
-- seeded — producing six properties, thirty-four rooms and every tenant twice.
-- A transaction-level advisory lock keyed on the user serialises them, so the
-- second call waits and then correctly reports that it skipped.
-- ---------------------------------------------------------------------------
create or replace function public.seed_demo_data()
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid            uuid := auth.uid();
  mikocheni      uuid;
  kinondoni      uuid;
  tegeta         uuid;
  r              record;
  room_id_       uuid;
  tenant_id_     uuid;
  expected_      numeric;
  covered_       numeric;
  full_months_   integer;
  remainder_     numeric;
  i              integer;
  n_rooms        integer := 0;
  n_tenants      integer := 0;
  n_payments     integer := 0;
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
    returning id into tenant_id_;

    n_tenants := n_tenants + 1;

    select public.expected_rent(t.monthly_rent, t.start_date, t.rent_due_day)
      into expected_
    from public.tenants t where t.id = tenant_id_;

    covered_     := greatest(0, expected_ - r.target_balance);
    full_months_ := floor(covered_ / (select monthly_rent from public.tenants where id = tenant_id_));
    remainder_   := covered_ - full_months_ * (select monthly_rent from public.tenants where id = tenant_id_);

    for i in 0 .. full_months_ - 1 loop
      insert into public.payments (
        tenant_id, house_id, room_id, amount, payment_type, payment_method,
        status, payment_date, receipt_number, notes
      )
      values (
        tenant_id_,
        r.house_id,
        room_id_,
        (select monthly_rent from public.tenants where id = tenant_id_),
        'rent',
        (array['cash', 'mpesa', 'tigopesa', 'airtelmoney', 'bank_transfer'])[1 + (i % 5)],
        'completed',
        ((select start_date from public.tenants where id = tenant_id_) + (i || ' months')::interval),
        public.next_receipt_number(),
        'Rent for ' || to_char(
          ((select start_date from public.tenants where id = tenant_id_) + (i || ' months')::interval),
          'Mon YYYY')
      );
      n_payments := n_payments + 1;
    end loop;

    if remainder_ > 0 then
      insert into public.payments (
        tenant_id, house_id, room_id, amount, payment_type, payment_method,
        status, payment_date, receipt_number, notes
      )
      values (
        tenant_id_, r.house_id, room_id_, remainder_, 'rent', 'mpesa', 'completed',
        current_date - 5, public.next_receipt_number(), 'Part payment'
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

  return format('seeded 3 properties, %s rooms, %s tenants, %s payments',
                n_rooms, n_tenants, n_payments);
end;
$$;

revoke all on function public.seed_demo_data() from public, anon;
grant execute on function public.seed_demo_data() to authenticated;
