# SOP: Payment Procedures & Receipts

## 1. Goal & Scope
Defines how transactions are recorded, reconciled, and audited within the Supabase database, supporting both direct manual entries (cash, bank transfer, manual mobile money reference) and pluggable digital gateway checkouts.

---

## 2. Payment Transaction Lifecycle

```
   ┌──────────────┐
   │  initiated   │ (Checkout launched / prompt sent)
   └──────┬───────┘
          │
          ├─────────────────────────┐
          ▼                         ▼
   ┌──────────────┐          ┌──────────────┐
   │  completed   │          │    failed    │
   └──────┬───────┘          └──────────────┘
          │
          ▼
   ┌──────────────┐
   │   receipt    │ (Generated & linked to payment)
   │  generated   │
   └──────────────┘
```

---

## 3. Transaction Invariants
1. **Immutability:** Once a payment is set to `completed`, its amount and associated tenant/room cannot be altered.
2. **Receipt Numbering Format:**
   `REC-YYYYMMDD-XXXX` (e.g. `REC-20260908-0104`)
3. **Tenant Balance Deduction:**
   Every `completed` payment immediately updates the tenant's `total_paid` ledger and recalibrates `balance_due`.

---

## 4. Payment Methods Supported
- `cash` (Direct collection with instant receipt)
- `mpesa` (M-Pesa reference code / STK Push)
- `tigopesa` (TigoPesa reference / prompt)
- `airtelmoney` (Airtel Money reference)
- `bank_transfer` (Direct deposit reference)
- `pesapal` (Online card/mobile gateway checkout)
- `stripe` (Credit/debit card gateway checkout)

---

## 5. Receipt Payload Specification
- Property name & address
- Room number
- Tenant full name & phone
- Payment date & time
- Payment method & transaction reference
- Amount paid (Formatted with currency, e.g., `TZS 250,000`)
- Remaining balance or next due date
