# SOP: Tenant Rental & Billing Lifecycle

## 1. Goal & Scope
Defines the deterministic calculations for tenant leases, monthly expected rent, balance tracking and overdue status, and the two things billed alongside rent: utility bills (§5) and the SMS that tell tenants about all of it (§6).

The rent arithmetic exists in three places, the web app, the Flutter app and the SQL that words every SMS, and the three must produce the same number for the same tenant (§4). Where a rule is held by the database, the refusal reads `CODE: plain sentence` (`gemini.md` §3.13).

---

## 2. Core Billing Rules

### 2.1 The Rent Due Day is Derived, Never Entered
`rent_due_day` is **not** a field the landlord fills in. It is the day of the
month on which the landlord assigned the tenant to the room:

```
rentDueDay = startDate.day          // 1..31
```

The tenancy start date is therefore the only date the landlord picks, and rent
falls due on that same day every month thereafter. A tenant moved in on the 14th
owes rent on the 14th of every month.

`assign_tenant` (migration 0011) derives and stores it server-side, and the
`tenants_sync_due_day` trigger re-derives it whenever `start_date` is written,
so the two can never disagree and no client can write a due day that
contradicts the start date. The column allows **1–31** (0023 §1): the original
check from 0001 allowed only 1–28, so every tenancy starting on the 29th–31st
failed with a constraint violation.

### 2.2 Short Months — the Effective Due Day
A tenancy starting on the 29th, 30th or 31st has no matching day in every month.
Rent is then due on the **last day of that month**:

```
effectiveDueDay(year, month) = min(rentDueDay, daysInMonth(year, month))
```

Every comparison against the due day, and every due-date construction, uses the
effective day, never the raw stored one: `effective_due_day()` in SQL (0011),
`effectiveDueDay()` in `tv-data.js`, `Tenant.dueDayIn()` in `tenant.dart`. A
tenancy starting 31 January is due 28 February (29 in a leap year), 31 March,
30 April. The SMS sweep fires on the same clamped day (§6.4).

### 2.3 Expected Rent Calculation
- `startDate`: Date tenant occupancy began (chosen by the landlord).
- `monthlyRent`: Agreed monthly rent amount (§2.6).
- `rentDueDay`: Derived per 2.1.
- **Rule:** rent is billed in advance. Each due date, starting with the start
  date itself, bills one month; any month or part of a month entered is payable.
- **Rule:** rent accrues while the tenancy lasts. An active tenancy accrues to
  today. An ended one stops the **day before** `lease_end_date`, the move-out
  date `vacate_tenant` stamps: the day the keys are handed back does not open
  another month. An ended tenancy with no move-out date on record accrues to
  today. Never later than today.

```dart
// How many of the tenancy's due dates fall on or before `on`.
dueDatesBy(on) = max(0,
    (on.year - startDate.year) * 12 + (on.month - startDate.month)
    + (on.day >= effectiveDueDay(on.year, on.month) ? 1 : 0));

// The last day rent accrues on.
accrualEnd = status == 'active' || leaseEndDate == null
    ? today
    : min(leaseEndDate - 1 day, today);

expectedRent = accrualEnd < startDate ? 0 : monthlyRent * dueDatesBy(accrualEnd);
```

Without the accrual end, a vacated tenant's "balance on exit" grew by a month's
rent every month, forever.

### 2.4 Balance Due & Overdue Evaluation
**Rent is what rent payments pay.** Only `completed` payments whose
`payment_type` is `rent` count (a payment with no type is rent). A deposit is
held, not earned; utility, penalty and "other" payments settle something else.
They are totalled on their own (`depositPaid`, `otherPaid`) and never move the
rent clock: a 300,000 deposit used to make a tenant look a month ahead. A voided
payment (status `cancelled`, `sop_payment_procedures.md` §3.4) counts for nothing.

