-- ===========================================================================
-- 0021_sms_rent_fns.sql
--
-- 0019 and 0020 called the rent helpers as expected_rent(tenant_id) and
-- rent_paid_through(tenant_id). Neither takes a tenant id:
--
--   expected_rent(monthly_rent numeric, start_date date, rent_due_day int)
--   rent_paid_through(p_start date, p_due_day int, p_months_paid int)
--
-- They are pure arithmetic over values the caller already holds, which is why
-- they take the values rather than going and fetching them. The sweep and the
-- payment trigger now pass what they actually want.
--
-- This failed loudly rather than quietly — the sweep raised 42883 and queued
-- nothing — so no wrong message was ever sent. Caught by verify_sms.mjs.
-- ===========================================================================

create or replace function public.sweep_rent_sms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r              record;
  v_queued       integer := 0;
  v_now          timestamptz := now() at time zone 'Africa/Dar_es_Salaam';
  v_today        date := v_now::date;
  v_hour         int  := extract(hour from v_now)::int;
  v_paid         numeric;
  v_expected     numeric;
  v_balance      numeric;
  v_months       int;
  v_paid_through date;
  v_days         integer;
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
       and s.send_hour = v_hour
  loop
    select coalesce(sum(p.amount), 0) into v_paid
      from public.payments p
     where p.tenant_id = r.id and p.status = 'completed';

    v_expected := public.expected_rent(
                    r.monthly_rent, r.start_date::date, r.rent_due_day);
    v_balance  := greatest(coalesce(v_expected, 0) - v_paid, 0);

    -- Due today.
    if coalesce(r.rent_due_day, extract(day from r.start_date)::int)
         = extract(day from v_today)::int then
      if not exists (
        select 1 from public.sms_messages m
         where m.tenant_id = r.id and m.kind = 'rent_due'
           and m.queued_at > now() - interval '20 hours'
      ) then
        if public.queue_sms(r.id, 'rent_due') is not null then
          v_queued := v_queued + 1;
        end if;
      end if;

    -- Behind, and due another nudge.
    elsif v_balance > 0 and coalesce(r.overdue_every_days, 7) > 0 then
      if not exists (
        select 1 from public.sms_messages m
         where m.tenant_id = r.id and m.kind = 'rent_overdue'
           and m.queued_at > now() - (r.overdue_every_days || ' days')::interval
      ) then
        -- Money becomes time: what they have paid, divided by the rent, is how
        -- many whole months of tenancy it bought.
        v_months := case when r.monthly_rent > 0
                         then floor(v_paid / r.monthly_rent)::int
                         else 0 end;
        v_paid_through := public.rent_paid_through(
                            r.start_date::date, r.rent_due_day, v_months);
        v_days := greatest(v_today - v_paid_through, 0);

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
-- The receipt SMS, with the balance worked out the same way.
-- ---------------------------------------------------------------------------
create or replace function public.tg_sms_payment_received()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t         public.tenants;
  v_paid    numeric;
  v_balance numeric;
begin
  if new.status is distinct from 'completed' then return new; end if;

  select * into t from public.tenants where id = new.tenant_id;
  if not found then return new; end if;

  select coalesce(sum(p.amount), 0) into v_paid
    from public.payments p
   where p.tenant_id = t.id and p.status = 'completed';

  v_balance := greatest(
    coalesce(public.expected_rent(t.monthly_rent, t.start_date::date,
                                  t.rent_due_day), 0) - v_paid, 0);

  perform public.queue_sms(
    new.tenant_id,
    'payment_received',
    jsonb_build_object(
      'amount',  trim(to_char(new.amount, 'FM999,999,999')),
      'balance', trim(to_char(v_balance, 'FM999,999,999'))
    )
  );
  return new;
exception when others then
  -- A message that will not queue must never roll back the payment it is
  -- about. The receipt is the record; the text is a courtesy.
  return new;
end $$;
