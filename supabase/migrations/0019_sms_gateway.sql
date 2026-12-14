-- ===========================================================================
-- 0019_sms_gateway.sql
--
-- Real SMS, through Mmoja Africa, replacing the `sms:` URL hand-off.
--
-- The old reminders opened the landlord's own messaging app with the text
-- pre-filled. That costs nothing and works, but it only works while the
-- landlord is holding their phone — which is exactly the wrong property for
-- "tell every tenant whose rent falls due today". Rent falls due whether or
-- not anyone opens the app.
--
-- Everything here is a QUEUE. Manual sends, the daily sweep, and the triggers
-- for payment-received and welcome all write the same kind of row; one
-- dispatcher drains it. That means the gateway password lives in exactly one
-- place, every message is logged before it is attempted, and a failed send is
-- a row to retry rather than a lost intention.
-- ===========================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 1. Templates the landlord can edit
--
-- Kinds are fixed (the app has to know which to fire when), the wording is not.
-- A landlord in Mwanza writing to tenants in Kiswahili should not be stuck with
-- English written by whoever built this.
-- ---------------------------------------------------------------------------
create table if not exists public.sms_templates (
  id          uuid primary key default gen_random_uuid(),
  landlord_id uuid not null references auth.users(id) on delete cascade,
  kind        text not null,
  body        text not null,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (landlord_id, kind)
);

alter table public.sms_templates drop constraint if exists sms_templates_kind_check;
alter table public.sms_templates add constraint sms_templates_kind_check
  check (kind in (
    'rent_due',          -- on the day rent falls due
    'rent_overdue',      -- weekly, while behind
    'payment_received',  -- the receipt, as a text
    'welcome',           -- when the tenancy is created
    'announcement'       -- free text the landlord writes each time
  ));

comment on table public.sms_templates is
  'One editable message per landlord per event. Placeholders are {tenant}, '
  '{full_name}, {house}, {room}, {rent}, {amount}, {due_date}, {days}, '
  '{landlord} — see render_sms().';

-- ---------------------------------------------------------------------------
-- 2. Per-landlord switches
-- ---------------------------------------------------------------------------
create table if not exists public.sms_settings (
  landlord_id      uuid primary key references auth.users(id) on delete cascade,

  -- One switch that stops everything. A landlord who runs out of credit, or
  -- who simply does not want the app texting their tenants, needs a single
  -- place to say so rather than five.
  enabled          boolean not null default false,

  -- Local hour to run the daily sweep. Nobody wants a rent reminder at 03:00,
  -- and a message that arrives while someone is asleep is read as rudeness.
  send_hour        smallint not null default 9 check (send_hour between 0 and 23),

  -- How often to repeat while a tenant is behind. 7 is the default the
  -- landlord asked for; 0 disables the repeat without disabling the first one.
  overdue_every_days smallint not null default 7
    check (overdue_every_days between 0 and 90),

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on column public.sms_settings.enabled is
  'Master switch. Defaults to FALSE: an app that starts texting a landlord''s '
  'tenants without being asked, at their cost, has done something they did '
  'not consent to.';

-- ---------------------------------------------------------------------------
-- 3. The queue and the log — the same table
--
-- A message is queued, then sent, then (later) reported delivered. Keeping all
-- three in one row means "what did we tell this tenant, and did it arrive" is
-- one query rather than a join across an outbox and an archive.
-- ---------------------------------------------------------------------------
create table if not exists public.sms_messages (
  id            uuid primary key default gen_random_uuid(),
  landlord_id   uuid not null references auth.users(id) on delete cascade,
  tenant_id     uuid references public.tenants(id) on delete set null,
  house_id      uuid references public.houses(id) on delete set null,

  kind          text not null,
  phone         text not null,          -- normalised: 255XXXXXXXXX, no +
  body          text not null,

  status        text not null default 'queued',
  attempts      smallint not null default 0,

  provider_message_id text,
  dlr_status    text,                   -- Delivered / Failed / Pending / …
  error         text,
  cost          numeric(10,4),

  queued_at     timestamptz not null default now(),
  sent_at       timestamptz,
  delivered_at  timestamptz
);

alter table public.sms_messages drop constraint if exists sms_messages_status_check;
alter table public.sms_messages add constraint sms_messages_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'delivered', 'undelivered'));

