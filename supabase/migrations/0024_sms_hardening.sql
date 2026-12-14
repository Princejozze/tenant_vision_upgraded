-- ===========================================================================
-- 0024_sms_hardening.sql
--
-- SMS goes live through Mmoja, from the approved sender ID TENANCY. Until this
-- file, any free, auto-confirmed account could switch SMS on and have the app
-- text any number, in any words, as often as it liked — an open relay paid for
-- by us. Every message now passes the same gates, in one place, before it is
-- queued (sms_queue_internal):
--
--   WHO       a Tanzanian mobile number (^255[67][0-9]{8}$ after
--             normalisation), and never a sample tenant from seed_demo_data()
--   WHAT      Free plan: the standard wording only (default_sms_body) and no
--             announcements. Paid plans: their own templates, announcements of
--             up to 2 SMS. Every {placeholder} value is cleaned, stripped of
--             links and cut to 40 characters, on every plan.
--   HOW MANY  a monthly quota and a rolling 24-hour cap per plan
--             (plans.sms_monthly_quota / sms_daily_cap), and one service-wide
--             24-hour cap (app_settings.sms_global_daily_cap). One row,
--             app_settings.sms_enabled = 'false', stops everything.
--
-- A blocked message is not silently dropped. Automatic sends (the receipt and
-- welcome triggers, the hourly sweep) leave a row with status 'skipped', a
-- code and a plain reason, so the landlord can see why a tenant was not
-- texted. Manual sends (sms-send) get the same code and reason back as the
-- error instead, and leave no row — otherwise a script hammering sms-send
-- could fill the table.
--
-- WHAT COUNTS AGAINST A QUOTA
--   queued, sending, sent, delivered, undelivered: everything handed to Mmoja
--   or about to be (a queued row is a reservation). Not counted: 'skipped'
--   (never queued) and 'failed' (Mmoja never accepted it; we stop after three
--   attempts). Quotas count messages; a message is at most 2 SMS for an
--   announcement and 3 for a template.
--
-- Also here: rent-only balances in the sweep and the receipt; the web's rent
-- arithmetic (month-end clamping, so due days 29-31 fire on the last day of a
-- short month, and no "rent is due" to a tenant who has already paid);
-- per-tenant error isolation in the sweep; no receipt for a payment dated more
-- than 3 days ago and no welcome for a tenancy that started weeks ago; a new
-- message kind, utility_bill; a claim RPC for the dispatcher (FOR UPDATE SKIP
-- LOCKED, oldest first) with a reaper for rows stuck in 'sending' and a
-- 24-hour expiry, so nothing arrives days late; and the grants the review
-- found missing.
--
-- Requires 0023 (public.effective_plan). Safe to run repeatedly.
-- ===========================================================================

do $$
begin
  if to_regprocedure('public.effective_plan(uuid)') is null then
    raise exception
      '0024 needs public.effective_plan(uuid) from 0023_launch_core.sql. Apply 0023 first.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. How much SMS each plan includes
--
-- -1 means unlimited and 0 means none, as with max_properties. Filled only
-- while both are still 0, so a quota the owner has since changed with an
-- UPDATE survives a re-run of this file.
-- ---------------------------------------------------------------------------
alter table public.plans
  add column if not exists sms_monthly_quota integer not null default 0,
  add column if not exists sms_daily_cap     integer not null default 0;

comment on column public.plans.sms_monthly_quota is
  'SMS per calendar month (Africa/Dar_es_Salaam). -1 = unlimited, 0 = none. '
  'Enforced by sms_queue_internal().';
comment on column public.plans.sms_daily_cap is
  'SMS per rolling 24 hours. -1 = unlimited, 0 = none.';

update public.plans p
   set sms_monthly_quota = v.monthly,
       sms_daily_cap     = v.daily,
       updated_at        = now()
  from (values ('free',         30,   15),
               ('basic',       150,   50),
               ('pro',         600,  200),
               ('enterprise', 3000, 1000)) as v(key, monthly, daily)
 where p.key = v.key
   and p.sms_monthly_quota = 0
   and p.sms_daily_cap = 0;

-- ---------------------------------------------------------------------------
-- 2. Service-wide switches
--
-- Read only by SECURITY DEFINER functions. RLS on with no policy, and no
-- grants, so no client can read or change them. Change a value with
--   update public.app_settings set value = '1000', updated_at = now()
--    where key = 'sms_global_daily_cap';
-- ---------------------------------------------------------------------------
create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;

insert into public.app_settings (key, value) values
  ('sms_global_daily_cap', '3000'),   -- every landlord together, rolling 24 hours
  ('sms_enabled',          'true')    -- 'false' stops all queueing and sending
on conflict (key) do nothing;

comment on table public.app_settings is
  'Operator switches, readable only by SECURITY DEFINER functions. '
  'sms_global_daily_cap (-1 = unlimited) and sms_enabled (true/false).';

create or replace function public.app_setting(p_key text, p_default text default null)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.value from public.app_settings s where s.key = p_key), p_default);
$$;

-- ---------------------------------------------------------------------------
-- 3. The queue table learns to say "not sent, and why"
-- ---------------------------------------------------------------------------
alter table public.sms_messages
  add column if not exists skip_code  text,
  add column if not exists segments   smallint,
  add column if not exists claimed_at timestamptz;

comment on column public.sms_messages.skip_code is
  'Why a message was not sent: SMS_OFF, SMS_PLAN, SMS_NUMBER, SMS_QUOTA, '
  'TOO_MANY or EXPIRED. The plain sentence is in error.';
comment on column public.sms_messages.segments is
  'How many SMS the body costs (GSM-7: 160, or 153 each once split; '
  'Unicode: 70, or 67 each).';
comment on column public.sms_messages.claimed_at is
  'When a dispatcher took the row. A row left in sending for 10 minutes is '
  'put back by claim_sms_batch().';

alter table public.sms_messages drop constraint if exists sms_messages_status_check;
alter table public.sms_messages add constraint sms_messages_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'delivered',
                    'undelivered', 'skipped'));

-- Global and per-landlord counting, and the reaper.
create index if not exists sms_messages_queued_at_idx
  on public.sms_messages (queued_at desc);
