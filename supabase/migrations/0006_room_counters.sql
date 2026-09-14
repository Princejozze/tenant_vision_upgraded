-- ===========================================================================
-- 0006_room_counters.sql
--
-- houses.total_rooms and houses.occupied_rooms are denormalised counters. Today
-- they are maintained by hand in supabase_house_service.dart — every addRoom /
-- updateRoom / deleteRoom does a second write to recount them. That is three
-- places to get wrong, it cannot be done atomically from a client, and the web
-- app would have had to duplicate the same logic a fourth time.
--
-- Make the database own them instead. Both clients can now just write rooms and
-- trust the counters, and they can never drift.
-- ===========================================================================

create or replace function public.sync_house_room_counts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid := coalesce(new.house_id, old.house_id);
begin
  update public.houses h
  set total_rooms    = (select count(*) from public.rooms r where r.house_id = h.id),
      occupied_rooms = (select count(*) from public.rooms r
                        where r.house_id = h.id and r.status = 'occupied')
  where h.id = target;

  -- A room moved between houses: fix the house it left as well.
  if tg_op = 'UPDATE' and old.house_id is distinct from new.house_id then
    update public.houses h
    set total_rooms    = (select count(*) from public.rooms r where r.house_id = h.id),
        occupied_rooms = (select count(*) from public.rooms r
                          where r.house_id = h.id and r.status = 'occupied')
    where h.id = old.house_id;
  end if;

  return null;
end;
$$;

drop trigger if exists rooms_sync_counts on public.rooms;
create trigger rooms_sync_counts
  after insert or update of status, house_id or delete on public.rooms
  for each row execute function public.sync_house_room_counts();

-- Correct anything that has already drifted.
update public.houses h
set total_rooms    = (select count(*) from public.rooms r where r.house_id = h.id),
    occupied_rooms = (select count(*) from public.rooms r
                      where r.house_id = h.id and r.status = 'occupied');
