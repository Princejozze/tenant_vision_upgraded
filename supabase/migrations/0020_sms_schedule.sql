-- ===========================================================================
-- 0020_sms_schedule.sql
--
-- What makes the reminders automatic.
--
-- Two jobs, on purpose:
--
--   hourly   sweep_rent_sms()  — pure SQL, queues what is due. No secret, no
--                                network, so it cannot fail for either reason.
--   5-min    sms-dispatch      — the only thing that talks to the gateway.
--
-- Splitting them means a gateway outage delays delivery without losing the
-- decision to send, and the payment-received trigger reaches a tenant within
-- five minutes rather than waiting for tomorrow's sweep.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- The sweep must respect each landlord's chosen hour.
--
-- 0019 queued for everyone whenever it ran, which was fine when nothing called
-- it. Running hourly, it has to ask "is it 09:00 for THIS landlord" or every
-- landlord gets their reminders at whatever hour the job happens to fire.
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
  v_now     timestamptz := now() at time zone 'Africa/Dar_es_Salaam';
  v_today   date := v_now::date;
  v_hour    int  := extract(hour from v_now)::int;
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
       and s.send_hour = v_hour        -- their morning, not the server's
  loop
    select greatest(public.expected_rent(r.id) - coalesce(sum(p.amount), 0), 0)
      into v_balance
      from public.payments p
     where p.tenant_id = r.id and p.status = 'completed';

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

    elsif coalesce(v_balance, 0) > 0 and coalesce(r.overdue_every_days, 7) > 0 then
      if not exists (
        select 1 from public.sms_messages m
         where m.tenant_id = r.id and m.kind = 'rent_overdue'
           and m.queued_at > now() - (r.overdue_every_days || ' days')::interval
      ) then
        v_days := greatest((v_today - public.rent_paid_through(r.id)::date), 0);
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

-- ---------------------------------------------------------------------------
-- Calling the dispatcher.
--
-- The service role key lives in Vault, not in the job definition: pg_cron job
-- commands are readable by anyone who can read cron.job, and a service role key
-- is a master key to the whole project.
--
-- Register it once (outside version control, so it is not in this file):
--
--   select vault.create_secret('<service role key>', 'sms_dispatch_key');
--
-- Until it is registered, this function does nothing and says so in the job
-- log rather than failing the schedule.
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

  -- Fire and forget. pg_net is asynchronous by design; waiting for the gateway
  -- inside a cron job would hold a transaction open across a network call.
  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_key),
    body    := '{}'::jsonb
  );
end $$;

revoke all on function public.kick_sms_dispatch() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The schedules
-- ---------------------------------------------------------------------------
select cron.unschedule('tv_sms_sweep')    where exists (
  select 1 from cron.job where jobname = 'tv_sms_sweep');
select cron.unschedule('tv_sms_dispatch') where exists (
  select 1 from cron.job where jobname = 'tv_sms_dispatch');

-- On the hour. The sweep itself decides whose hour it is.
select cron.schedule('tv_sms_sweep', '0 * * * *', $cron$
  select public.sweep_rent_sms();
$cron$);

-- Every five minutes, so a receipt SMS follows the payment closely enough to
-- feel like a receipt.
select cron.schedule('tv_sms_dispatch', '*/5 * * * *', $cron$
  select public.kick_sms_dispatch();
$cron$);