```dart
rentPaid      = sum(p.amount for p in payments
                    if p.status == 'completed' && (p.payment_type ?? 'rent') == 'rent');
settledCredit = monthlyRent * settledMonths;     // legacy move-in credit, §3.4
balance       = max(0, expectedRent - rentPaid - settledCredit);
isOverdue     = status == 'active' && balance > 0;
```

A former tenant who left owing money has a balance, but is not "overdue" and is
not chased.

### 2.5 Status Values
**Stored** (`tenants.status`):
- **`active`**: set by `assign_tenant`. The tenancy is running and accrues rent.
- **`vacated`**: set by `vacate_tenant`, with `lease_end_date` stamped and the room released.
- **`evicted`**: allowed by the check constraint and treated like `vacated`; no flow in either app writes it yet.
- **`overdue`**, **`grace_period`**: legacy values still allowed by the check
  from 0001. Nothing writes them. Being behind is **derived** (`isOverdue`,
  §2.4), never stored, and there is no grace period.

**Shown** (`paymentStatusBadge`), checked in this order, so a tenant months in
arrears can never read "Payment Pending":
1. `vacated` → "Vacated"; `evicted` → "Evicted" (the balance is shown beside it).
2. `balance > 0` → "Overdue (n mo)", where `n = ceil(balance / monthlyRent)`.
3. no rent paid and no legacy move-in credit → "Payment Pending".
4. otherwise → "Up to date".

### 2.6 The Agreed Rent
1. Rent is agreed **per tenancy**, at assignment. `assign_tenant` writes it to
   `tenants.monthly_rent` and onto `rooms.rent_amount`
   (`sop_house_room_management.md` §3.4).
2. **It must be above zero** (`tenants_rent_positive`, 0023 §7). Rooms are
   provisioned unpriced, so the form used to arrive pre-filled with 0 and
   `assign_tenant` took it: a tenancy at zero accrues nothing, is never overdue
   and texts the tenant "rent is TZS 0". Checked when a tenancy is created, when
   its rent changes, and when an ended one is made current again. Vacated and
   evicted rows, and existing rows whose rent is not being touched, are left alone.
3. **It cannot be changed once rent has been paid.** Rent is not stored per
   month: every month of the tenancy is billed at today's `monthly_rent`, so
   changing it after rent payments exist would re-price months already paid
   for, and a tenant who is up to date would suddenly read as months behind. Once
   the tenancy has any completed rent payment, both clients lock the field and
   never send it: `hasRentPayments` / `editTenant` in `landing/assets/tv-actions.js`;
   `Tenant.rentLocked` / `toEditPatch()` in `lib/src/models/tenant.dart`, with
   `SupabaseTenantService` refusing a changed rent as `INVALID`. **To change the
   rent, vacate the tenant and re-assign them at the new rent.**
   The database enforces the same lock (0026, `tenants_lock_rent`): a signed-in
   client's change to `monthly_rent` is refused with `INVALID:` once a completed
   rent payment exists. Requests with no user (SQL editor, service role) can
   still correct a rent by hand.

---

## 3. Months Paid & the Paid-Through Date

### 3.1 Payment Buys Whole Months
What a tenant has paid in rent is converted into months of tenancy by dividing
it by the agreed monthly rent. This is the only place a payment becomes time:

```dart
monthsPaid = floor((rentPaid + settledCredit) / monthlyRent);   // 0 when monthlyRent <= 0
```

Only completed `rent` payments count (§2.4). A part-month remainder buys nothing:
it sits in the balance until it reaches a full month's rent. (Both clients hold
money to the cent and add a 1e-9 epsilon, so 99,999.99 / 33,333.33 does not
floor to 2.)

### 3.2 Paid Through / Next Due Date
`paidThroughDate` is the date the rent is settled up to, and it is also the date
the next rent falls due:

```dart
paidThroughDate = date(
  startDate.year,
  startDate.month + monthsPaid,
  effectiveDueDay(that year, that month)
);
```

