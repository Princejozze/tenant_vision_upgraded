# Project Constitution: Upgraded Tenant Vision App

## 1. Project Map & State Tracking
- **Root Directory:** `c:\Users\LENOVO\GLSDYNESS\new_tenant_vision_app\upgraded tenant app`
- **Current Phase:** Phase 1: Blueprint (Data-First Schema Definition & Architecture)
- **Target Outputs:** Cross-platform Flutter Application (Android APK + Responsive Web App) & Supabase Backend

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

---

## 3. JSON Data Schemas (Input / Output Payloads)

### 3.1 House Payload Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HouseSchema",
  "type": "object",
  "required": ["id", "name", "location", "address", "total_rooms"],
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "landlord_id": { "type": "string", "format": "uuid" },
    "name": { "type": "string", "minLength": 1, "maxLength": 100 },
    "location": { "type": "string" },
    "address": { "type": "string" },
    "description": { "type": ["string", "null"] },
    "image_url": { "type": ["string", "null"], "format": "uri" },
    "total_rooms": { "type": "integer", "minimum": 1 },
    "occupied_rooms": { "type": "integer", "minimum": 0 },
    "has_utilities": { "type": "boolean", "default": false },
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
    "rent_amount": { "type": "number", "minimum": 0 },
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
    "room_id": { "type": "string", "format": "uuid" },
    "first_name": { "type": "string" },
    "last_name": { "type": "string" },
    "email": { "type": ["string", "null"], "format": "email" },
    "phone": { "type": ["string", "null"] },
    "national_id": { "type": ["string", "null"] },
    "emergency_contact": { "type": ["string", "null"] },
    "monthly_rent": { "type": "number", "minimum": 0 },
    "rent_due_day": { "type": "integer", "minimum": 1, "maximum": 31, "default": 1 },
    "start_date": { "type": "string", "format": "date" },
    "lease_end_date": { "type": ["string", "null"], "format": "date" },
    "status": {
      "type": "string",
      "enum": ["active", "overdue", "grace_period", "vacated", "evicted"]
    },
    "total_paid": { "type": "number", "default": 0.0 },
    "balance_due": { "type": "number", "default": 0.0 },
    "next_due_date": { "type": "string", "format": "date" },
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
    "house_id": { "type": "string", "format": "uuid" },
    "room_id": { "type": "string", "format": "uuid" },
    "amount": { "type": "number", "minimum": 0.01 },
    "currency": { "type": "string", "default": "TZS" },
    "payment_type": {
      "type": "string",
      "enum": ["rent", "deposit", "utility", "penalty", "other"]
    },
    "payment_method": {
      "type": "string",
      "enum": ["pesapal", "stripe", "mpesa", "tigopesa", "airtelmoney", "bank_transfer", "cash"]
    },
    "status": {
      "type": "string",
      "enum": ["initiated", "pending", "completed", "failed", "cancelled"]
    },
    "reference": { "type": "string" },
    "order_tracking_id": { "type": ["string", "null"] },
    "payment_date": { "type": "string", "format": "date-time" },
    "receipt_number": { "type": ["string", "null"] },
    "receipt_url": { "type": ["string", "null"], "format": "uri" },
    "notes": { "type": ["string", "null"] },
    "raw_gateway_response": { "type": ["object", "null"] },
    "created_at": { "type": "string", "format": "date-time" }
  }
}
```

### 3.5 Payment Gateway Webhook / Callback Shape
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

---

## 4. Maintenance & Version Log
- **2026-09-08 (Protocol 0 & Phase 1):** Memory initialized (`task_plan.md`, `findings.md`, `progress.md`). Blueprint schemas for House, Room, Tenant, Payment, and Webhook confirmed.
- **2026-09-08 (Phase 2):** Live Supabase PostgreSQL connection verified with 5 tables (`houses`, `rooms`, `tenants`, `payments`, `utilities`). Handshake test script passed 100%.
- **2026-09-08 (Phase 3):** Authored Layer 1 SOPs (`sop_house_room_management.md`, `sop_rental_billing.md`, `sop_payment_procedures.md`). Built models and reactive services (`SupabaseHouseService`, `SupabaseTenantService`, `SupabasePaymentService`).
- **2026-09-08 (Phase 4):** Completed Material 3 responsive UI across Executive Dashboard, Properties/Rooms, Tenant Ledger, and Payment Procedures.
- **2026-09-08 (Phase 5):** Completed diagnostic check (`flutter analyze`: 0 errors, 0 warnings). Compiled Flutter Web (`build/web`) and Flutter Android APK (`build/app/outputs/flutter-apk/app-debug.apk`). Web server running at `http://localhost:8085`.
