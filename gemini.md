# Project Constitution: Upgraded Tenant Vision App

## 1. Project Map & State Tracking
- **Root Directory:** `c:\Users\LENOVO\GLSDYNESS\new_tenant_vision_app\upgraded tenant app`
- **Current Phase:** Phase 7: Launch hardening (migrations 0023–0026 written; apply pending)
- **Target Outputs:** Cross-platform Flutter Application (Android APK + Responsive Web App), the static web app on Cloudflare Pages (`node tools/build_site.mjs` → `dist/`) & Supabase Backend

---

## 2. Behavioral Rules & Operating Principles
1. **The "Data-First" Rule:**
   - No code or scripts in `tools/` may be authored until the JSON Data Schema is defined and confirmed in this document.
   - All input and output payload shapes between the frontend, payment gateway, and Supabase must strictly conform to the schemas defined below.
2. **SOP-First Architecture:**
   - When business logic, rental calculations, or payment workflows change, update the SOP markdown file in `architecture/` before modifying code.
3. **Execution Separation (The 3-Layer Build):**
   - **Layer 1: Architecture (`architecture/`)**: Standard Operating Procedures (SOPs) defining business rules, rental logic, and payment state machines.
   - **Layer 2: Navigation**: Routing, state management (Provider), and workflow orchestration.
   - **Layer 3: Tools (`tools/`)**: Deterministic scripts for database migrations, seed data, payment verification, and automated testing using `.tmp/` for intermediates.
4. **Self-Annealing Repair Loop:**
   - When any tool or service fails:
     1. Analyze stack trace without guessing.
     2. Patch the code/script.
     3. Test to verify resolution.
     4. Document findings in `architecture/` to prevent recurrence.
5. **Architectural Invariants:**
   - Supabase PostgreSQL is the single source of truth for all transactional and rental data.
   - Secrets, API keys, and access tokens must reside in `.env` and environment variables.
   - All intermediate scraping, export, and temporary assets must be stored strictly in `.tmp/`.
   - **A rule a client could bypass lives in the database** (a trigger, a constraint or a `SECURITY DEFINER` function), so the web app, the Flutter app and anyone holding the public key meet the same answer. Client-side checks only decide what to say before asking (migration 0023).
   - **Refusals a person can meet read `CODE: plain sentence`** (§3.13). Clients branch on the code and show only the sentence.
   - **Money arithmetic has three implementations that must agree**: `landing/assets/tv-data.js`, `lib/src/models/tenant.dart` and `public.sms_rent_state()` (`architecture/sop_rental_billing.md` §4).

---

## 3. JSON Data Schemas (Input / Output Payloads)