It moves forward one month for every month's rent recorded, and is recomputed on
read; it is never stored. The month is normalised first, so the due day is
clamped against the month it lands in: three months from 31 January is 30 April
(`rent_paid_through()` in SQL, 0011).

### 3.3 There Is No Fixed Lease End
The landlord does not enter a lease end date. A tenancy runs for as long as it is
paid for, so what the app shows is the derived **paid-through** date of 3.2, not
a contract expiry.

`tenants.lease_end_date` is retained in the schema for one purpose only: `vacate_tenant`
stamps it with the date the tenant actually moved out. For an `active` tenant it
is always `null`. Rent accrues up to the day before it (§2.3), so a tenant who
leaves on their paid-through date leaves owing nothing more.

**Consequence for reporting:** "leases ending soon" is meaningless under this
model and is replaced by **rent running out soon**: active tenants whose
`paidThroughDate` falls inside the next 60 days.

### 3.4 Legacy Move-in Credit (`rent_settled_through`)
`tenants.rent_settled_through` (0018) means "rent is settled up to and including
this date without a payment row". Older Android builds wrote it when the first
month was handed over at the door. **New move-ins no longer write it**: ticking
"first month already paid" in the Flutter app now records a real rent payment
with a receipt number (`tenants_screen.dart`). Rows that carry it keep their
credit, counted identically everywhere:

```dart
dayAfter      = rentSettledThrough + 1 day;
settledMonths = dayAfter < startDate ? 0 : max(0, dueDatesBy(dayAfter) - 1);
```

"Settled through" is the day before a due date, so the months it covers are the
due dates up to the day after it, less the one that day opens. Counted from the
due dates rather than calendar days: the old Dart arithmetic credited two months
for one whenever a tenancy started after the 1st, and pushed a 29th–31st start
into the month after next. A tenancy with this credit is never "Payment Pending".

---

## 4. Edge Cases & Invariants
- **Advance Payments:** If a tenant pays 3 months upfront, `monthsPaid` is 3,
  `balance` is 0, the badge reads "Up to date", and `paidThroughDate` shifts 3
  months forward. No `rent_due` SMS is sent while nothing is owed (§6.4).
- **Partial Payments:** If rent is 300,000 and tenant pays 200,000, balance is
  100,000, `monthsPaid` is 0, and `paidThroughDate` does not move.
- **Never Negative:** Paying ahead is a credit, not a debt. `balance` is clamped
  at 0.
- **Deposits and other money:** never rent (§2.4).
- **Ended tenancies:** accrue to the day before move-out, so the balance on exit
  stays put (§2.3).
- **Voided payments:** count for nothing, in either app or in any SMS.
- **Three Implementations, One Rule:** the arithmetic in §2 and §3 exists in
  `lib/src/models/tenant.dart`, `landing/assets/tv-data.js` and
  `public.sms_rent_state()` (0024 §6, the source of every figure an SMS
  quotes), which builds on `effective_due_day()` and `rent_paid_through()`
  (0011). Changing one without the other two is a defect.
  `public.expected_rent()` (0011) survives only as a pure helper that
  `tools/verify_rpc_contract.mjs` compares against the JS formula. It counts to
  the server's `current_date` and knows nothing of payments or move-out, so
  nothing a landlord or tenant reads may come from it.
- **"Today":** the clients use the device's date; the SMS functions use
  Dar es Salaam's date, never the server's UTC date.

---

## 5. Utility Bills

### 5.1 What a Bill Is
One bill is one utility type (Water, Electricity…) for one month at one
property, split between tenants. `utility_bills.tenant_amounts` maps tenant id →
share and `tenant_paid_status` maps tenant id → paid flag (`gemini.md` §3.8).
A utility share is separate from rent: marking it paid creates no payment row
and never moves the rent balance. A payment recorded as type `utility` is "other"
money (§2.4).

