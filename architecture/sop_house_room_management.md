# SOP: House & Room Management Architecture

## 1. Goal & Scope
Standard Operating Procedure for managing properties (Houses) and rentable units (Rooms) in the Tenant Vision system, maintaining consistent state between physical capacity, occupancy counts, plan limits and rental status, and keeping a property's records once it is no longer let.

Since migration 0023 these rules are held by the **database**, so the web app and the Flutter app meet the same answer and a script holding the public key and a user token cannot route around them. A refusal a landlord can meet reads `CODE: plain sentence` (see `gemini.md` §3.13); the codes used here are `PLAN_LIMIT`, `HAS_HISTORY`, `INVALID` and `TOO_MANY`. Both clients branch on the code and show only the sentence.

---

## 2. Entity Hierarchy & Relations
```
[House] (1)
  └── [Room] (N)
        └── [Tenant] (0..1 active, any number of past tenancies)
              └── [Payment] (N)
```

- **The Room Rule:** *Any* rentable space is a Room. A bedsitter on the third
  floor, a single room in a ground-level house, and an entire house let on one
  lease are all stored as a row in `rooms`. The system has exactly one unit of
  letting, and it is the Room.
- **House Invariant:** `total_rooms` equals the count of associated `rooms`.
- **Occupancy Invariant:** `occupied_rooms` equals the count of rooms where `status = 'occupied'`.

Both invariants are enforced by the `rooms_sync_counts` trigger (migration
0006), not by client code.

- **Linked rows agree** (0023 §8). RLS proves a row is yours. These triggers
  prove that the rows it points at belong together:
  - a tenant's `room_id` is a room in the tenant's `house_id` (`tenants_room_in_house`);
  - a payment's `house_id` and `room_id` are its tenant's (`payments_match_tenant`).
    A new payment for a tenant who has a room is stamped with that room and its
    property. A tenant who has moved out has no room, so a payment for them
    (arrears settled later) keeps the property it names, defaulting to the
    tenant's own, provided that property belongs to the same landlord;
  - an expense's `house_id` is one of the landlord's own properties (`expenses_house_owner`).

  Each check runs only when the columns it is about are written, and lets
  foreign-key cascades through, so existing rows are not re-judged.
- **Archived houses** (§7) keep both invariants, but count for nothing in the
  plan limits (§3.5), the occupancy figures or any list of current properties.

---

## 3. Property Types & Capacity Provisioning

A property is never created empty. The landlord declares its rentable capacity
on the creation form, and the system provisions that many Rooms immediately,
all with `status = 'vacant'`. Tenants are then assigned into spaces that already
exist, rather than the landlord having to hand-build the building first.

`houses.property_type` is one of:

| `property_type` | Meaning | Capacity input | Rooms generated |
|---|---|---|---|
| `storey` | Multi-floor block of apartments/units | Number of floors, and the unit count **for each floor** | `sum(units_per_floor)` |
| `single` | Single ground-level house containing several rentable rooms | Number of rentable rooms | that number |
| `whole_house` | The entire house is let to one tenant on one lease | none | exactly 1 |

### 3.1 Capacity Payload
Capacity is passed as `units_per_floor`, an array of positive integers, one
element per floor:

- `storey`: `array_length` equals `floor_count`; element *f* is the number of
  rentable units on floor *f*. Floors may differ (e.g. `{4,6,6}` is a ground
  floor of 4 units under two floors of 6).
- `single`: exactly one element, the rentable-room count. `floor_count = 1`.
- `whole_house`: forced to `{1}`. `floor_count = 1`.

### 3.2 Generated Room Naming
Naming is deterministic so a regenerated or extended property never collides
with the `rooms_house_number_uniq` index.

| Type | `room_number` | `floor` |
|---|---|---|
| `storey` | `floor * 100 + unitIndex`, giving `101, 102, … 201, 202` | `Floor 1`, `Floor 2`, … |
| `single` | `Room 1`, `Room 2`, … | `Ground` |
| `whole_house` | `Whole house` | `null` |

