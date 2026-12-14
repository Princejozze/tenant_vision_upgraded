-- ===========================================================================
-- 0012_receipt_numbers.sql
--
-- Receipt numbers collide. Two separate defects, both predating this file, and
-- both reachable from the app's own verification tools:
--
-- 1. next_receipt_number() (0007) is SECURITY INVOKER, so its
--        select max(...) from public.payments
--    runs as the caller and is filtered by the payments_owner policy from 0004
--    to that landlord's own rows -- while payments_receipt_number_uniq is a
--    GLOBAL unique index. Every landlord recording their first payment of the
--    day therefore computes REC-<today>-0001 and collides with whichever
--    landlord got there first. The function counted what it could see; the
--    constraint covers what it could not.
--
-- 2. seed_demo_data() (0005) never stopped building receipt numbers from a
--    random four-digit suffix -- the very scheme 0007's own header describes
--    abandoning, "which collides roughly every ~100 receipts a day per the
--    birthday bound". The clients were moved off it; the seed was missed.
--
-- THE FIX. Stop deriving the next number by reading a table the caller can only
-- partly see, and stop deriving it randomly. Keep an explicit per-day counter
-- and hand out numbers from it:
--
--   * public.receipt_counters holds one row per day. Allocation is a single
--     INSERT ... ON CONFLICT DO UPDATE ... RETURNING, so two concurrent callers
--     serialise on the row lock and cannot be handed the same value. The old
--     read-then-write had no such protection even within one landlord.
--   * next_receipt_number() is now SECURITY DEFINER. Its owner (postgres) holds
--     BYPASSRLS, so it sees every payment regardless of the FORCE ROW LEVEL
--     SECURITY on payments -- which is the point: uniqueness is a global
--     property and cannot be judged from behind a per-landlord filter.
--   * It still verifies each candidate against payments before returning it, so
--     a row inserted by hand (or a counter restored from an older backup)
--     cannot cause a collision either.
--
-- Gaps are fine -- a rolled-back payment consumes a number and leaves a hole.
-- Duplicates are not: they abort the landlord's payment.
--
-- Safe to run repeatedly.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- The counter. One row per day, seq = the highest number handed out that day.
-- ---------------------------------------------------------------------------
create table if not exists public.receipt_counters (
  day        date primary key,
  seq        integer     not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.receipt_counters is
  'Per-day receipt number allocator for public.next_receipt_number(). Not client-facing: no RLS policy grants access, and only the SECURITY DEFINER allocator touches it.';

-- No policies are defined, so with RLS on, every client role reads zero rows
-- and writes none. The allocator reaches it as its owner instead. The grants go
-- too, so PostgREST does not expose the table at all.
alter table public.receipt_counters enable row level security;
revoke all on public.receipt_counters from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Seed the counter from the receipts that already exist, so the first number it
-- hands out continues the series instead of restarting at 0001 underneath 373
-- rows that are already there.
--
-- Positional substrings rather than a regex: 'REC-' is four characters, the
-- date the next eight, the separator one, the sequence everything after. There
-- is nothing to escape and nothing to get wrong in transit.
--
-- The sequence is read open-ended ({4,} and `from 14`, not `for 4`) rather than
-- as exactly four digits. The abandoned random scheme drew from 1000-9999, so
-- several days are already sitting in the 9900s; once such a day rolls past
-- 9999 the suffix becomes five digits, and a fixed four-character read would
-- take '10000' for 1000 and hand the number straight back out again.
-- ---------------------------------------------------------------------------
insert into public.receipt_counters as rc (day, seq)
select
  to_date(substring(receipt_number from 5 for 8), 'YYYYMMDD'),
  max(substring(receipt_number from 14)::int)
from public.payments
where receipt_number similar to 'REC-[0-9]{8}-[0-9]{4,}'
group by 1
on conflict (day) do update
  set seq = greatest(rc.seq, excluded.seq),
      updated_at = now();

-- ---------------------------------------------------------------------------
-- Allocate the next receipt number for a given day.
--
-- The seed writes payments dated months in the past, so the day is a parameter:
-- a receipt number encodes the date of the payment it belongs to, not the date
-- the row happened to be written.
-- ---------------------------------------------------------------------------
create or replace function public.next_receipt_number(p_on date)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  prefix    text := 'REC-' || to_char(p_on, 'YYYYMMDD') || '-';
  seq       integer;
  candidate text;
  guard     integer := 0;
begin
  loop
    -- Atomic: concurrent callers queue on the day's row rather than both
    -- reading the same maximum and both adding one to it.
    insert into public.receipt_counters as rc (day, seq)
    values (p_on, 1)
    on conflict (day) do update
      set seq = rc.seq + 1,
          updated_at = now()
    returning rc.seq into seq;

    -- Pad, never truncate. lpad() cuts a string that is longer than its target
    -- width, so lpad('10000', 4, '0') is '1000' -- the number handed out one
    -- allocation earlier. Past 9999 the suffix simply grows a digit.
    candidate := prefix || case
      when length(seq::text) < 4 then lpad(seq::text, 4, '0')
      else seq::text
    end;

    -- Belt and braces against a number that reached payments by some other
    -- route. Running as the owner, this sees every landlord's rows.
    exit when not exists (
      select 1 from public.payments where receipt_number = candidate
    );

    guard := guard + 1;
    if guard > 10000 then
      raise exception 'Could not allocate a free receipt number for %.', p_on
        using errcode = 'internal_error';
    end if;
  end loop;

  return candidate;
end;
$fn$;

-- The no-argument form the clients already call, kept so record_payment and
-- anything else on the old signature keeps working unchanged.
create or replace function public.next_receipt_number()
returns text
language sql
security definer
set search_path = public
as $fn$
  select public.next_receipt_number(current_date);
$fn$;

revoke all on function public.next_receipt_number(date) from public, anon;
revoke all on function public.next_receipt_number()     from public, anon;
grant execute on function public.next_receipt_number(date) to authenticated;
grant execute on function public.next_receipt_number()     to authenticated;