create index if not exists sms_messages_sending_idx
  on public.sms_messages (claimed_at)
  where status = 'sending';

alter table public.sms_templates drop constraint if exists sms_templates_kind_check;
alter table public.sms_templates add constraint sms_templates_kind_check
  check (kind in (
    'rent_due',          -- on the day rent falls due
    'rent_overdue',      -- on the landlord's cadence, while behind
    'payment_received',  -- the receipt, as a text
    'welcome',           -- when the tenancy is created
    'announcement',      -- free text the landlord writes each time (paid plans)
    'utility_bill'       -- a tenant's share of a utility bill
  ));

-- ---------------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------------

-- Mmoja wants country code + number, no plus. Also accepts the two ways people
-- actually mistype an international number: 00255... and +255 0712...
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
  if left(d, 2) = '00' then d := substr(d, 3); end if;
  if d ~ '^2550[0-9]{9}$' then d := '255' || substr(d, 5); end if;
  if left(d, 1) = '0'   then return '255' || substr(d, 2); end if;
  if left(d, 3) = '255' then return d; end if;
  if length(d) = 9 then return '255' || d; end if;
  return d;
end $$;

-- TZS as written in a text: 280,000. Rounded; there are no cents in rent.
create or replace function public.sms_money(p_amount numeric)
returns text
language sql
immutable
as $$
  select to_char(round(coalesce(p_amount, 0)), 'FM999,999,999,990');
$$;