### 3.1 House Payload Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HouseSchema",
  "type": "object",
  "required": ["id", "name", "location", "address", "property_type", "total_rooms"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "landlord_id": { "type": "string", "format": "uuid" },
    "name": { "type": "string", "minLength": 1, "maxLength": 100 },
    "location": { "type": "string" },
    "address": { "type": "string" },
    "description": { "type": ["string", "null"] },
    "image_url": { "type": ["string", "null"], "format": "uri" },
    "property_type": {
      "type": "string",
      "enum": ["storey", "single", "whole_house"],
      "description": "storey = multi-floor block; single = one ground-level house of rooms; whole_house = the whole house let as one unit"
    },
    "floor_count": { "type": "integer", "minimum": 1, "default": 1 },
    "total_rooms": { "type": "integer", "minimum": 1 },
    "occupied_rooms": { "type": "integer", "minimum": 0 },
    "has_utilities": { "type": "boolean", "default": false },
    "archived_at": {
      "type": ["string", "null"], "format": "date-time",
      "description": "Set by archive_property (0018, refused while any room is occupied), cleared by restore_property. An archived house keeps its rooms, tenancies, payments and receipts, but counts for nothing in the plan limits, occupancy or any list of current properties. A house with tenants or payments can only be archived, never deleted (HAS_HISTORY, 0023)."
    },
    "archived_reason": { "type": ["string", "null"] },
    "created_at": { "type": "string", "format": "date-time" },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.2 Room Payload Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "RoomSchema",
  "type": "object",
  "required": ["id", "house_id", "room_number", "rent_amount", "status"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "house_id": { "type": "string", "format": "uuid" },
    "room_number": { "type": "string" },
    "floor": { "type": ["string", "null"] },
    "rent_amount": {
      "type": "number", "minimum": 0,
      "description": "Asking price, not money. 0 = unpriced (rooms are provisioned unpriced); overwritten by assign_tenant with the rent agreed."
    },
    "deposit_amount": { "type": "number", "minimum": 0, "default": 0 },
    "status": {
      "type": "string",
      "enum": ["vacant", "occupied", "maintenance", "reserved"]
    },
    "description": { "type": ["string", "null"] },
    "created_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.3 Tenant Payload Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "TenantSchema",
  "type": "object",
  "required": ["id", "house_id", "room_id", "first_name", "last_name", "monthly_rent", "start_date"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "user_id": { "type": ["string", "null"], "format": "uuid" },
    "house_id": { "type": "string", "format": "uuid" },
    "room_id": {
      "type": ["string", "null"], "format": "uuid",
      "description": "A room in house_id (tenants_room_in_house, 0023). Cleared by vacate_tenant so the room can be let again; a former tenant's last room is read off their latest payment."
    },
    "first_name": { "type": "string" },
    "last_name": { "type": "string" },
    "email": { "type": ["string", "null"], "format": "email" },
    "phone": { "type": ["string", "null"], "description": "Texted only if it normalises to a Tanzanian mobile, 255[67]XXXXXXXX." },
    "national_id": { "type": ["string", "null"] },
    "emergency_contact": { "type": ["string", "null"] },
    "photo_url": { "type": ["string", "null"], "description": "Storage path in the private tenant-photos bucket (0018), signed on demand. Not a URL." },
    "monthly_rent": {
      "type": "number", "exclusiveMinimum": 0,
      "description": "Agreed per tenancy at assignment. Must be > 0 for a running tenancy: checked on create, on a rent change and on reactivation (tenants_rent_positive, 0023); vacated/evicted rows and untouched existing rows are exempt. Both clients lock it once the tenancy has any completed rent payment: to change it, vacate and re-assign. The lock is client-side only."
    },
    "rent_due_day": {
      "type": "integer", "minimum": 1, "maximum": 31,
      "description": "DERIVED, never entered: the day-of-month of start_date. Set by assign_tenant and re-derived by the tenants_sync_due_day trigger whenever start_date changes. The check allowed only 1-28 until 0023. In months with fewer days, billing uses min(rent_due_day, daysInMonth)."
    },
    "start_date": { "type": "string", "format": "date" },
    "lease_end_date": {
      "type": ["string", "null"], "format": "date",
      "description": "NOT a contract expiry and never entered by the landlord. Null while the tenant is active; stamped by vacate_tenant with the move-out date. Rent accrues until the day BEFORE it. The forward-looking figure is the derived paid-through date."
    },
    "rent_settled_through": {
      "type": ["string", "null"], "format": "date",
      "description": "LEGACY (0018). Rent settled up to and including this date without a payment row, as older Android builds recorded a first month paid at the door. No longer written: new move-ins record a real rent payment. Rows that carry it are credited dueDatesBy(date + 1 day) - 1 months of rent."
    },
    "status": {
      "type": "string",
      "enum": ["active", "overdue", "grace_period", "vacated", "evicted"],
      "description": "Written: active (assign_tenant) and vacated (vacate_tenant). evicted is allowed but no flow writes it. overdue and grace_period are legacy values nothing writes: being behind is derived (active and balance_due > 0), never stored."
    },
    "total_paid": {
      "type": "number", "readOnly": true,
      "description": "DERIVED on read, never stored: completed payments of type rent only (a payment with no type is rent). Deposits and utility/penalty/other payments are totalled separately and never move the rent clock."
    },
    "balance_due": {
      "type": "number", "minimum": 0, "readOnly": true,
      "description": "DERIVED: max(0, expected rent to the accrual end - total_paid - legacy settled credit). architecture/sop_rental_billing.md §2.3-2.4."
    },
    "next_due_date": {
      "type": "string", "format": "date", "readOnly": true,
      "description": "Derived on read, never stored. Equals the paid-through date: start_date + floor((total_paid + settled credit) / monthly_rent) months, on the effective due day of the month it lands in."
    },
    "created_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.4 Payment Transaction Request & Callback Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "PaymentTransactionSchema",
  "type": "object",
  "required": ["id", "tenant_id", "amount", "currency", "payment_method", "status"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "tenant_id": { "type": "string", "format": "uuid" },
    "house_id": {
      "type": "string", "format": "uuid",
      "description": "The tenant's property when the payment was made (payments_match_tenant, 0023). A receipt names this, not wherever the tenant is now."
    },
    "room_id": {
      "type": ["string", "null"], "format": "uuid",
      "description": "The tenant's room when the payment was made; null for a payment from a tenant who had already moved out."
    },
    "amount": { "type": "number", "minimum": 0.01 },
    "currency": { "type": "string", "default": "TZS" },
    "payment_type": {
      "type": "string",
      "enum": ["rent", "deposit", "utility", "penalty", "other"],
      "description": "Only rent moves the rent balance and the paid-through date; a missing type is read as rent."
    },
    "payment_method": {
      "type": "string",
      "enum": ["pesapal", "stripe", "mpesa", "tigopesa", "airtelmoney", "bank_transfer", "cash"]
    },
    "status": {
      "type": "string",
      "enum": ["initiated", "pending", "completed", "failed", "cancelled"],
      "description": "record_payment writes completed. cancelled = VOIDED by the landlord: the row and its receipt number are kept, marked void, and it counts for nothing. Payments are voided, never deleted."
    },
    "reference": { "type": "string" },
    "order_tracking_id": { "type": ["string", "null"] },
    "payment_date": {
      "type": "string", "format": "date-time",
      "description": "When the money was received. Decides the receipt number's date (in Africa/Dar_es_Salaam), and no receipt SMS is sent for a payment dated more than 3 days ago."
    },
    "receipt_number": {
      "type": ["string", "null"],
      "pattern": "^REC-\\d{8}-\\d{4,}$",
      "description": "Allocated by the payments_receipt_number trigger (0023) for every completed payment that arrives without one, from payment_date in Africa/Dar_es_Salaam. Globally unique. Never composed by a client."
    },
    "receipt_url": { "type": ["string", "null"], "format": "uri" },
    "notes": { "type": ["string", "null"] },
    "raw_gateway_response": { "type": ["object", "null"] },
    "created_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.5 Payment Gateway Webhook / Callback Shape
Pesapal IPN (`pesapal-ipn`). Treated as a hint: the order it names is looked up and
Pesapal is asked, over an authenticated call, whether it was paid.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "PaymentWebhookCallbackSchema",
  "type": "object",
  "required": ["OrderTrackingId", "OrderMerchantReference", "Status"],
  "properties": {
    "OrderTrackingId": { "type": "string" },
    "OrderMerchantReference": { "type": "string" },
    "OrderNotificationType": { "type": "string" },
    "Status": { "type": "string", "enum": ["COMPLETED", "FAILED", "PENDING", "INVALID"] },
    "StatusCode": { "type": "integer" },
    "Amount": { "type": "number" },
    "Currency": { "type": "string" },
    "PaymentMethod": { "type": "string" },
    "ConfirmationCode": { "type": "string" },
    "PaymentAccount": { "type": "string" }
  }
}
```

AzamPay callback (`azampay-callback`). Accepted only on a URL carrying
`?k=<AZAMPAY_CALLBACK_SECRET>`, compared in constant time; refused (503) while the
secret is unset; body capped at 16 KB.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AzamPayCallbackSchema",
  "type": "object",
  "required": ["utilityref", "transactionstatus"],
  "properties": {
    "msisdn": { "type": "string", "description": "The handset that approved, e.g. 0748100100." },
    "amount": { "type": ["string", "number"], "description": "Must equal the order's amount; missing means refused." },
    "message": { "type": "string" },
    "utilityref": { "type": "string", "description": "Our merchant_reference, echoed back." },
    "operator": { "type": "string", "enum": ["Airtel", "Tigo", "Halopesa", "Azampesa", "Mpesa"] },
    "reference": { "type": "string", "description": "AzamPay's transaction id; required on a success; one per order." },
    "transactionstatus": { "type": "string", "description": "'success' is the only status that can lead to a grant." },
    "submerchantAcc": { "type": "string" }
  }
}
```

### 3.6 Property Creation Payload Schema
Input to `create_property_with_rooms`. A property is provisioned with its
rentable spaces in one atomic call — see `architecture/sop_house_room_management.md` §3.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "CreatePropertyPayloadSchema",
  "type": "object",
  "required": ["name", "location", "address", "property_type", "units_per_floor"],
  "properties": {
    "name": { "type": "string", "minLength": 1 },
    "location": { "type": "string" },
    "address": { "type": "string" },
    "description": { "type": ["string", "null"] },
    "has_utilities": { "type": "boolean", "default": false },
    "property_type": { "type": "string", "enum": ["storey", "single", "whole_house"] },
    "units_per_floor": {
      "type": "array",
      "items": { "type": "integer", "minimum": 1, "maximum": 200 },
      "minItems": 1,
      "maxItems": 50,
      "description": "One element per floor, holding that floor's rentable-space count. storey: one element per floor. single: exactly one element (the room count). whole_house: forced to [1]. At most 50 floors, 200 spaces on a floor and 2000 in total, or TOO_MANY (0023). A multi-floor storey block with a floor of 100+ units is numbered floor*1000+unit. The house and every room count against the landlord's plan (PLAN_LIMIT)."
    },
    "default_rent": { "type": "number", "minimum": 0, "default": 0, "description": "Accepted, never sent: rooms are provisioned unpriced." },
    "default_deposit": { "type": "number", "minimum": 0, "default": 0, "description": "Accepted, never sent." }
  }
}
```

### 3.7 Utility Type Schema
`public.utility_types` (0003). One per utility a property bills.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "UtilityTypeSchema",
  "type": "object",
  "required": ["id", "house_id", "name", "billing_type"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "house_id": { "type": "string", "format": "uuid", "description": "Deleted with the house." },
    "name": { "type": "string", "description": "Water, Electricity, Trash, ..." },
    "icon": { "type": ["string", "null"], "description": "Icon key, e.g. droplet, zap." },
    "billing_type": {
      "type": "string",
      "enum": ["equalSplit", "fixedPerTenant", "customPerTenant", "optInOnly"],
      "default": "equalSplit",
      "description": "How each bill splits (architecture/sop_rental_billing.md §5.2). equalSplit: floor(total / n), spare shillings one each to the first tenants in natural room order. fixedPerTenant: default_amount each. customPerTenant: typed per tenant. optInOnly: nobody ticked to start; the total is split equally between the tenants ticked."
    },
    "default_amount": {
      "type": ["number", "null"],
      "description": "numeric(14,2). The amount each tenant owes for fixedPerTenant; the pre-filled share for customPerTenant; unused otherwise."
    },
    "is_active": { "type": "boolean", "default": true, "description": "Inactive types are not offered on new bills; their bills stay." },
    "created_at": { "type": "string", "format": "date-time" },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.8 Utility Bill Schema
`public.utility_bills` (0003, rules from 0023 §5). One bill for one utility type
for one month, split between the tenants who lived there that month.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "UtilityBillSchema",
  "type": "object",
  "required": ["id", "house_id", "utility_type_name", "month", "total_amount", "tenant_amounts", "tenant_paid_status"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "house_id": { "type": "string", "format": "uuid" },
    "utility_type_id": {
      "type": ["string", "null"], "format": "uuid",
      "description": "Set null if the type is deleted; the bill stays. When set, one of the same property's types. With month, unique (utility_bills_type_month_uniq): one bill per type per month. The index is only built when no duplicates exist; until then neither it nor the trigger check is enforced."
    },
    "utility_type_name": { "type": "string", "description": "Copied from the type, so a bill keeps its name after its type is renamed or deleted." },
    "month": {
      "type": "string", "format": "date", "pattern": "^\\d{4}-\\d{2}-01$",
      "description": "Always the 1st of the month: the utility_bills_month trigger truncates whatever date is sent."
    },
    "total_amount": {
      "type": "number", "exclusiveMinimum": 0,
      "description": "numeric(14,2), at most 999,999,999,999. Equals the sum of tenant_amounts exactly. Clients send whole shillings."
    },
    "tenant_amounts": {
      "type": "object",
      "minProperties": 1,
      "propertyNames": { "format": "uuid" },
      "additionalProperties": { "type": "number", "exclusiveMinimum": 0, "multipleOf": 0.01 },
      "description": "tenant id -> share. Every key a tenant of this property (vacated tenants included); every share > 0 with at most two decimals (the clients allow whole shillings only); the shares add up to total_amount exactly (utility_bills_check_shares). Numeric strings are stored as numbers."
    },
    "tenant_paid_status": {
      "type": "object",
      "propertyNames": { "format": "uuid" },
      "additionalProperties": { "type": "boolean" },
      "description": "tenant id -> paid. Changed one key at a time by set_utility_share_paid(p_bill_id, p_tenant_id, p_paid) (0023). Never write the whole map from a client's copy."
    },
    "notes": { "type": ["string", "null"] },
    "created_at": { "type": "string", "format": "date-time" },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.9 Plan Schema
`public.plans` (0014; SMS columns 0024). The authoritative prices and limits:
readable by anyone, writable by nobody through the API. The display copies
(`TV_PLANS` in `landing/assets/tv-config.js`, the Flutter plans screen) only
decide what a card looks like.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "PlanSchema",
  "type": "object",
  "required": ["key", "name", "price_monthly", "price_yearly", "max_properties", "max_rooms", "sms_monthly_quota", "sms_daily_cap", "is_purchasable"],
  "properties": {
    "key": { "type": "string", "enum": ["free", "basic", "pro", "enterprise"] },
    "name": { "type": "string" },
    "price_monthly": { "type": "number", "minimum": 0, "description": "TZS: 0 / 10,000 / 25,000 / 50,000." },
    "price_yearly": { "type": "number", "minimum": 0, "description": "TZS, ten months for twelve: 0 / 100,000 / 250,000 / 500,000." },
    "max_properties": {
      "type": "integer", "minimum": -1,
      "description": "-1 = unlimited. 1 / 3 / 10 / -1. Enforced by houses_plan_limit (0023), counting the landlord's non-archived houses."
    },
    "max_rooms": {
      "type": "integer", "minimum": -1,
      "description": "-1 = unlimited. In total, across non-archived houses: 5 / 15 / 60 / -1. Enforced by rooms_plan_limit and, on restore, houses_plan_limit (0023)."
    },
    "sms_monthly_quota": {
      "type": "integer", "minimum": -1,
      "description": "NEW in 0024. SMS per calendar month in Africa/Dar_es_Salaam (resets on the 1st); -1 = unlimited, 0 = none. 30 / 150 / 600 / 3000. Enforced by sms_queue_internal()."
    },
    "sms_daily_cap": {
      "type": "integer", "minimum": -1,
      "description": "NEW in 0024. SMS per rolling 24 hours; -1 = unlimited, 0 = none. 15 / 50 / 200 / 1000."
    },
    "sort_order": { "type": "integer" },
    "is_purchasable": {
      "type": "boolean",
      "description": "Whether the checkout functions sell this plan online. FALSE on every plan at launch (0023 §6): online payment is off and plans are granted by hand with admin_grant_plan(). Re-running 0014 sets it back to true on the paid plans; re-running 0023 sets it false."
    },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```
Which plan a landlord may use is `public.effective_plan(uid)`: `profiles.plan_type`
if it is basic, pro or enterprise **and** `subscription_end_date` is in the
future, otherwise `free`. Limits, quotas and both clients go by it, never by
`plan_type` alone.

### 3.10 App Settings Schema
`public.app_settings` (0024). Operator switches, one row per key. RLS on with no
policy and no grants: read only by `SECURITY DEFINER` functions
(`public.app_setting()`), changed only in the SQL editor.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AppSettingSchema",
  "type": "object",
  "required": ["key", "value", "updated_at"],
  "properties": {
    "key": { "type": "string", "enum": ["sms_global_daily_cap", "sms_enabled"] },
    "value": {
      "type": "string",
      "description": "Text. sms_global_daily_cap: an integer, SMS for all landlords together in any rolling 24 hours; -1 = unlimited; default '3000' (a non-numeric value reads as 3000); reaching it refuses with TOO_MANY. sms_enabled: 'true' (default); 'false', 'off', '0' or 'no' stops all queueing and sending (SMS_OFF)."
    },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.11 SMS Message Schema
`public.sms_messages` (0019; additions 0024). The queue and the log in one row.
Written only by `sms_queue_internal()` and the dispatcher; a landlord can SELECT
their own rows (RLS) and never write them.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "SmsMessageSchema",
  "type": "object",
  "required": ["id", "landlord_id", "kind", "phone", "body", "status", "attempts", "queued_at"],
  "properties": {
    "id": { "type": "string", "format": "uuid", "description": "Also sent to Mmoja as uid, so a delivery report can only label a row we created." },
    "landlord_id": { "type": "string", "format": "uuid" },
    "tenant_id": { "type": ["string", "null"], "format": "uuid" },
    "house_id": { "type": ["string", "null"], "format": "uuid" },
    "kind": {
      "type": "string",
      "enum": ["rent_due", "rent_overdue", "payment_received", "welcome", "announcement", "utility_bill"],
      "description": "utility_bill is NEW in 0024 (a tenant's share of a utility bill; also added to sms_templates)."
    },
    "phone": { "type": "string", "description": "Normalised 255XXXXXXXXX, no '+'. Only ^255[67][0-9]{8}$ (a Tanzanian mobile) is ever sent. May be '' on a skipped row." },
    "body": { "type": "string", "description": "The final text, GSM-cleaned. Empty on an SMS_PLAN skip." },
    "status": {
      "type": "string",
      "enum": ["queued", "sending", "sent", "failed", "delivered", "undelivered", "skipped"],
      "description": "skipped is NEW in 0024: not sent, with skip_code and error saying why. Counted against quotas: queued, sending, sent, delivered, undelivered. Not counted: skipped, failed."
    },
    "skip_code": {
      "type": ["string", "null"],
      "enum": ["SMS_OFF", "SMS_PLAN", "SMS_NUMBER", "SMS_QUOTA", "TOO_MANY", "EXPIRED", "INVALID", null],
      "description": "NEW in 0024. Why a skipped message was not sent; the plain sentence is in error. EXPIRED: queued over 24 hours. INVALID: set by sms-dispatch for an empty or over-long body."
    },
    "segments": {
      "type": ["integer", "null"], "minimum": 0,
      "description": "NEW in 0024. SMS parts the body costs (GSM-7: 160, or 153 each once split; Unicode: 70, or 67 each). At most 2 for an announcement, 3 for a template. A message counts once against a quota however many parts it has."
    },
    "claimed_at": {
      "type": ["string", "null"], "format": "date-time",
      "description": "NEW in 0024. When a dispatcher took the row. A row left in sending for 10 minutes is put back by claim_sms_batch(), or failed after 3 attempts."
    },
    "attempts": { "type": "integer", "minimum": 0, "maximum": 3 },
    "provider_message_id": { "type": ["string", "null"] },
    "dlr_status": { "type": ["string", "null"], "description": "Mmoja's DLRStatus as reported to sms-dlr." },
    "error": { "type": ["string", "null"], "description": "The sentence the landlord reads: why it was skipped, or why it failed. Gateway text is never shown raw." },
    "cost": { "type": ["number", "null"] },
    "queued_at": { "type": "string", "format": "date-time" },
    "sent_at": { "type": ["string", "null"], "format": "date-time" },
    "delivered_at": { "type": ["string", "null"], "format": "date-time" }
  }
}
```

### 3.12 Subscription Order Schema
`public.subscription_orders` (0013, 0014, 0017; provider `manual` in 0023; rate
limits and atomic confirmation in 0025). One attempt to pay for a plan. Clients
SELECT their own and never write (0023). Orders are written only by
`open_subscription_order()`, `confirm_subscription_order()`, `admin_grant_plan()`,
`billing_housekeeping()` and the gateway functions (service role).
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "SubscriptionOrderSchema",
  "type": "object",
  "required": ["id", "user_id", "plan_type", "billing_period", "amount", "merchant_reference", "status", "provider"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "user_id": { "type": "string", "format": "uuid" },
    "plan_type": { "type": "string", "enum": ["basic", "pro", "enterprise"] },
    "billing_period": { "type": "string", "enum": ["monthly", "yearly"] },
    "amount": { "type": "number", "exclusiveMinimum": 0, "description": "TZS, read from public.plans by the server, never from a client. The list price on a manual grant." },
    "provider": {
      "type": "string",
      "enum": ["pesapal", "azampay", "manual"],
      "description": "manual is NEW in 0023: a plan granted by hand with admin_grant_plan() after an offline payment, filed as a completed order so 0015's clean-up never mistakes it for a self-upgrade."
    },
    "environment": {
      "type": ["string", "null"], "enum": ["live", "sandbox", null],
      "description": "From the function's PESAPAL_ENV / AZAMPAY_ENV. Only a live order grants a plan (confirm_subscription_order, 0025) unless ALLOW_SANDBOX_GRANTS=true on staging. Manual orders are live."
    },
    "status": {
      "type": "string",
      "enum": ["pending", "completed", "failed", "cancelled", "invalid"],
      "description": "cancelled: closed unpaid after 24 hours by billing_housekeeping(). invalid: refused by confirm_subscription_order() (sandbox, missing or wrong amount, duplicate gateway reference) or a confirmation that did not match the order."
    },
    "merchant_reference": {
      "type": "string",
      "description": "Ours, unique. TV-<ms>-<8 hex> for gateway orders (AzamPay echoes it as utilityref); MANUAL-YYYYMMDD-HHMMSS-<8 hex> for manual grants."
    },
    "pesapal_tracking_id": { "type": ["string", "null"] },
    "gateway_txn_id": { "type": ["string", "null"], "description": "The gateway's own reference. Unique per provider: one gateway transaction pays for one order." },
    "payer_msisdn": { "type": ["string", "null"], "description": "AzamPay: the handset pushed (07XXXXXXXX). At most 3 pushes per number in any 30 minutes (open_subscription_order)." },
    "confirmed_at": {
      "type": ["string", "null"], "format": "date-time",
      "description": "When the order was settled: verified with the gateway, granted by hand, or closed unpaid. Every callback checks it first, so once set a late callback changes nothing."
    },
    "gateway_note": {
      "type": ["string", "null"], "maxLength": 500,
      "description": "On a refused order, a sentence for the landlord. Pesapal review labels (REVERSED, FAILED AFTER COMPLETION, PAID AFTER CLOSE) are prefixed for the owner."
    },
    "created_at": { "type": "string", "format": "date-time" },
    "updated_at": { "type": "string", "format": "date-time" }
  }
}
```
At most 3 orders per landlord may be `pending` in any 30 minutes; the fourth is
refused `TOO_MANY` (`architecture/sop_payment_procedures.md` §6.10).

### 3.13 Error Contract
Every refusal a person can meet that the database raises, or an edge function
returns, reads `<CODE>: <plain sentence>`. Edge functions answer
`{ "error": "CODE: sentence" }` (the checkout functions also send `code` and
`message` separately) with a 4xx/5xx status. Clients show the sentence and keep
the code to branch on: `TVData.errorInfo()` / `normalizeError()` in
`landing/assets/tv-data.js` (`err.tvCode`, `err.message`), and `AppError` in
`lib/src/utils/app_errors.dart`.
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "CodedErrorSchema",
  "type": "string",
  "pattern": "^[A-Z_]{3,}: .+$",
  "examples": ["PLAN_LIMIT: Your Free plan allows 1 property. Contact us to upgrade."]
}
```

| Code | Raised by | Means |
|---|---|---|
| `PLAN_LIMIT` | `houses_plan_limit`, `rooms_plan_limit` (0023) | the landlord's effective plan does not allow it |
| `HAS_HISTORY` | `houses_guard_delete` (0023) | the property has tenants or payments: archive it instead |
| `INVALID` | 0023 triggers and functions, `admin_grant_plan`, `sms-send`, the checkout functions | the data does not add up |
| `TOO_MANY` | `create_property_with_rooms` (size), `open_subscription_order` (rate, HTTP 429), the SMS service cap | a request too big or too frequent |
| `SMS_OFF` | `sms_queue_internal` / `sms-send` (409) | the landlord's SMS switch or the service kill switch is off |
| `SMS_PLAN` | same (403) | announcements are not in the Free plan |
| `SMS_NUMBER` | same (422) | no number, not a Tanzanian mobile, or a sample tenant |
| `SMS_QUOTA` | same (429) | the plan's monthly quota or 24-hour cap is used up |
| `PAYMENTS_OFF` | `azampay-checkout`, `pesapal-checkout`, `TVData.startCheckout`, Flutter `SubscriptionService` | online payment is off, or a checkout cannot start for reasons on our side |

For raw database failures with no code of ours, the web derives `DUPLICATE`,
`INVALID`, `IN_USE`, `PERMISSION`, `NOT_FOUND`, `SESSION`, `NETWORK` and `TIMEOUT`
(`tv-data.js`). Some older RPC sentences carry no code (for example
`archive_property`'s "Move the n remaining tenant(s) out before archiving this
property."); they are shown as written.

### 3.14 Legacy Tables
- **`public.utilities` — unused.** An orphaned table from the original ad-hoc
  schema: no model, no code, RLS on with no policy (0004, 0010), so it is sealed
  to everyone. Utilities live in `utility_types` (§3.7) and `utility_bills`
  (§3.8). Do not read, write or build on it.

---

## 4. Maintenance & Version Log
- **2026-09-08 (Protocol 0 & Phase 1):** Memory initialized (`task_plan.md`, `findings.md`, `progress.md`). Blueprint schemas for House, Room, Tenant, Payment, and Webhook confirmed.
- **2026-09-08 (Phase 2):** Live Supabase PostgreSQL connection verified with 5 tables (`houses`, `rooms`, `tenants`, `payments`, `utilities`). Handshake test script passed 100%.
- **2026-09-08 (Phase 3):** Authored Layer 1 SOPs (`sop_house_room_management.md`, `sop_rental_billing.md`, `sop_payment_procedures.md`). Built models and reactive services (`SupabaseHouseService`, `SupabaseTenantService`, `SupabasePaymentService`).
- **2026-09-08 (Phase 4):** Completed Material 3 responsive UI across Executive Dashboard, Properties/Rooms, Tenant Ledger, and Payment Procedures.
- **2026-09-08 (Phase 5):** Completed diagnostic check (`flutter analyze`: 0 errors, 0 warnings). Compiled Flutter Web (`build/web`) and Flutter Android APK (`build/app/outputs/flutter-apk/app-debug.apk`). Web server running at `http://localhost:8085`.
- **2026-09-15 (Phase 6: Capacity-First Provisioning):** Property creation now declares its type (`storey` / `single` / `whole_house`) and its rentable capacity, and provisions the matching vacant Rooms atomically (`create_property_with_rooms`, migration 0011). `rent_due_day` became a derived value — the day-of-month of the tenancy start date — and the manual lease-end date was replaced by the derived paid-through date (`start_date + floor(total_paid / monthly_rent)` months). See `architecture/sop_house_room_management.md` §3 and `architecture/sop_rental_billing.md` §2.1–§3.3.
- **2026-09-15 (Receipt Number Allocation):** Fixed two pre-existing collision bugs against the global `payments_receipt_number_uniq` index. `next_receipt_number()` was `SECURITY INVOKER`, so its `max()` over `payments` was RLS-filtered to the caller's own rows while the constraint is global; and `seed_demo_data()` still used a random 4-digit suffix. Numbers are now allocated from `public.receipt_counters` (one row per day, atomic upsert) by a `SECURITY DEFINER` function that also verifies each candidate against `payments`. Migration 0012, plus the seed in 0005.
- **2026-11-14 (Phase 7: Launch Hardening — migrations 0023–0025 written, not yet applied):** The rules strangers could bypass moved into the database, and refusals now read `CODE: sentence` (§3.13). **0023:** due day 1–31; plan limits enforced from `public.plans` via `effective_plan()` (archived houses excluded; sample data exempt for its own transaction); daily `billing_housekeeping()` at 00:05 EAT (`tv_billing_daily`); delete refused with `HAS_HISTORY` once a property has tenants or payments, archive instead; utility bills filed under the 1st, one per type per month, shares positive, summing exactly, flipped one at a time by `set_utility_share_paid()`; clients can no longer write `subscription_orders`, provider `manual` added and `admin_grant_plan()` for offline payments; every paid plan `is_purchasable = false`; running tenancies need rent > 0; linked rows must agree; receipt numbers allocated by trigger from `payment_date` in Dar es Salaam; avatars no longer listable; `EXECUTE` revoked from every function the clients do not call. **0024:** SMS through Mmoja with every gate in `sms_queue_internal()`: per-plan quotas (`plans.sms_monthly_quota` / `sms_daily_cap`), `app_settings` (global cap, kill switch), Tanzanian mobiles only, Free plan standard wording and no announcements, sample tenants never texted, `skipped` rows with `skip_code`, `segments`, `claimed_at`, the `utility_bill` kind, the web's rent arithmetic in `sms_rent_state()`, and `claim_sms_batch()` with a reaper and 24-hour expiry. **0025:** `open_subscription_order()` (3 pending per landlord, 3 pushes per phone, per 30 minutes) and `confirm_subscription_order()` (live orders only, amount and reference checked, order and plan in one transaction). Schemas §3.7–§3.14 added; the Tenant and Payment schemas now describe rent-only balances, voided payments and the legacy settled credit. See `progress.md` §29 and the three SOPs.