create index if not exists sms_messages_queue_idx
  on public.sms_messages (queued_at)
  where status = 'queued';

create index if not exists sms_messages_tenant_kind_idx
  on public.sms_messages (tenant_id, kind, queued_at desc);

create index if not exists sms_messages_landlord_idx
  on public.sms_messages (landlord_id, queued_at desc);

-- ---------------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------------

-- Mmoja wants country code + number with no plus sign. Tanzanian numbers are
-- written 0712345678 locally and must go out as 255712345678.
create or replace function public.normalise_msisdn(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  d text;
begin
  if p_raw is null then return null; end if;
  d := regexp_replace(p_raw, '\D', '', 'g');

  if d = '' then return null; end if;
  if left(d, 1) = '0'   then return '255' || substr(d, 2); end if;
  if left(d, 3) = '255' then return d; end if;
  -- A bare 9-digit local number (712345678).
  if length(d) = 9 then return '255' || d; end if;
  return d;
end $$;

-- Fill the placeholders. Kept in SQL rather than the edge function so the
-- triggers below can render without a round trip.
create or replace function public.render_sms(p_body text, p_vars jsonb)
returns text
language plpgsql
immutable
as $$
declare
  k text;
  out text := coalesce(p_body, '');
begin
  for k in select jsonb_object_keys(p_vars) loop
    out := replace(out, '{' || k || '}', coalesce(p_vars ->> k, ''));
  end loop;
  return out;
end $$;

-- The default wording. Deliberately plain and short: every 160 characters is
-- another message the landlord pays for.
create or replace function public.default_sms_body(p_kind text)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'rent_due' then
      'Hello {tenant}, rent of TZS {rent} for {room} at {house} is due today. '
      'Please pay when you can. Thank you.'
    when 'rent_overdue' then
      'Hello {tenant}, rent of TZS {amount} for {room} at {house} is still '
      'outstanding ({days} days). Please pay when you can. Thank you.'
    when 'payment_received' then
      'Hello {tenant}, we have received TZS {amount} for {room} at {house}. '
      'Thank you. Balance: TZS {balance}.'
    when 'welcome' then
      'Hello {tenant}, welcome to {house}. Your room is {room} and rent is '
      'TZS {rent} per month, due on the {due_day} of each month.'
    when 'announcement' then
      'Hello {tenant}, {message}'
    else ''
  end;
$$;

-- Give a landlord the full set, without clobbering wording they have edited.
create or replace function public.seed_sms_defaults(p_landlord uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  k text;
begin
  insert into public.sms_settings (landlord_id) values (p_landlord)
    on conflict (landlord_id) do nothing;

  foreach k in array array[
    'rent_due', 'rent_overdue', 'payment_received', 'welcome', 'announcement'
  ] loop
    insert into public.sms_templates (landlord_id, kind, body)
    values (p_landlord, k, public.default_sms_body(k))
    on conflict (landlord_id, kind) do nothing;
  end loop;
end $$;

-- Everyone who already exists, and everyone who arrives later.
do $$
declare u uuid;
begin
  for u in select id from auth.users loop
    perform public.seed_sms_defaults(u);
  end loop;
end $$;

create or replace function public.tg_seed_sms_for_new_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_sms_defaults(new.id);
  return new;
end $$;

drop trigger if exists profiles_seed_sms on public.profiles;
create trigger profiles_seed_sms
  after insert on public.profiles
  for each row execute function public.tg_seed_sms_for_new_profile();

-- ---------------------------------------------------------------------------
-- 5. Queueing
--
-- One entry point. Refuses quietly when SMS is off, the template is disabled,
-- or the tenant has no usable number — a queued row that can never be sent is
-- worse than no row, because it looks like something is about to happen.
-- ---------------------------------------------------------------------------
create or replace function public.queue_sms(
  p_tenant_id uuid,
  p_kind      text,
  p_vars      jsonb default '{}'::jsonb,
  p_override  text default null      -- announcement body, already written
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant   public.tenants;
  v_house    public.houses;
  v_room     public.rooms;
  v_settings public.sms_settings;
  v_template public.sms_templates;
  v_phone    text;
  v_body     text;
  v_vars     jsonb;
  v_id       uuid;
  v_landlord uuid;
begin
  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then return null; end if;

  select * into v_house from public.houses where id = v_tenant.house_id;
  if not found then return null; end if;
  v_landlord := v_house.landlord_id;

  select * into v_settings from public.sms_settings where landlord_id = v_landlord;
  if not found or not v_settings.enabled then return null; end if;

  v_phone := public.normalise_msisdn(v_tenant.phone);
  if v_phone is null or length(v_phone) < 11 then return null; end if;

  select * into v_room from public.rooms where id = v_tenant.room_id;

  if p_override is not null then
    v_body := p_override;
  else
    select * into v_template
      from public.sms_templates
     where landlord_id = v_landlord and kind = p_kind;
    if not found or not v_template.enabled then return null; end if;

    v_vars := jsonb_build_object(
      'tenant',    v_tenant.first_name,
      'full_name', btrim(v_tenant.first_name || ' ' || v_tenant.last_name),
      'house',     v_house.name,
      'room',      coalesce('room ' || v_room.room_number, 'your room'),
      'rent',      trim(to_char(v_tenant.monthly_rent, 'FM999,999,999')),
      'due_day',   coalesce(v_tenant.rent_due_day::text, '1')
    ) || coalesce(p_vars, '{}'::jsonb);

    v_body := public.render_sms(v_template.body, v_vars);
  end if;

  if btrim(coalesce(v_body, '')) = '' then return null; end if;

  insert into public.sms_messages
    (landlord_id, tenant_id, house_id, kind, phone, body)
  values
    (v_landlord, p_tenant_id, v_house.id, p_kind, v_phone, v_body)
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.queue_sms(uuid, text, jsonb, text) from public, anon;
grant execute on function public.queue_sms(uuid, text, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. The two automatic triggers
-- ---------------------------------------------------------------------------

-- A payment lands -> tell the tenant it arrived.
--
-- This is the message tenants actually value: proof, in writing, on their own
-- phone, that the money was received. It is also the cheapest dispute
-- prevention there is.
create or replace function public.tg_sms_payment_received()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
begin
  if new.status is distinct from 'completed' then return new; end if;

  select greatest(public.expected_rent(t.id) - coalesce(sum(p.amount), 0), 0)
    into v_balance
    from public.tenants t
    left join public.payments p
      on p.tenant_id = t.id and p.status = 'completed'
   where t.id = new.tenant_id
   group by t.id;

  perform public.queue_sms(
    new.tenant_id,
    'payment_received',
    jsonb_build_object(
      'amount',  trim(to_char(new.amount, 'FM999,999,999')),
      'balance', trim(to_char(coalesce(v_balance, 0), 'FM999,999,999'))
    )
  );
  return new;
exception when others then
  -- A message that will not queue must never roll back the payment it was
  -- about. The receipt is the record; the text is a courtesy.
  return new;
end $$;

drop trigger if exists payments_sms_received on public.payments;
create trigger payments_sms_received
  after insert on public.payments
  for each row execute function public.tg_sms_payment_received();

-- A tenancy starts -> welcome them, with the terms in writing.
create or replace function public.tg_sms_welcome()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.queue_sms(new.id, 'welcome');
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists tenants_sms_welcome on public.tenants;
create trigger tenants_sms_welcome
  after insert on public.tenants
  for each row execute function public.tg_sms_welcome();

-- ---------------------------------------------------------------------------
-- 7. The daily sweep
--
-- Queues the due-today and the still-overdue. Returns how many it queued so
-- the caller (and a human reading the cron log) can see it did something.
-- ---------------------------------------------------------------------------
create or replace function public.sweep_rent_sms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r         record;
  v_queued  integer := 0;
  v_today   date := (now() at time zone 'Africa/Dar_es_Salaam')::date;
  v_balance numeric;
  v_days    integer;
begin
  for r in
    select t.id, t.rent_due_day, t.start_date, t.monthly_rent,
           h.landlord_id, s.overdue_every_days
      from public.tenants t
      join public.houses h on h.id = t.house_id
      join public.sms_settings s on s.landlord_id = h.landlord_id
     where t.status = 'active'
       and s.enabled
       and t.phone is not null
  loop
    select greatest(public.expected_rent(r.id) - coalesce(sum(p.amount), 0), 0)
      into v_balance
      from public.payments p
     where p.tenant_id = r.id and p.status = 'completed';

    -- Due today: the day the money is expected, said once.
    if coalesce(r.rent_due_day, extract(day from r.start_date)::int)
         = extract(day from v_today)::int then
      -- Not if we already said it today; a cron that runs twice must not
      -- text twice.
      if not exists (
        select 1 from public.sms_messages m
         where m.tenant_id = r.id and m.kind = 'rent_due'
           and m.queued_at > now() - interval '20 hours'
      ) then
        if public.queue_sms(r.id, 'rent_due') is not null then
          v_queued := v_queued + 1;
        end if;
      end if;

    -- Behind: repeat on the landlord's chosen cadence, not daily. A reminder
    -- every morning is how a person learns to ignore reminders.
    elsif coalesce(v_balance, 0) > 0 and coalesce(r.overdue_every_days, 7) > 0 then
      if not exists (
        select 1 from public.sms_messages m
         where m.tenant_id = r.id and m.kind = 'rent_overdue'
           and m.queued_at > now() - (r.overdue_every_days || ' days')::interval
      ) then
        v_days := greatest(
          (v_today - public.rent_paid_through(r.id)::date), 0);
        if public.queue_sms(
             r.id, 'rent_overdue',
             jsonb_build_object(
               'amount', trim(to_char(v_balance, 'FM999,999,999')),
               'days',   v_days::text)
           ) is not null then
          v_queued := v_queued + 1;
        end if;
      end if;
    end if;
  end loop;

  return v_queued;
end $$;

revoke all on function public.sweep_rent_sms() from public, anon;
grant execute on function public.sweep_rent_sms() to service_role;

-- ---------------------------------------------------------------------------
-- 8. Row level security
-- ---------------------------------------------------------------------------
alter table public.sms_templates enable row level security;
alter table public.sms_settings  enable row level security;
alter table public.sms_messages  enable row level security;

drop policy if exists sms_templates_own on public.sms_templates;
create policy sms_templates_own on public.sms_templates
  for all to authenticated
  using (landlord_id = auth.uid()) with check (landlord_id = auth.uid());

drop policy if exists sms_settings_own on public.sms_settings;
create policy sms_settings_own on public.sms_settings
  for all to authenticated
  using (landlord_id = auth.uid()) with check (landlord_id = auth.uid());

-- Messages are READ-ONLY to the landlord. They are a record of what was sent
-- and what it cost; letting the client edit them would make the log worth
-- nothing. Rows are created through queue_sms() and updated by the dispatcher.
drop policy if exists sms_messages_read_own on public.sms_messages;
create policy sms_messages_read_own on public.sms_messages
  for select to authenticated
  using (landlord_id = auth.uid());
