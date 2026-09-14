# SOP: House & Room Management Architecture

## 1. Goal & Scope
Standard Operating Procedure for managing properties (Houses) and rentable units (Rooms) in the Tenant Vision system, maintaining consistent state between physical capacity, occupancy counts, and rental status.

---

## 2. Entity Hierarchy & Relations
```
[House] (1)
  └── [Room] (N)
        └── [Tenant] (0..1)
```

- **House Invariant:** `total_rooms` equals the count of associated `rooms`.
- **Occupancy Invariant:** `occupied_rooms` equals the count of rooms where `status = 'occupied'`.

---

## 3. Room State Machine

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
   - **Trigger:** Tenant is assigned to room.
   - **Action:** Room `status` set to `'occupied'`; House `occupied_rooms` incremented by 1.
2. **Occupied → Vacant:**
   - **Trigger:** Tenant check-out / lease end.
   - **Action:** Room `status` set to `'vacant'`; room's tenant link cleared; House `occupied_rooms` decremented by 1.
3. **Vacant / Occupied → Maintenance:**
   - **Trigger:** Room requires repairs.
   - **Action:** Room `status` set to `'maintenance'`. Unavailable for tenant assignment.

---

## 4. Input / Output Validation Rules
- `name`, `location`, `address`: Required non-empty strings.
- `rent_amount`: Must be >= 0.00.
- `room_number`: Must be unique per house.

---

## 5. Error & Edge Cases
- **Duplicate Room Number:** Reject addition if a room with the same `room_number` already exists within the same `house_id`.
- **Over-allocation:** Cannot assign a tenant to a room whose status is `'occupied'` or `'maintenance'`.