### 5.2 Split Modes
The utility type's `billing_type` decides how a bill splits. The rules are pure
functions in `window.TVUtilitySplit` (`landing/assets/pages/utilities.js`), and
`lib/src/screens/utilities_screen.dart` with
`SupabaseUtilityService.splitEqually` follows the same rules, so a bill raised
on either side splits the same way.

| `billing_type` | Ticked to start | Each share | Total |
|---|---|---|---|
| `equalSplit` | everyone who lived there that month | `floor(total ÷ n)`; the shillings left over go one each to the first tenants in room order | entered |
| `fixedPerTenant` | everyone who lived there that month | the type's `default_amount` | `n × default_amount` |
| `customPerTenant` | everyone who lived there that month | typed per tenant (pre-filled with `default_amount` when set) | sum of the shares |
| `optInOnly` | nobody | equal split of the total between the ticked tenants, as `equalSplit` | entered |

In every mode a tenant can be unticked, every share is a **whole number of
shillings above zero**, and the shares add up **exactly** to the total.
Example: 100,000 between three tenants is 33,334 + 33,333 + 33,333 (the old
cent-level split was saved as 33,333 × 3 = 99,999).

**Room order** decides who gets the spare shillings, so both apps sort the same
way: by room number with digit runs compared as numbers (`A2` before `A10`),
tenants with no room last, then by name, then by id (`naturalCompare` /
`compareByRoom` in `utilities.js`; `lib/src/utils/natural_order.dart`).

Editing: a `fixedPerTenant` bill whose shares already differ, or a bill whose
type was deleted, is edited share by share as `customPerTenant`.

### 5.3 Who Can Be on a Bill
The tenants who lived in the property **during that month**: the tenancy started
on or before the month's last day and, if it has ended, ended on or after its
first day (`livedThere` / `tenantsForMonth` in `utilities.js`; `_livedThere` in
`utilities_screen.dart`). A tenant who moved out mid-month still owes their
share. The database accepts any tenant of the property, vacated ones included,
and refuses anyone else. Archived properties take no new bills.

### 5.4 Database Rules (0023 §5)
- **One month, one date.** `month` is stored as the 1st of the month: the
  `utility_bills_month` trigger truncates whatever date is sent, and existing
  rows were moved to the 1st.
- **One bill per utility type per month.** A second "Water, October" is refused
  in words, `INVALID: Water for October 2026 has already been raised. Open that bill instead of raising another.`,
  backed by the unique index `utility_bills_type_month_uniq` for two saves
  racing. **The index is only built when no duplicates already exist.** If
  applying 0023 prints the NOTICE about duplicates, merge or delete them and
  re-run 0023: until the index exists, neither it nor the trigger's check is
  enforced.
- **The shares are a real split** (`utility_bills_check_shares`): at least one
  share; every key a tenant of the bill's property; every value a number above
  zero with at most two decimals (numeric strings are stored as numbers); the
  shares add up to `total_amount` exactly; `utility_type_id`, when set, is one of
  the same property's types. It fires only when the shares, total, property or
  type are written, so marking a share paid is never refused because of a bill
  that predates these rules.
- **Whole shillings are the clients' rule** (`amountProblem` in `utilities.js`,
  `checkShares` in `supabase_utility_service.dart`). The database allows up to
  two decimals.

### 5.5 Marking a Share Paid
`set_utility_share_paid(p_bill_id, p_tenant_id, p_paid)` (0023) changes **one**
tenant's flag with `jsonb_set` inside the UPDATE, so it applies to whatever the
row holds at that moment. Both clients used to write back the whole map they had
read earlier, so two people marking two tenants at once erased each other. Both
now call the function, and fall back to re-read-then-write only while it does
not exist (before 0023 is applied).