**Wide floors.** `floor * 100 + unit` only works while every floor has fewer
than 100 units: floor 1's 101st unit would be `201`, which is floor 2's first.
A `storey` block of more than one floor in which any floor holds 100 or more
units is therefore numbered `floor * 1000 + unit` (`1001, 1002 … 2001`).
Everything smaller keeps `101, 102 … 201` (`create_property_with_rooms`, 0023).

### 3.3 Provisioning Rules
1. House and Rooms are created in **one atomic call**
   (`create_property_with_rooms`, migration 0011, re-issued with the same
   signature in 0023). A property can never exist with a capacity the landlord
   declared but no rooms to match it.
2. Total provisioned spaces must be `>= 1`.
3. **Size ceiling** (0023): at most **50 floors**, **200 rentable spaces on a
   floor** and **2,000 in one call**. The array is checked before a single row
   is written. Anything larger is refused with `TOO_MANY` (`'{100000}'` used to
   insert a hundred thousand rooms in one transaction).
4. **Rooms are provisioned unpriced, and the creation form does not ask for a
   price.** Rooms in one building are not worth the same: a self-contained unit
   on the ground floor and a single room upstairs are different products, so a
   single price entered against the whole property would be wrong for most of
   the rooms it stamped. Rent is set per room, either by editing the room or, in
   the ordinary case, by agreeing it with the tenant who takes it:
   `assign_tenant` writes the agreed rent onto `rooms.rent_amount`. That agreed
   rent must be **above zero** (§5 and `sop_rental_billing.md` §2.6).
   `create_property_with_rooms` still accepts `p_default_rent` /
   `p_default_deposit`, both defaulting to 0, but neither client sends them.
5. Capacity is **not** a ceiling on the building. Rooms may be added or deleted
   afterwards through the normal Add-room / Delete-room actions, and
   `total_rooms` follows the rooms that actually exist. The ceiling that does
   apply is the landlord's **plan** (§3.5): the house and every room, however
   they are created, are counted against it.

### 3.4 What `rent_amount` and `deposit_amount` Are
Both are **asking prices on the room, not money**. Neither is a transaction and
neither moves a balance.

| Column | Means | Set by |
|---|---|---|
| `rooms.rent_amount` | What this room is currently let for, or advertised at while vacant | Editing the room; overwritten by `assign_tenant` with the rent actually agreed |
| `rooms.deposit_amount` | What a deposit on this room is expected to be | Editing the room only |

Money is **always** a row in `payments`, recorded separately through
`record_payment` and typed `rent`, `deposit`, `utility`, `penalty` or `other`.
So setting a deposit figure on a room charges nobody and credits nothing: when
the tenant actually hands the deposit over, it is recorded as a payment of type
`deposit`, and that payment is what exists. The figure on the room is there to
be quoted and compared against. Only `rent` payments move the rent balance
(`sop_rental_billing.md` §2.4).

Consequence worth knowing: the "rent value" roll-up on a property sums
`rooms.rent_amount`, so a newly provisioned property reads 0 until its rooms are
priced or let. That is honest: nothing has been let yet and no price has been
agreed.

### 3.5 Plan Limits
What a landlord's plan allows is enforced **in the database**, from
`public.plans` (0014), by triggers on `houses` and `rooms` (0023 §2). Until 0023
the limits were displayed and enforced nowhere.

| Plan | `max_properties` | `max_rooms` (in total) |
|---|---|---|
| Free | 1 | 5 |
| Basic | 3 | 15 |
| Pro | 10 | 60 |
| Enterprise | unlimited (`-1`) | unlimited (`-1`) |

1. **Which plan counts** is `public.effective_plan(uid)`, never `plan_type`
   alone. A paid plan counts only while `profiles.subscription_end_date` is in
   the future; lapsed, never set or unknown means Free
   (`sop_payment_procedures.md` §6.8). The clients mirror it as
   `TVData.effectivePlan()` (`landing/assets/tv-data.js`) for their pre-checks.
2. **What is counted:** the landlord's houses with `archived_at is null`, and
   every room in those houses. An archived house and its rooms count for
   nothing.
3. **When it is checked:** a house is created (`houses_plan_limit`), a room is
   created or moved into an active house from somewhere it was not counted
   (`rooms_plan_limit`), and an archived house is brought back,
   by `restore_property()` or a direct update. Restoring brings the house's
   rooms back into the room count too, so a restore can be refused.
   `create_property_with_rooms` does not repeat the check: the trigger refuses
   the house or the first room over the line, and the whole call rolls back.