-- Phones insert curly quotes, long dashes and non-breaking spaces. None is in
-- the GSM-7 alphabet, and one of them turns a 160-character SMS into a
-- 70-character one, so a reminder silently costs three times as much. Swap
-- them for their plain equivalents before anything is measured or sent.
create or replace function public.sms_gsm_clean(p_text text)
returns text
language sql
immutable
as $$
  select replace(replace(replace(replace(
           translate(coalesce(p_text, ''),
             -- ‘ ’ ‚ ‛ ′   “ ” „ ″   – — − ‐ ‑   nbsp, thin, narrow nbsp, tab   •
             '‘’‚‛′“”„″–—−‐‑' || chr(160) || chr(8201) || chr(8239) || chr(9) || '•',
             repeat('''', 5) || repeat('"', 4) || repeat('-', 5) || repeat(' ', 4) || '-'),
           '…', '...'),
           chr(8203), ''), chr(8204), ''), chr(65279), '');
$$;

-- A placeholder value as it may appear in a message: one line, no links, at
-- most 40 characters. Tenant and property names are typed by the landlord, so
-- without this a Free account could write its own message one 'name' at a time.
create or replace function public.sms_clean_var(p_value text)
returns text
language sql
immutable
as $$
  select left(btrim(regexp_replace(
           regexp_replace(
             regexp_replace(public.sms_gsm_clean(p_value), '[[:cntrl:]]', ' ', 'g'),
             '((https?|ftp)://|www\.)[^[:space:]]*'
             '|[^[:space:]]+\.(com|net|org|info|biz|io|co|me|ly|tz|ke|ug|rw|app|xyz|site'
             '|online|link|click|top|gl|to|cc|ru|tk|ml|ga|cf|gq|shop|store|live|club|vip'
             '|win|bet|africa|page|dev|tv|so|li|gd|is|su|ws|in|us|uk)(/[^[:space:]]*)?\M',
             '', 'gi'),
           '[[:space:]]+', ' ', 'g')), 40);
$$;

-- Encoding and cost of a message, exactly as the dispatcher and the web
-- counter work it out: GSM-7 ('T' to Mmoja) when every character is in the
-- GSM 03.38 alphabet, counting the extension characters ^ { } \ [ ~ ] | € as
-- two; otherwise Unicode ('U'), counting UTF-16 units. One SMS holds 160 / 70;
-- once split, each part holds 153 / 67 and an escape pair or surrogate pair is
-- never split across parts.
create or replace function public.sms_shape(
  p_text       text,
  out encoding text,
  out units    integer,
  out segments integer
)
returns record
language plpgsql
immutable
as $$
declare
  basic constant text :=
    '@£$¥èéùìòÇ' || chr(10) || 'Øø' || chr(13) || 'ÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ'
    || ' !"#¤%&''()*+,-./0123456789:;<=>?'
    || '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  ext   constant text := chr(12) || '^{}\[~]|€';
  t     text := coalesce(p_text, '');
  n     integer := length(coalesce(p_text, ''));
  gsm   boolean := true;
  c     text;
  w     integer;
  cap   integer;
  used  integer := 0;
  i     integer;
begin
  for i in 1 .. n loop
    c := substr(t, i, 1);
    if position(c in basic) = 0 and position(c in ext) = 0 then
      gsm := false;
      exit;
    end if;
  end loop;

  encoding := case when gsm then 'T' else 'U' end;
  units    := 0;
  segments := case when n = 0 then 0 else 1 end;
  cap      := case when gsm then 153 else 67 end;

  for i in 1 .. n loop
    c := substr(t, i, 1);
    w := case
           when gsm and position(c in ext) > 0 then 2
           when not gsm and ascii(c) > 65535   then 2
           else 1
         end;
    units := units + w;
    if used + w > cap then
      segments := segments + 1;
      used := 0;
    end if;
    used := used + w;
  end loop;

  -- The packing above assumed parts of 153/67; a message that fits one whole
  -- SMS is one, however it packed.
  if units <= (case when gsm then 160 else 70 end) then
    segments := least(segments, 1);
  end if;
end $$;

-- Cut a message to at most p_max SMS, on a character boundary.
create or replace function public.sms_fit(p_text text, p_max integer)
returns text
language plpgsql
immutable
as $$
declare
  ext   constant text := chr(12) || '^{}\[~]|€';
  t     text := coalesce(p_text, '');
  shape record;
  gsm   boolean;
  cap   integer;
  segs  integer := 1;
  used  integer := 0;
  w     integer;
  c     text;
  i     integer;
begin
  select * into shape from public.sms_shape(t);
  if shape.segments <= greatest(p_max, 1) then return t; end if;

  gsm := shape.encoding = 'T';
  if p_max <= 1 then
    cap := case when gsm then 160 else 70 end;
  else
    cap := case when gsm then 153 else 67 end;
  end if;

  for i in 1 .. length(t) loop
    c := substr(t, i, 1);
    w := case
           when gsm and position(c in ext) > 0 then 2
           when not gsm and ascii(c) > 65535   then 2
           else 1
         end;
    if used + w > cap then
      segs := segs + 1;
      used := 0;
      if segs > greatest(p_max, 1) then
        return rtrim(substr(t, 1, i - 1));
      end if;
    end if;
    used := used + w;
  end loop;
  return t;
end $$;

-- The sample tenants seed_demo_data() creates (0005/0010): their e-mails are
-- all @example.co.tz, and their phone numbers are realistic enough to belong
-- to somebody. Both are checked, so editing one away does not make a sample
-- tenant textable.
create or replace function public.sms_is_demo_tenant(p_email text, p_phone text)
returns boolean
language sql
immutable
as $$
  select lower(btrim(coalesce(p_email, ''))) like '%@example.co.tz'
      or coalesce(public.normalise_msisdn(p_phone), '') in (
           '255754118220', '255762441018', '255655380177', '255713884512',
           '255784110945', '255768223410', '255715903447', '255688274552',
           '255719660813', '255745009238', '255692117740', '255773512904');
$$;

create or replace function public.sms_globally_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(btrim(public.app_setting('sms_enabled', 'true')))
         not in ('false', 'off', '0', 'no');
$$;

-- ---------------------------------------------------------------------------
-- 5. Default wording — the only wording on the Free plan
--
-- Plain GSM-7 characters only (a long dash would make every one of these a
-- Unicode message at under half the length per SMS).
-- ---------------------------------------------------------------------------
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
      'TZS {rent} per month, due on day {due_day} of each month.'
    when 'utility_bill' then
      'Hello {tenant}, your {utility} share for {month} is TZS {amount}. - {property}'
    when 'announcement' then
      'Hello {tenant}, {message}'
    else ''
  end;
$$;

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
    'rent_due', 'rent_overdue', 'payment_received', 'welcome', 'announcement',
    'utility_bill'
  ] loop
    insert into public.sms_templates (landlord_id, kind, body)
    values (p_landlord, k, public.default_sms_body(k))
    on conflict (landlord_id, kind) do nothing;
  end loop;
end $$;

-- Existing landlords get the new utility_bill row; nothing they edited moves.
do $$
declare u uuid;
begin
  for u in select id from auth.users loop
    perform public.seed_sms_defaults(u);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Rent, exactly as the web works it out (landing/assets/tv-data.js,
--    dueDayOf .. daysLate). A balance texted to a tenant must be the balance
--    the landlord sees.
--
--   due_day        rent_due_day, else the start date's day
--   dueDatesBy(on) whole months from the start month to on's month, plus one
--                  once on's day reaches the due day clamped to that month
--                  (due on the 31st = the 28th in February), never below 0
--   accrual end    today for an active tenancy; for an ended one the day
--                  BEFORE lease_end_date (handing the keys back does not open
--                  another month), or today if there is no move-out date
--   expected       monthly_rent x dueDatesBy(accrual end), 0 before the start
--   rent_paid      completed payments of type 'rent' (no type counts as rent)
--   settled        monthly_rent x (dueDatesBy(rent_settled_through + 1) - 1):
--                  rent the Android app recorded as handed over at move-in
--   balance        expected - rent_paid - settled, never negative
--   months_paid    floor((rent_paid + settled) / monthly_rent)
--   paid_through   the next due date those months reach (rent_paid_through)
--   days_late      accrual end - paid_through, while there is a balance
--
-- "Today" is Dar es Salaam's today, not the server's UTC date.
-- ---------------------------------------------------------------------------
create or replace function public.sms_due_dates_by(p_start date, p_due_day integer, p_on date)
returns integer
language sql
immutable
set search_path = public
as $$
  select greatest(0,
      (extract(year from p_on)::int - extract(year from p_start)::int) * 12
    + (extract(month from p_on)::int - extract(month from p_start)::int)
    + case
        when extract(day from p_on)::int >= public.effective_due_day(p_due_day, p_on) then 1
        else 0
      end);
$$;

create or replace function public.sms_rent_state(
  p_tenant_id      uuid,
  p_on             date default null,
  out monthly_rent numeric,
  out expected     numeric,
  out rent_paid    numeric,
  out balance      numeric,
  out months_paid  integer,
  out paid_through date,
  out days_late    integer,
  out due_day      integer,
  out due_today    boolean
)
returns record
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  t         public.tenants;
  v_on      date := coalesce(p_on, (now() at time zone 'Africa/Dar_es_Salaam')::date);
  v_end     date;
  v_after   date;
  v_settled numeric := 0;
begin
  select * into t from public.tenants where id = p_tenant_id;
  if not found then return; end if;

  monthly_rent := coalesce(t.monthly_rent, 0);
  due_day := coalesce(nullif(t.rent_due_day, 0), extract(day from t.start_date)::int, 1);

  v_end := case
             when t.status = 'active' or t.lease_end_date is null then v_on
             else least(t.lease_end_date - 1, v_on)
           end;

  if t.start_date is null or v_end < t.start_date then
    expected := 0;
  else
    expected := monthly_rent * public.sms_due_dates_by(t.start_date, due_day, v_end);
  end if;

  select coalesce(sum(p.amount), 0) into rent_paid
    from public.payments p
   where p.tenant_id = t.id
     and p.status = 'completed'
     and coalesce(p.payment_type, 'rent') = 'rent';

  if t.rent_settled_through is not null and t.start_date is not null then
    v_after := t.rent_settled_through + 1;
    if v_after >= t.start_date then
      v_settled := monthly_rent
                   * greatest(0, public.sms_due_dates_by(t.start_date, due_day, v_after) - 1);
    end if;
  end if;

  balance := greatest(expected - rent_paid - v_settled, 0);
  months_paid := case
                   when monthly_rent > 0
                     then floor((rent_paid + v_settled) / monthly_rent)::int
                   else 0
                 end;
  paid_through := case
                    when t.start_date is null then null
                    else public.rent_paid_through(t.start_date, due_day, months_paid)
                  end;
  days_late := case
                 when balance > 0 and paid_through is not null
                   then greatest(v_end - paid_through, 0)
                 else 0
               end;
  due_today := extract(day from v_on)::int = public.effective_due_day(due_day, v_on);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Queueing: every gate, in one place
--
-- Returns jsonb:
--   {"id": <uuid>, "outcome": "queued", "segments": n}
--   {"id": <uuid>, "outcome": "duplicate"}   (manual: the same text was just sent)
--   {"id": null, "outcome": "skipped" | "blocked", "code": ..., "reason": ...}
--   {"id": null, "outcome": "off" | "disabled" | "invalid", ...}
--
-- p_manual is true only for sms-send (a landlord pressed Send): the per-kind
-- "send automatically" switch does not apply, a block is returned rather than
-- logged, and the same text to the same tenant within ten minutes returns the
-- message already sent instead of sending it twice.
-- ---------------------------------------------------------------------------
create or replace function public.sms_queue_internal(
  p_tenant_id uuid,
  p_kind      text,
  p_vars      jsonb   default '{}'::jsonb,
  p_override  text    default null,
  p_manual    boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_counted   constant text[] := array['queued', 'sending', 'sent', 'delivered', 'undelivered'];
  c_event     constant text[] := array['amount', 'balance', 'days', 'due_date', 'utility', 'month'];
  v_tenant    public.tenants;
  v_house     public.houses;
  v_room      public.rooms;
  v_settings  public.sms_settings;
  v_template  public.sms_templates;
  v_plan      text;
  v_plan_name text;
  v_quota     integer;
  v_daycap    integer;
  v_gcap      integer;
  v_gcap_txt  text;
  v_used_m    integer := 0;
  v_used_d    integer := 0;
  v_used_g    integer := 0;
  v_month0    timestamptz;
  v_phone     text;
  v_body      text := '';
  v_vars      jsonb := '{}'::jsonb;
  v_key       text;
  v_room_txt  text;
  v_id        uuid;
  v_landlord  uuid;
  v_caller    uuid := auth.uid();
  v_code      text;
  v_reason    text;
  v_first     text;
  v_segments  integer;
begin
  if p_kind is null or p_kind not in ('rent_due', 'rent_overdue', 'payment_received',
                                      'welcome', 'announcement', 'utility_bill') then
    return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                              'reason', 'Unknown message kind.');
  end if;

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                              'reason', 'That tenant is not here.');
  end if;

  select * into v_house from public.houses where id = v_tenant.house_id;
  if not found then
    return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                              'reason', 'That tenant is not here.');
  end if;
  v_landlord := v_house.landlord_id;

  -- 0022's check, kept: a signed-in caller may only queue for their own
  -- tenants. auth.uid() is null for the sweep and for service_role.
  if v_caller is not null and v_caller is distinct from v_landlord then
    raise exception 'not your tenant' using errcode = '42501';
  end if;

  -- One landlord at a time, so two sends cannot both squeeze under the quota.
  perform pg_advisory_xact_lock(7301, hashtext(v_landlord::text));

  select * into v_settings from public.sms_settings where landlord_id = v_landlord;
  if not found or not v_settings.enabled then
    return jsonb_build_object('id', null, 'outcome', 'off', 'code', 'SMS_OFF',
      'reason', 'SMS is switched off. Turn on "Send SMS to tenants" first.');
  end if;

  select * into v_template
    from public.sms_templates
   where landlord_id = v_landlord and kind = p_kind;
  if found and not v_template.enabled and not p_manual then
    return jsonb_build_object('id', null, 'outcome', 'disabled', 'code', null,
                              'reason', 'That message is switched off.');
  end if;

  v_plan := coalesce(public.effective_plan(v_landlord), 'free');
  select p.name, p.sms_monthly_quota, p.sms_daily_cap
    into v_plan_name, v_quota, v_daycap
    from public.plans p
   where p.key = v_plan;
  if not found then
    v_plan_name := initcap(v_plan);
    v_quota := 0;
    v_daycap := 0;
  end if;

  v_first := coalesce(nullif(public.sms_clean_var(v_tenant.first_name), ''), 'This tenant');

  -- The event's own values (amount, days, ...) first, then the tenant's, read
  -- from the database, which always win: no caller decides who a message
  -- greets or which property it names.
  if jsonb_typeof(coalesce(p_vars, '{}'::jsonb)) = 'object' then
    for v_key in select jsonb_object_keys(p_vars) loop
      if v_key = any (c_event) then
        v_vars := v_vars || jsonb_build_object(v_key, public.sms_clean_var(p_vars ->> v_key));
      end if;
    end loop;
  end if;

  select * into v_room from public.rooms where id = v_tenant.room_id;
  v_room_txt := case
                  when v_room.room_number is null then 'your room'
                  when v_room.room_number ~* '^\s*(room|chumba|whole house)' then v_room.room_number
                  else 'room ' || v_room.room_number
                end;

  v_vars := v_vars || jsonb_build_object(
    'tenant',    v_first,
    'full_name', public.sms_clean_var(btrim(coalesce(v_tenant.first_name, '') || ' '
                                            || coalesce(v_tenant.last_name, ''))),
    'house',     public.sms_clean_var(v_house.name),
    'property',  public.sms_clean_var(v_house.name),
    'room',      public.sms_clean_var(v_room_txt),
    'rent',      public.sms_money(v_tenant.monthly_rent),
    'due_day',   coalesce(v_tenant.rent_due_day,
                          extract(day from v_tenant.start_date)::int, 1)::text
  );

  -- What to say.
  if p_kind = 'announcement' then
    if v_plan = 'free' then
      v_code := 'SMS_PLAN';
      v_reason := 'Announcements are not included in the Free plan. Contact us to upgrade.';
    elsif btrim(coalesce(p_override, '')) = '' then
      return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                                'reason', 'Write the message first.');
    else
      v_body := btrim(public.sms_gsm_clean(p_override));
      if (public.sms_shape(v_body)).segments > 2 then
        return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
          'reason', 'Keep the message to 2 SMS: 306 characters, or 134 if it has '
                    'emoji or letters outside the basic alphabet.');
      end if;
    end if;
  else
    -- Free: always the standard wording, whatever the stored template says.
    v_body := public.render_sms(
                case
                  when v_plan <> 'free' and btrim(coalesce(v_template.body, '')) <> ''
                    then v_template.body
                  else public.default_sms_body(p_kind)
                end,
                v_vars);
    v_body := public.sms_fit(btrim(public.sms_gsm_clean(v_body)), 3);
  end if;

  if v_code is null and btrim(coalesce(v_body, '')) = '' then
    return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                              'reason', 'There is nothing to send.');
  end if;

  -- Who it goes to.
  if v_code is null and not public.sms_globally_enabled() then
    v_code := 'SMS_OFF';
    v_reason := 'Tenant Vision has paused SMS sending for now. Nothing was sent.';
  end if;

  v_phone := public.normalise_msisdn(v_tenant.phone);

  if v_code is null and public.sms_is_demo_tenant(v_tenant.email, v_tenant.phone) then
    v_code := 'SMS_NUMBER';
    v_reason := v_first || ' is a sample tenant, so no SMS was sent.';
  end if;

  if v_code is null and v_phone is null then
    v_code := 'SMS_NUMBER';
    v_reason := v_first || ' has no phone number on file.';
  end if;

  if v_code is null and v_phone !~ '^255[67][0-9]{8}$' then
    v_code := 'SMS_NUMBER';
    v_reason := 'The number saved for ' || v_first || ' is not a Tanzanian mobile '
                || 'number. Only numbers like 0712 345 678 can be texted.';
  end if;

  -- A double tap, or a batch sent again after a hiccup: the same text to the
  -- same tenant within ten minutes is the message already queued or sent, not
  -- a new one. Returned as itself, so it costs nothing and the caller still
  -- gets a true answer about it.
  if v_code is null and p_manual then
    select m.id into v_id
      from public.sms_messages m
     where m.tenant_id = p_tenant_id
       and m.kind = p_kind
       and m.body = v_body
       and m.status = any (c_counted)
       and m.queued_at > now() - interval '10 minutes'
     order by m.queued_at desc
     limit 1;
    if v_id is not null then
      return jsonb_build_object('id', v_id, 'outcome', 'duplicate');
    end if;
  end if;

  -- How many.
  if v_code is null then
    v_month0 := date_trunc('month', now() at time zone 'Africa/Dar_es_Salaam')
                  at time zone 'Africa/Dar_es_Salaam';

    select count(*) filter (where m.queued_at >= v_month0),
           count(*) filter (where m.queued_at >= now() - interval '24 hours')
      into v_used_m, v_used_d
      from public.sms_messages m
     where m.landlord_id = v_landlord
       and m.status = any (c_counted)
       and m.queued_at >= least(v_month0, now() - interval '24 hours');

    if v_quota = 0 then
      v_code := 'SMS_QUOTA';
      v_reason := format('Your %s plan does not include SMS. Contact us to upgrade.', v_plan_name);
    elsif v_quota > 0 and v_used_m >= v_quota then
      v_code := 'SMS_QUOTA';
      v_reason := format('Your %s plan includes %s SMS a month and this month''s '
                         'are used up. Contact us to upgrade.', v_plan_name, v_quota);
    elsif v_daycap = 0 or (v_daycap > 0 and v_used_d >= v_daycap) then
      v_code := 'SMS_QUOTA';
      v_reason := format('Your %s plan allows %s SMS in 24 hours and that many have '
                         'gone out. Try again later.', v_plan_name, greatest(v_daycap, 0));
    end if;
  end if;

  if v_code is null then
    v_gcap_txt := btrim(public.app_setting('sms_global_daily_cap', '3000'));
    v_gcap := case when v_gcap_txt ~ '^-?[0-9]{1,9}$' then v_gcap_txt::int else 3000 end;
    if v_gcap >= 0 then
      select count(*) into v_used_g
        from public.sms_messages m
       where m.status = any (c_counted)
         and m.queued_at >= now() - interval '24 hours';
      if v_used_g >= v_gcap then
        v_code := 'TOO_MANY';
        v_reason := 'Tenant Vision has reached its SMS limit for today. Try again later.';
      end if;
    end if;
  end if;

  v_segments := (public.sms_shape(v_body)).segments;

  if v_code is not null then
    if p_manual then
      return jsonb_build_object('id', null, 'outcome', 'blocked',
                                'code', v_code, 'reason', v_reason);
    end if;

    insert into public.sms_messages
      (landlord_id, tenant_id, house_id, kind, phone, body, status,
       skip_code, error, segments)
    values
      (v_landlord, p_tenant_id, v_house.id, p_kind, left(coalesce(v_phone, ''), 20),
       case when v_code = 'SMS_PLAN' then '' else coalesce(v_body, '') end,
       'skipped', v_code, v_reason, v_segments)
    returning id into v_id;

    return jsonb_build_object('id', null, 'skipped_id', v_id, 'outcome', 'skipped',
                              'code', v_code, 'reason', v_reason);
  end if;

  insert into public.sms_messages
    (landlord_id, tenant_id, house_id, kind, phone, body, status, segments)
  values
    (v_landlord, p_tenant_id, v_house.id, p_kind, v_phone, v_body, 'queued', v_segments)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'outcome', 'queued', 'segments', v_segments);
end $$;

comment on function public.sms_queue_internal(uuid, text, jsonb, text, boolean) is
  'Every SMS gate: switches, plan wording, number, demo data, quotas. '
  'Automatic sends log a skipped row when blocked; manual ones return the reason.';

-- The 0019 signature, kept for the triggers and the sweep. Returns the queued
-- row's id, or null when nothing was queued (a 'skipped' row says why).
create or replace function public.queue_sms(
  p_tenant_id uuid,
  p_kind      text,
  p_vars      jsonb default '{}'::jsonb,
  p_override  text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  return (public.sms_queue_internal(p_tenant_id, p_kind, p_vars, p_override, false) ->> 'id')::uuid;
end $$;

comment on function public.queue_sms(uuid, text, jsonb, text) is
  'Queues one automatic SMS through sms_queue_internal(). Null when blocked; '
  'a skipped row records why. Server-side only: no client role can execute it.';

-- ---------------------------------------------------------------------------
-- 8. What sms-send calls (service_role only)
--
-- p_landlord is the user sms-send resolved from the caller's token. The
-- amount, days and bill figures are worked out here, from the database, so a
-- manual reminder says the same thing the sweep would and no client value
-- reaches the text.
-- ---------------------------------------------------------------------------
create or replace function public.sms_request(
  p_landlord  uuid,
  p_tenant_id uuid,
  p_kind      text,
  p_message   text default null,
  p_bill_id   uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants;
  v_owner  uuid;
  v_first  text;
  v_vars   jsonb := '{}'::jsonb;
  st       record;
  v_pay    public.payments;
  v_bill   public.utility_bills;
  v_tid    text := p_tenant_id::text;
  v_share  numeric;
  v_raw    text;
begin
  if p_landlord is null or p_tenant_id is null then
    return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
                              'reason', 'No tenant given.');
  end if;

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    return jsonb_build_object('id', null, 'outcome', 'not_found', 'code', 'INVALID',
                              'reason', 'That tenant is not here.');
  end if;

  select h.landlord_id into v_owner from public.houses h where h.id = v_tenant.house_id;
  if v_owner is distinct from p_landlord then
    return jsonb_build_object('id', null, 'outcome', 'forbidden', 'code', 'INVALID',
                              'reason', 'That tenant is not yours.');
  end if;

  v_first := coalesce(nullif(public.sms_clean_var(v_tenant.first_name), ''), 'This tenant');

  if p_kind in ('rent_due', 'rent_overdue') then
    select * into st from public.sms_rent_state(p_tenant_id, null);
    if p_kind = 'rent_overdue' and coalesce(st.balance, 0) <= 0 then
      return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
        'reason', v_first || ' has no rent outstanding, so there is nothing to remind them about.');
    end if;
    v_vars := jsonb_build_object(
      'amount',   public.sms_money(st.balance),
      'balance',  public.sms_money(st.balance),
      'days',     coalesce(st.days_late, 0)::text,
      'due_date', coalesce(to_char(st.paid_through, 'FMDD Mon YYYY'), ''));

  elsif p_kind = 'payment_received' then
    select p.* into v_pay
      from public.payments p
     where p.tenant_id = p_tenant_id and p.status = 'completed'
     order by p.payment_date desc, p.created_at desc
     limit 1;
    if not found then
      return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
        'reason', 'No payment has been recorded for ' || v_first || ' yet.');
    end if;
    select * into st from public.sms_rent_state(p_tenant_id, null);
    v_vars := jsonb_build_object(
      'amount',  public.sms_money(v_pay.amount),
      'balance', public.sms_money(st.balance));

  elsif p_kind = 'utility_bill' then
    if p_bill_id is not null then
      select b.* into v_bill
        from public.utility_bills b
        join public.houses h on h.id = b.house_id
       where b.id = p_bill_id and h.landlord_id = p_landlord;
      if not found or not (coalesce(v_bill.tenant_amounts, '{}'::jsonb) ? v_tid) then
        return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
          'reason', 'That bill does not include ' || v_first || '.');
      end if;
      if lower(coalesce(v_bill.tenant_paid_status ->> v_tid, '')) in ('true', 't', '1', 'yes') then
        return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
          'reason', v_first || '''s share of that bill is already marked paid.');
      end if;
    else
      -- The newest share this tenant has not paid.
      select b.* into v_bill
        from public.utility_bills b
        join public.houses h on h.id = b.house_id
       where h.landlord_id = p_landlord
         and b.tenant_amounts ? v_tid
         and lower(coalesce(b.tenant_paid_status ->> v_tid, '')) not in ('true', 't', '1', 'yes')
         and case
               when btrim(coalesce(b.tenant_amounts ->> v_tid, '')) ~ '^[0-9]+(\.[0-9]+)?$'
                 then btrim(b.tenant_amounts ->> v_tid)::numeric
               else 0
             end > 0
       order by b.month desc, b.created_at desc
       limit 1;
      if not found then
        return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
          'reason', v_first || ' has no unpaid utility share to send.');
      end if;
    end if;

    v_raw := btrim(coalesce(v_bill.tenant_amounts ->> v_tid, ''));
    v_share := case when v_raw ~ '^[0-9]+(\.[0-9]+)?$' then v_raw::numeric end;
    if coalesce(v_share, 0) <= 0 then
      return jsonb_build_object('id', null, 'outcome', 'invalid', 'code', 'INVALID',
        'reason', v_first || ' has nothing to pay on that bill.');
    end if;

    v_vars := jsonb_build_object(
      'utility', coalesce(nullif(btrim(v_bill.utility_type_name), ''), 'utility'),
      'month',   to_char(v_bill.month, 'FMMonth YYYY'),
      'amount',  public.sms_money(v_share));
  end if;

  return public.sms_queue_internal(
           p_tenant_id, p_kind, v_vars,
           case when p_kind = 'announcement' then p_message end,
           true);
end $$;

comment on function public.sms_request(uuid, uuid, text, text, uuid) is
  'Manual send from sms-send (service_role). Checks ownership, works out the '
  'figures server-side, and returns the queue outcome as jsonb.';

-- ---------------------------------------------------------------------------
-- 9. The automatic triggers
-- ---------------------------------------------------------------------------

-- A payment lands -> the receipt, as a text. Rent-only balance. A payment
-- dated more than 3 days ago is history being typed in (or loaded as sample
-- data), not news, and texting it would surprise the tenant and burn quota.
create or replace function public.tg_sms_payment_received()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st record;
begin
  if new.status is distinct from 'completed' then return new; end if;
  if new.payment_date < now() - interval '3 days' then return new; end if;
  -- seed_demo_data() (0023) flags its own transaction.
  if current_setting('tv.loading_sample_data', true) = 'on' then return new; end if;

  select * into st from public.sms_rent_state(new.tenant_id, null);

  perform public.queue_sms(
    new.tenant_id,
    'payment_received',
    jsonb_build_object(
      'amount',  public.sms_money(new.amount),
      'balance', public.sms_money(coalesce(st.balance, 0))
    )
  );
  return new;
exception when others then
  -- A message that will not queue must never roll back the payment it is
  -- about. The receipt is the record; the text is a courtesy.
  return new;
end $$;

-- A tenancy starts -> welcome them, with the terms in writing. Not for a
-- tenancy that began more than two weeks ago: that is a landlord entering the
-- tenants they already have, who do not need welcoming to their own home.
create or replace function public.tg_sms_welcome()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from 'active' then return new; end if;
  if new.start_date < (now() at time zone 'Africa/Dar_es_Salaam')::date - 14 then
    return new;
  end if;
  if current_setting('tv.loading_sample_data', true) = 'on' then return new; end if;
  perform public.queue_sms(new.id, 'welcome');
  return new;
exception when others then
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 10. The hourly sweep
--
-- Each tenant is attempted inside its own block: one bad row is logged and
-- skipped rather than aborting the hour for every landlord. A rent_due goes
-- out on the clamped due day only to a tenant with something to pay (and not
-- on the day they moved in — the welcome text already gave the terms);
-- rent_overdue repeats on the landlord's cadence while there is a balance.
-- A skipped row counts as "already tried" for the de-duplication, so a
-- tenant over quota is not retried, and logged again, every hour.
-- ---------------------------------------------------------------------------
create or replace function public.sweep_rent_sms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r        record;
  st       record;
  v_queued integer := 0;
  v_failed integer := 0;
  v_today  date := (now() at time zone 'Africa/Dar_es_Salaam')::date;
  v_hour   integer := extract(hour from (now() at time zone 'Africa/Dar_es_Salaam'))::int;
  v_every  integer;
begin
  if not public.sms_globally_enabled() then return 0; end if;

  for r in
    select t.id, t.start_date, ss.overdue_every_days
      from public.tenants t
      join public.houses h        on h.id = t.house_id
      join public.sms_settings ss on ss.landlord_id = h.landlord_id
     where t.status = 'active'
       and ss.enabled
       and ss.send_hour = v_hour
       and h.archived_at is null
       and btrim(coalesce(t.phone, '')) <> ''
       and not public.sms_is_demo_tenant(t.email, t.phone)
     order by h.landlord_id, t.id
  loop
    begin
      select * into st from public.sms_rent_state(r.id, v_today);
      v_every := coalesce(r.overdue_every_days, 7);

      if st.due_today then
        if st.balance > 0
           and r.start_date < v_today
           and not exists (
             select 1 from public.sms_messages m
              where m.tenant_id = r.id and m.kind = 'rent_due'
                and m.queued_at > now() - interval '20 hours')
        then
          if public.queue_sms(r.id, 'rent_due', jsonb_build_object(
               'amount',   public.sms_money(st.balance),
               'balance',  public.sms_money(st.balance),
               'due_date', to_char(v_today, 'FMDD Mon YYYY'))) is not null then
            v_queued := v_queued + 1;
          end if;
        end if;

      elsif st.balance > 0 and st.days_late > 0 and v_every > 0 then
        if not exists (
             select 1 from public.sms_messages m
              where m.tenant_id = r.id and m.kind = 'rent_overdue'
                and m.queued_at > now() - make_interval(days => v_every)
                                        + interval '2 hours')
        then
          if public.queue_sms(r.id, 'rent_overdue', jsonb_build_object(
               'amount',   public.sms_money(st.balance),
               'balance',  public.sms_money(st.balance),
               'days',     st.days_late::text,
               'due_date', coalesce(to_char(st.paid_through, 'FMDD Mon YYYY'), ''))) is not null then
            v_queued := v_queued + 1;
          end if;
        end if;
      end if;
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'sweep_rent_sms: tenant % skipped: % (%)', r.id, sqlerrm, sqlstate;
    end;
  end loop;

  if v_failed > 0 then
    raise warning 'sweep_rent_sms: % tenant(s) skipped after errors, % queued', v_failed, v_queued;
  end if;
  return v_queued;
end $$;

-- ---------------------------------------------------------------------------
-- 11. The dispatcher's claim
--
-- Replaces an UPDATE ... LIMIT through PostgREST, which has no ORDER BY and
-- (depending on the PostgREST version) either fails outright or flips every
-- queued row to 'sending'. Before claiming:
--
--   reap    a row in 'sending' for over 10 minutes belongs to a dispatcher
--           that died mid-batch: back to 'queued' with one more attempt, or
--           'failed' once it has had three
--   expire  a row queued over 24 hours ago is dropped ('skipped', EXPIRED):
--           "rent is due today" is wrong two days later
--   recheck the operator switch, the landlord's switch and the number
-- ---------------------------------------------------------------------------
create or replace function public.claim_sms_batch(
  p_limit      integer default 25,
  p_message_id uuid    default null
)
returns setof public.sms_messages
language plpgsql
security definer
set search_path = public
as $$
declare
  c_max_attempts constant integer := 3;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  update public.sms_messages m
     set status     = case when m.attempts + 1 >= c_max_attempts then 'failed' else 'queued' end,
         attempts   = m.attempts + 1,
         claimed_at = null,
         error      = case
                        when m.attempts + 1 >= c_max_attempts
                          then 'The SMS gateway did not answer in time. Gave up after 3 attempts.'
                        else 'The SMS gateway did not answer in time. It will be retried.'
                      end
   where m.status = 'sending'
     and coalesce(m.claimed_at, m.queued_at) < now() - interval '10 minutes';

  update public.sms_messages m
     set status = 'skipped', skip_code = 'EXPIRED',
         error  = 'Not sent: it waited more than a day in the queue, so it was dropped '
                  'rather than arrive late.'
   where m.status = 'queued'
     and m.queued_at < now() - interval '24 hours';

  if not public.sms_globally_enabled() then
    return;
  end if;

  update public.sms_messages m
     set status = 'skipped', skip_code = 'SMS_OFF',
         error  = 'Not sent: SMS was switched off before it went out.'
   where m.status = 'queued'
     and not exists (
       select 1 from public.sms_settings s
        where s.landlord_id = m.landlord_id and s.enabled);

  update public.sms_messages m
     set status = 'skipped', skip_code = 'SMS_NUMBER',
         error  = 'Not sent: not a Tanzanian mobile number.'
   where m.status = 'queued'
     and m.phone !~ '^255[67][0-9]{8}$';

  return query
  with picked as (
    select m.id
      from public.sms_messages m
     where m.status = 'queued'
       and m.attempts < c_max_attempts
       and (p_message_id is null or m.id = p_message_id)
     order by m.queued_at, m.id
     limit v_limit
       for update skip locked
  )
  update public.sms_messages m
     set status = 'sending', claimed_at = now()
    from picked
   where m.id = picked.id
  returning m.*;
end $$;

comment on function public.claim_sms_batch(integer, uuid) is
  'Reaps stale sending rows, expires day-old queued rows, then claims up to '
  'p_limit queued rows oldest first (FOR UPDATE SKIP LOCKED). service_role only.';

-- ---------------------------------------------------------------------------
-- 12. The 5-minute kick: only when there is something to send or reap
-- ---------------------------------------------------------------------------
create or replace function public.kick_sms_dispatch()
returns void
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  v_key text;
  v_url text;
begin
  if not exists (
    select 1 from public.sms_messages where status in ('queued', 'sending')
  ) then
    return;
  end if;

  select decrypted_secret into v_key
    from vault.decrypted_secrets
   where name = 'sms_dispatch_key'
   limit 1;

  select decrypted_secret into v_url
    from vault.decrypted_secrets
   where name = 'sms_dispatch_url'
   limit 1;

  if v_key is null or v_url is null then
    raise notice 'sms dispatch not configured: add sms_dispatch_key and '
                 'sms_dispatch_url to the vault';
    return;
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_key),
    body    := '{}'::jsonb
  );
end $$;

-- ---------------------------------------------------------------------------
-- 13. The backlog
--
-- The sweep and the triggers have been queueing since 0020 while no gateway
-- was configured. Without this, switching Mmoja on would deliver weeks-old
-- "rent is due today" texts, and texts to sample tenants and foreign numbers.
-- ---------------------------------------------------------------------------
update public.sms_messages m
   set status = 'skipped', skip_code = 'EXPIRED',
       error  = 'Not sent: it was queued before SMS went live.'
 where m.status in ('queued', 'sending')
   and m.queued_at < now() - interval '24 hours';

update public.sms_messages m
   set status = 'skipped', skip_code = 'SMS_NUMBER',
       error  = 'Not sent: not a Tanzanian mobile number.'
 where m.status in ('queued', 'sending')
   and m.phone !~ '^255[67][0-9]{8}$';

update public.sms_messages m
   set status = 'skipped', skip_code = 'SMS_NUMBER',
       error  = 'Not sent: sample tenants are never texted.'
 where m.status in ('queued', 'sending')
   and exists (
     select 1 from public.tenants t
      where t.id = m.tenant_id
        and public.sms_is_demo_tenant(t.email, t.phone));

-- ---------------------------------------------------------------------------
-- 14. Grants
--
-- Supabase grants EXECUTE on every new public function to anon and
-- authenticated by default, and PostgREST publishes each one at /rpc/<name>.
-- Revoking from PUBLIC alone leaves those explicit grants in place, which is
-- how 0019's seed_sms_defaults stayed callable by anon and sweep_rent_sms by
-- every signed-in user.
--
-- No client calls any of these: the web and the Android app go through the
-- sms-send edge function (service_role), the triggers are SECURITY DEFINER,
-- and pg_cron runs as the owner.
-- ---------------------------------------------------------------------------
revoke all on function public.app_setting(text, text)                        from public, anon, authenticated;
revoke all on function public.normalise_msisdn(text)                         from public, anon, authenticated;
revoke all on function public.sms_money(numeric)                             from public, anon, authenticated;
revoke all on function public.sms_gsm_clean(text)                            from public, anon, authenticated;
revoke all on function public.sms_clean_var(text)                            from public, anon, authenticated;
revoke all on function public.sms_shape(text)                                from public, anon, authenticated;
revoke all on function public.sms_fit(text, integer)                         from public, anon, authenticated;
revoke all on function public.sms_is_demo_tenant(text, text)                 from public, anon, authenticated;
revoke all on function public.sms_globally_enabled()                         from public, anon, authenticated;
revoke all on function public.render_sms(text, jsonb)                        from public, anon, authenticated;
revoke all on function public.default_sms_body(text)                         from public, anon, authenticated;
revoke all on function public.seed_sms_defaults(uuid)                        from public, anon, authenticated;
revoke all on function public.sms_due_dates_by(date, integer, date)          from public, anon, authenticated;
revoke all on function public.sms_rent_state(uuid, date)                     from public, anon, authenticated;
revoke all on function public.sms_queue_internal(uuid, text, jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public.queue_sms(uuid, text, jsonb, text)             from public, anon, authenticated;
revoke all on function public.sms_request(uuid, uuid, text, text, uuid)      from public, anon, authenticated;
revoke all on function public.tg_sms_payment_received()                      from public, anon, authenticated;
revoke all on function public.tg_sms_welcome()                               from public, anon, authenticated;
revoke all on function public.tg_seed_sms_for_new_profile()                  from public, anon, authenticated;
revoke all on function public.sweep_rent_sms()                               from public, anon, authenticated;
revoke all on function public.claim_sms_batch(integer, uuid)                 from public, anon, authenticated;
revoke all on function public.kick_sms_dispatch()                            from public, anon, authenticated;

-- expected_rent() is SMS's to settle (0023 section 11). Pure arithmetic with no
-- table access; tools/verify_rpc_contract.mjs calls it as a signed-in user.
revoke all on function public.expected_rent(numeric, date, integer) from public, anon;
grant execute on function public.expected_rent(numeric, date, integer) to authenticated, service_role;

grant execute on function public.queue_sms(uuid, text, jsonb, text)        to service_role;
grant execute on function public.sms_request(uuid, uuid, text, text, uuid) to service_role;
grant execute on function public.sweep_rent_sms()                          to service_role;
grant execute on function public.claim_sms_batch(integer, uuid)            to service_role;

-- Tables. The anon role has no business with any of them. A landlord reads
-- their own log (RLS) and never writes it; settings and templates are read and
-- upserted from the SMS page.
revoke all on public.sms_messages  from anon, authenticated;
revoke all on public.sms_settings  from anon, authenticated;
revoke all on public.sms_templates from anon, authenticated;

grant select                 on public.sms_messages  to authenticated;
grant select, insert, update on public.sms_settings  to authenticated;
grant select, insert, update on public.sms_templates to authenticated;
grant all on public.sms_messages, public.sms_settings, public.sms_templates,
             public.app_settings to service_role;