### 5.6 Texting Each Tenant Their Share
"Text tenants their share" on a bill sends every tenant who still owes, and has a
phone number, an SMS of kind `utility_bill` through `sms-send`, naming the bill
(`bill_id`). The server reads the share from that bill, never from the browser
(§6). Sending stops at the first refusal that applies to everyone still to go
(`SMS_OFF`, `SMS_QUOTA`, `SMS_PLAN`, `TOO_MANY`).

### 5.7 The Legacy `utilities` Table
`public.utilities` is an orphaned table from the original ad-hoc schema: no
model, no code, RLS on with no policy (0004, 0010), so it is sealed to everyone.
The feature lives in `utility_types` and `utility_bills` (0003). Do not build on it.

---

## 6. Tenant SMS

### 6.1 The Pipeline
Every message is a row in `public.sms_messages`, written by exactly one function,
`sms_queue_internal()` (0024 §7), which holds every gate. Its callers:

| Kind | Sent by |
|---|---|
| `payment_received` | `tg_sms_payment_received`, when a completed payment lands |
| `welcome` | `tg_sms_welcome`, when a tenancy is created |
| `rent_due`, `rent_overdue` | `sweep_rent_sms()`, hourly (pg_cron `tv_sms_sweep`) |
| any kind, including `announcement` and `utility_bill` | a landlord pressing Send: the `sms-send` edge function calls `sms_request()` as service role |

The caller never supplies the phone number, the figures or, on the Free plan,
the wording: all of it is read from the database, keyed off a tenant the caller
must own. `sms-dispatch` is the only thing that reads the queue and the only
holder of the Mmoja password. pg_cron kicks it every 5 minutes
(`kick_sms_dispatch`, only when something is queued or sending) and `sms-send`
kicks it straight after a manual send. Delivery reports arrive on `sms-dlr`.
The approved sender ID is `TENANCY`.

### 6.2 The Gates, in Order
A blocked automatic send leaves a row with status `skipped`, a `skip_code` and a
plain sentence in `error`, so the landlord can see on the SMS page why a tenant
was not texted. A blocked manual send returns `CODE: sentence` from `sms-send`
and leaves no row, so a script hammering `sms-send` cannot fill the table.

1. **Landlord's switch** `sms_settings.enabled` (default off) → `SMS_OFF`. A
   template switched off stops automatic sends of that kind only.
2. **Wording.** Free plan: the standard wording (`default_sms_body`) whatever
   the stored template says, and **no announcements** (`SMS_PLAN`). Paid plans:
   their own templates, and announcements of up to 2 SMS (306 GSM-7 characters,
   or 134 with emoji or letters outside the basic alphabet). Templates are cut to
   3 SMS. On every plan each `{placeholder}` value is cleaned: one line, links
   stripped, at most 40 characters, so a Free account cannot write its own
   message one tenant name at a time. Curly quotes, long dashes and non-breaking
   spaces become their GSM-7 equivalents before anything is measured.
3. **Service kill switch** `app_settings.sms_enabled = 'false'` → `SMS_OFF`.
4. **Recipient** → `SMS_NUMBER`: never a sample tenant from `seed_demo_data()`
   (an `@example.co.tz` email or one of its 12 phone numbers); must have a phone
   number; must normalise to a **Tanzanian mobile**, `^255[67][0-9]{8}$`.
5. **Double tap** (manual only): the same text to the same tenant within 10
   minutes returns the message already queued or sent.
6. **Plan quota** → `SMS_QUOTA` (§6.3).
7. **Service-wide cap** `app_settings.sms_global_daily_cap` (default 3,000 in
   any rolling 24 hours, all landlords together) → `TOO_MANY`.

Sends for one landlord queue on an advisory lock, so two cannot both squeeze
under the quota.

### 6.3 Quotas
By the landlord's effective plan (`effective_plan`), from `public.plans` (0024 §1):

| Plan | `sms_monthly_quota` | `sms_daily_cap` (rolling 24 h) |
|---|---|---|
| Free | 30 | 15 |
| Basic | 150 | 50 |
| Pro | 600 | 200 |
| Enterprise | 3,000 | 1,000 |