4. **Races:** concurrent writes for one landlord queue on a per-landlord
   advisory lock, so two requests cannot both read "0 of 1" and both insert.
5. **Unlimited** (`-1`) returns before counting, so provisioning a large
   Enterprise block does not re-count the portfolio once per room.
6. **Refusal:** `PLAN_LIMIT: Your Free plan allows 1 property. Contact us to
   upgrade.` (or "… allows 5 rooms in total …"). The web shows it as the
   upgrade dialog (`planLimitModal` in `landing/assets/tv-actions.js`); the
   Flutter app as `lib/src/widgets/upgrade_prompt.dart`.
7. **Sample data is exempt for its own transaction.** "Load sample data"
   (`seed_demo_data()`) writes 3 properties, 17 rooms and 12 tenancies, which no
   Free account could hold. It sets `tv.loading_sample_data` for its own
   transaction only, which no client request can do. The trade-off, stated in
   0023: a Free account holding sample data is **over** its limits until it is
   cleared, so nothing new can be added until `reset_my_data()` ("Clear all my
   data" in Settings) removes it. The web confirm dialog says so before loading.
8. The client pre-checks (`planAllows` in `tv-actions.js`) only decide what to
   say before asking. The database has the final word.

---

## 4. Room State Machine

```
   ┌──────────────┐
   │    vacant    │◄───────────┐
   └──────┬───────┘            │
          │ Tenant assigned    │ Tenant vacates /
          ▼                    │ Lease terminates
   ┌──────────────┐            │
   │   occupied   ├────────────┤
   └──────┬───────┘            │
          │ Maintenance needed │
          ▼                    │
   ┌──────────────┐            │
   │ maintenance  ├────────────┘
   └──────────────┘
```

### State Transitions:
1. **Vacant → Occupied:**
   - **Trigger:** Tenant is assigned to room (`assign_tenant`).
   - **Action:** Room `status` set to `'occupied'` and `rent_amount` to the agreed rent; House `occupied_rooms` incremented by 1.
2. **Occupied → Vacant:**
   - **Trigger:** Tenant check-out (`vacate_tenant`).
   - **Action:** Room `status` set to `'vacant'`; the tenant's `room_id` cleared and `lease_end_date` stamped with the move-out date; House `occupied_rooms` decremented by 1. The tenancy, its payments and receipts are kept.
3. **Vacant / Occupied → Maintenance:**
   - **Trigger:** Room requires repairs.
   - **Action:** Room `status` set to `'maintenance'`. Unavailable for tenant assignment.

A property can only be **archived** (§7) when none of its rooms is `occupied`.

---

## 5. Input / Output Validation Rules
- `name`, `location`, `address`: Required non-empty strings.
- `property_type`: one of `storey`, `single`, `whole_house`.
- `floor_count`: `>= 1`, and equal to `array_length(units_per_floor)`.
- Every element of `units_per_floor`: `>= 1` and `<= 200`; at most 50 floors and 2,000 spaces per call (`TOO_MANY`).
- `rooms.rent_amount`: Must be >= 0.00 (a room may be unpriced).
- `tenants.monthly_rent`: Must be **> 0** for a running tenancy: checked when a tenancy is created, when its rent changes, and when an ended one is made current again. Vacated and evicted rows, and existing rows whose rent is not being touched, keep what they have (`tenants_rent_positive`, 0023 §7).
- `room_number`: Must be unique per house.
- A tenant's room is in the tenant's property; a payment's property and room are its tenant's; an expense's property is the landlord's own (§2).

---

## 6. Error & Edge Cases
- **Duplicate Room Number:** Reject addition if a room with the same `room_number` already exists within the same `house_id`.
- **Over-allocation:** Cannot assign a tenant to a room whose status is `'occupied'` or `'maintenance'`.
- **Zero capacity:** Reject creation where the floors sum to 0 rentable spaces.
- **Absurd capacity:** Reject a call beyond 50 floors, 200 spaces on a floor or 2,000 in total, before anything is written (`TOO_MANY`).
- **Over the plan:** A house, room or restore that would take the landlord past their effective plan is refused with `PLAN_LIMIT` (§3.5). Archived properties do not count; archiving one frees its places.
- **Sample data on a Free account:** over the limits by design until cleared (§3.5 rule 7).
- **Deleting a property with history:** refused with `HAS_HISTORY`; archive it instead (§7).
- **Archiving with sitting tenants:** refused; vacate them first (`archive_property`, 0018).
- **`whole_house` with extra rooms:** The type is a description of how it was
  first provisioned, not a lock. Adding a second room to a `whole_house`
  property is allowed; the landlord has subdivided it.

---

## 7. Archiving, Restoring and Deleting a Property

A property is the parent of its rooms, its tenancies and, through them, every
payment and receipt issued there. `houses → tenants` and `tenants → payments`
both cascade (0001), so the old "Delete property" button silently destroyed
every receipt ever issued in it. A receipt is a financial record a landlord may
need for years.

1. **Archive is the normal way to be done with a property** (`archive_property(p_house_id, p_reason)`, 0018).
   The row, its rooms, past tenancies, payments, receipts, utility types and
   utility bills are all kept. It leaves every list, the dashboard and the plan
   count. Refused while any room is occupied. Archiving an archived property is
   a no-op.
2. **Restore** (`restore_property(p_house_id)`, 0018) brings it back and counts
   it, and its rooms, against the plan again, so it can be refused with
   `PLAN_LIMIT` (§3.5).
3. **Delete is only for a property nothing ever happened in**, one set up by
   mistake: rooms, but no tenancies and no payments. It cascades to its rooms,
   utility types and utility bills. Once a property has any tenant or payment,
   the `houses_guard_delete` trigger (0023 §4) refuses with
   `HAS_HISTORY: This property has tenants or payment records, so it can't be deleted. Archive it instead.`
   The web offers "Archive instead" whether the check is made in the page or
   the database refuses (`deleteProperty` / `offerArchive` in
   `landing/assets/tv-actions.js`). The Flutter app offers no delete at all:
   removing a property there archives it.
4. **Deletes that still go through:** cascades from `auth.users` (account
   deletion, test-account clean-up), which reach `houses` one trigger level
   down (`pg_trigger_depth() > 1`); and `reset_my_data()` ("Clear all my
   data"), which sets `tv.allow_house_delete` for its own transaction. To
   remove one by hand in the SQL editor, in a single run:
   ```sql
   select set_config('tv.allow_house_delete', 'on', true);
   delete from public.houses where id = '<house id>';
   ```
5. **Archived properties stay resolvable for history.** `TVData.load()` keeps
   them out of `houses`, `rooms` and every count (`archivedHouses` holds them),
   but `houseById` / `roomById` still resolve every house and room, and tenants
   and payments are never filtered. A past tenancy and its receipts keep their
   property and room. The hourly SMS sweep skips tenants of archived properties.

---

## 8. Where Each Rule Is Enforced

| Rule | Database (authoritative) | Web | Flutter |
|---|---|---|---|
| Atomic provisioning, naming, size ceiling | `create_property_with_rooms` (0011, 0023 §2) | `TVData.addHouse` | `supabase_house_service.dart` |
| Counters | `rooms_sync_counts` (0006) | roll-ups recomputed in `assemble()` | `house.dart` |
| Plan limits | `effective_plan`, `houses_plan_limit`, `rooms_plan_limit` (0023 §2) | `planAllows`, `planLimitModal` (`tv-actions.js`) | `upgrade_prompt.dart` |
| Delete guard | `houses_guard_delete` (0023 §4) | `deleteProperty` / `offerArchive` | no delete: removing a property archives it (`properties_screen.dart`) |
| Archive / restore | `archive_property`, `restore_property` (0018) | `archiveProperty`, `restoreProperty` | `archiveHouse`, `restoreHouse` (`supabase_house_service.dart`) |
| Linked rows agree | `tenants_room_in_house`, `payments_match_tenant`, `expenses_house_owner` (0023 §8) | (form only offers matching rooms) | (same) |
| Rent > 0 on a tenancy | `tenants_rent_positive` (0023 §7) | `assignTenant` / `editTenant` validators | assign dialog (`tenants_screen.dart`) |
