-- Who is allowed to have a message sent, and what a placeholder can reach.
--
-- Two separate things, both in queue_sms()/render_sms(), found while answering
-- "can a landlord put something in {...} that damages the database or exposes
-- another landlord's data?".
--
-- The placeholder answer is no, and this migration keeps it that way. The
-- authorisation answer was yes-ish, and this migration fixes it.

-- ---------------------------------------------------------------------------
-- 1. queue_sms() did not check who was asking
--
-- It is `security definer` and granted to `authenticated`, so any signed-in
-- user could call it over PostgREST with any tenant's id. It read the tenant,
-- followed the house to its owner, and queued the message billed to THAT
-- landlord — never once asking whether the caller was them. With p_override it
-- would send arbitrary text.
--
-- In practice a tenant id is a v4 uuid and not guessable, so this was unlikely
-- to be hit by accident. It is still the difference between "hard to find" and
-- "not allowed", and only the second one is a permission check.
--
-- auth.uid() is null for the nightly sweep and for service_role, which must
-- still be able to text on the landlord's behalf; anon cannot reach the
-- function at all (revoked in 0019), so null here means "this is the server".
-- ---------------------------------------------------------------------------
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
  v_caller   uuid := auth.uid();
begin
  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then return null; end if;

  select * into v_house from public.houses where id = v_tenant.house_id;
  if not found then return null; end if;
  v_landlord := v_house.landlord_id;

  -- The check this function was missing.
  if v_caller is not null and v_caller is distinct from v_landlord then
    raise exception 'not your tenant' using errcode = '42501';
  end if;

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

  -- One SMS is 160 characters, or 153 each once it splits. A template with a
  -- runaway value in it would be billed by the segment, so the body is capped
  -- at ten segments. Nothing legitimate comes close.
  if length(v_body) > 1530 then
    v_body := left(v_body, 1530);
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

comment on function public.queue_sms(uuid, text, jsonb, text) is
  'Queues one SMS. A signed-in caller may only queue for their own tenants; '
  'auth.uid() null means the nightly sweep or service_role, which may queue '
  'for anyone because they act on the landlord''s behalf.';

-- ---------------------------------------------------------------------------
-- 2. render_sms() could substitute into a value it had just substituted
--
-- The old version looped over the keys, calling replace() on the whole string
-- each time. A value inserted early was therefore still in the text when a
-- later key was processed — so a tenant whose first name was literally
-- "{balance}" would have that expanded on the next turn of the loop.
--
-- Everything reachable this way belongs to the same tenant, so nothing leaked
-- across landlords. It is still a template engine expanding its own output,
-- which is the shape of a real injection even when this instance is harmless,
-- and the fix costs nothing: walk the BODY once and look each placeholder up,
-- instead of walking the values and rewriting the body once per value.
--
-- Unknown placeholders are left exactly as written. A landlord who types
-- {nonsense} sees {nonsense} arrive in the message — there is no lookup here
-- that could be pointed at a table, a column, or another landlord's row.
-- ---------------------------------------------------------------------------
create or replace function public.render_sms(p_body text, p_vars jsonb)
returns text
language plpgsql
immutable
as $$
declare
  out  text := '';
  rest text := coalesce(p_body, '');
  pos  int;
  stop int;
  key  text;
begin
  loop
    pos := position('{' in rest);
    exit when pos = 0;

    -- Everything before the brace is literal and is never re-examined.
    out  := out || substr(rest, 1, pos - 1);
    rest := substr(rest, pos);

    stop := position('}' in rest);
    if stop = 0 then
      -- An unclosed brace: the rest of the body is literal.
      out  := out || rest;
      rest := '';
      exit;
    end if;

    key := substr(rest, 2, stop - 2);

    if p_vars ? key then
      out := out || coalesce(p_vars ->> key, '');
    else
      out := out || substr(rest, 1, stop);   -- leave {unknown} as typed
    end if;

    rest := substr(rest, stop + 1);
  end loop;

  return out || rest;
end $$;

comment on function public.render_sms(text, jsonb) is
  'Fills {placeholders} from a fixed set of values. Scans the body once and '
  'looks each name up, so a substituted value is never itself scanned; an '
  'unknown placeholder is left as written.';