- The month is the **calendar month in Dar es Salaam**: it resets on the 1st at 00:00 EAT.
- **Counted:** `queued`, `sending`, `sent`, `delivered`, `undelivered`
  (a queued row is a reservation). **Not counted:** `skipped` (never queued)
  and `failed` (Mmoja never accepted it).
- **A message counts once**, however many SMS parts it takes; `segments`
  records the parts for the operator.
- `-1` is unlimited, `0` none. Change a quota with an `UPDATE` on `public.plans`;
  re-running 0024 keeps it. `sms_monthly` in `tv-config.js` is display only.

### 6.4 The Sweep (`sweep_rent_sms`, hourly)
- Runs at each landlord's `sms_settings.send_hour` in Dar es Salaam (default 09),
  for active tenants with a phone number, in properties that are not archived,
  whose landlord has SMS on, never for sample tenants. It does nothing while the
  kill switch is off.
- Figures come from `sms_rent_state()`, the same rent-only balance the apps show (§4).
- **`rent_due`** goes out on the **clamped** due day, so a tenancy due on the
  29th–31st is reminded on the last day of a short month. Only to a tenant with
  something to pay: a prepaid tenant gets no reminder. Not on the day they moved
  in (the welcome text already gave the terms), and at most once in 20 hours.
- **`rent_overdue`** repeats every `overdue_every_days` (default 7; 0 switches
  the repeat off) while there is a balance and the tenant is past their
  paid-through date.
- A `skipped` row counts as "already tried", so a tenant over quota is not
  retried, and logged again, every hour.
- Each tenant is attempted in its own block: one bad row is logged and skipped
  rather than aborting the hour for every landlord.

### 6.5 The Automatic Texts
- **Receipt** (`payment_received`): completed payments only, with the rent-only
  balance. **Not for a payment dated more than 3 days ago**: that is history
  being typed in, and texting it would surprise the tenant and burn quota. Never
  for sample data. A text that will not queue never rolls back the payment.
- **Welcome**: only for an active tenancy that started within the last 14 days,
  not for a landlord entering the tenants they already have.

### 6.6 Dispatch, Retries and Delivery
- `claim_sms_batch()` (service role only): puts rows left in `sending` for over
  10 minutes back to `queued` with one more attempt (`failed` after three);
  drops rows queued more than 24 hours ago (`skipped`, `EXPIRED`: "rent is due
  today" is wrong two days later); re-checks the kill switch, the landlord's
  switch and the number; then claims up to 25 rows (at most 100), oldest first,
  `FOR UPDATE SKIP LOCKED`.
- `sms-dispatch` **needs a bearer key**: the project's service role key (what
  `tools/_sms_vault.mjs` stores in Vault as `sms_dispatch_key` for the cron job)
  or `SMS_DISPATCH_SECRET` (20+ characters). Compared in constant time; with no
  key configured every call is refused. Its JWT gate is off
  (`tools/deploy_functions.mjs`), so this comparison is the lock. Mmoja's "S"
  means submitted, not delivered; a number the gateway calls invalid fails at
  once, anything else is retried up to 3 attempts.
- `sms-dlr` **needs its secret**: the callback URL `sms-dispatch` hands Mmoja
  carries `?k=MMOJA_DLR_SECRET` (16+ characters). Without the secret every report
  is ignored; the comparison is constant-time; it always answers 200; and it can
  only label a row we already sent.

### 6.7 Operator Switches (SQL editor)
`public.app_settings` is readable only by SECURITY DEFINER functions; no client
can read or change it.

```sql
-- stop every SMS, at once, for everyone
update public.app_settings set value = 'false', updated_at = now() where key = 'sms_enabled';
-- the service-wide 24-hour cap (-1 = unlimited)
update public.app_settings set value = '1000', updated_at = now() where key = 'sms_global_daily_cap';
```
