# SOP: Payment Procedures & Receipts

## 1. Goal & Scope
Defines how transactions are recorded, reconciled, and audited within the Supabase database: rent and other tenant payments, recorded by the landlord as direct manual entries (cash, bank transfer, a mobile-money reference), with numbered receipts (§2–§5); and the landlord's own subscription to Tenant Vision, granted by hand at launch and by a payment gateway once online payment is switched on (§6).

Refusals a person can meet read `CODE: plain sentence` (`gemini.md` §3.13). The codes used here are `PAYMENTS_OFF`, `TOO_MANY` and `INVALID`.

---

## 2. Payment Transaction Lifecycle

```
   ┌──────────────┐
   │  initiated   │ (Checkout launched / prompt sent: reserved for
   └──────┬───────┘  gateway-collected rent, which does not exist yet)
          │
          ├─────────────────────────┐
          ▼                         ▼
   ┌──────────────┐          ┌──────────────┐
   │  completed   │          │    failed    │
   └──────┬───────┘          └──────────────┘
          │  receipt number allocated by trigger (§3.2)
          ▼
   ┌──────────────┐
   │  cancelled   │ (voided: stops counting, keeps its receipt number, §3.4)
   └──────────────┘
```

Every tenant payment today is recorded by the landlord through `record_payment`
(cash, M-Pesa or other mobile-money reference, bank transfer) and is written
directly as `completed`. Tenant Vision does not collect rent online.

---

## 3. Transaction Invariants
1. **Immutability:** Once a payment is `completed`, its amount and its tenant
   cannot be altered, and neither app offers an edit. A mistake is voided (§3.4)
   and recorded again. Its property and room are held to its tenant's by
   `payments_match_tenant` (0023 §8, `sop_house_room_management.md` §2). The
   database enforces this too (0026): signed-in clients have no DELETE on
   `payments` and may UPDATE only `status`, and `payments_void_only` lets that
   update move a payment from `completed` to `cancelled` and nothing else.
   Requests with no user (SQL editor, service role, cron) are not limited, and
   cascades from deleting a house or an account still remove payments.
2. **Receipt Numbering Format:**
   `REC-YYYYMMDD-XXXX` (e.g. `REC-20260908-0104`), where `YYYYMMDD` is the date
   of the **payment** in **Africa/Dar_es_Salaam**, not the date the row was
   written, and `XXXX` is that day's allocation counter, zero-padded to at
   least four digits.

   **Numbers are allocated by a trigger, never guessed.** `payments_receipt_number`
   (0023 §9) numbers every `completed` payment that arrives without one, from
   `payment_date` converted to Dar es Salaam, whoever wrote it:
   `record_payment()`, the demo seed or a direct insert, and a payment whose
   status becomes `completed` later. Before 0023, `record_payment()` numbered by
   the server's UTC write date, so a payment taken at 01:30 in Dar es Salaam
   carried yesterday's date and one back-dated a week carried today's. A number
   the writer supplies is kept, and the global unique index still guards it.

   The allocator, `public.next_receipt_number(date)` (migration 0012), takes
   numbers from `public.receipt_counters`, one row per day, via a single atomic
   upsert. Since 0023 no client role may call it: only the trigger allocates.
   Rules that follow from `payments_receipt_number_uniq` being a **global** unique index:
   - The allocator must be `SECURITY DEFINER`. Uniqueness is a portfolio-wide
     property, and a `SECURITY INVOKER` function counting `payments` sees only
     the caller's own rows behind the `payments_owner` policy, so it would hand
     every new landlord `REC-<today>-0001`.
   - Nothing may compose a receipt number by hand: not the clients, not the
     demo seed (which since 0023 writes payments without numbers, so each is
     numbered from its own date). A random suffix collides roughly every ~100
     receipts a day.
   - Never `lpad()` the sequence to a fixed width: `lpad()` truncates, so past
     9999 it reissues a number already given out. Pad below 4 digits, and let
     the suffix grow above them.

   Gaps are acceptable: a rolled-back payment consumes a number. Duplicates are
   not: they abort the landlord's payment.
3. **Balances are derived, never stored.** A `completed` payment of type `rent`
   moves the tenant's rent balance and paid-through date on the next read; a
   deposit, utility, penalty or "other" payment is totalled separately and never
   moves the rent clock (`sop_rental_billing.md` §2.4). There is no stored
   `total_paid` to keep in step.
4. **Void, never delete.** A receipt is a numbered record, so a payment recorded
   by mistake is **voided**: its status becomes `cancelled` (allowed by
   `payments_status_check`, 0001). It stops counting towards any balance in
   either app and in every SMS, its receipt stays on record marked void, and its
   number is never reused, instead of leaving a hole in the sequence nobody can
   explain later. The web's only action is Void (`voidPayment` in
   `landing/assets/tv-actions.js`, via `TVData.voidPayment`); the Flutter app
   shows voided payments stamped void. There is no delete action in either app,
   and since 0026 the database refuses a signed-in client's DELETE on payments.

---

## 4. Payment Methods Supported
`payments_method_check` (0001) allows:
- `cash` (Direct collection with instant receipt)
- `mpesa` (M-Pesa reference code)
- `tigopesa` (TigoPesa reference)
- `airtelmoney` (Airtel Money reference)
- `bank_transfer` (Direct deposit reference)
- `pesapal`, `stripe` (reserved for gateway-collected rent; not used)

Payment types (`payments_type_check`): `rent`, `deposit`, `utility`, `penalty`, `other`.

---

## 5. Receipt Payload Specification
The web modal and print view (`showReceipt` in `landing/assets/tv-actions.js`)
and the Flutter dialog and PDF (`lib/src/services/receipt_service.dart`) carry
the same facts, each stated once:
- **Issuer:** the property's name and address. The receipt goes from a landlord to their tenant; Tenant Vision appears once, in the colophon ("Recorded in Tenant Vision").
- **Where the money was paid:** the payment's **own** property and room, never wherever the tenant is now. A vacated tenant has no room at all, so a receipt reprinted after move-out would otherwise read "Room —".
- Receipt number and payment date & time.
- The payment type as the heading ("Rent receipt", "Deposit receipt"): a deposit receipt and a rent receipt are not the same promise.
- Tenant full name & phone; payment method & transaction reference (rows with no content are left out).
- Amount paid, formatted with currency (`TZS 250,000`), **with the figure repeated in words**.
- **"Balance after this payment"**: rent receipts only, and only when it can be known, which is when this is the tenant's latest rent payment and no rent has fallen due since. Anything else would print a figure that was never true on the day.
- **Stamp: "Payment received"**, never "Paid in full". A receipt records money received, not that nothing is owed; a part payment is still a payment. A voided payment is stamped **"Void — payment cancelled"**.
- A scannable Code 128 barcode of the receipt number.

The text a tenant receives by SMS when a payment lands is the `payment_received` message, with the rent-only balance (`sop_rental_billing.md` §6.5).

---

## 6. Subscription Payments

Landlords pay for their own plan. This is **separate from rent**: rent still lands
in `payments` via `record_payment`. A subscription lands in `subscription_orders`
and changes `profiles.plan_type`, `billing_period` and `subscription_end_date`.

**At launch, online payment is OFF** (§6.11). The owner takes payment offline
(M-Pesa or bank transfer) and grants the plan by hand with `admin_grant_plan()`
(§6.12). The gateway code below stays deployed and hardened for the day AzamPay
live access arrives; nothing in it can grant a plan while every paid plan has
`is_purchasable = false`.

### 6.1 Why a server sits in the middle
The gateways need a key and a secret. Neither client can hold one: a browser
bundle is readable in the network tab, and an APK is a zip file. Both clients
therefore call **Supabase Edge Functions**, which also give the callbacks a
permanent public HTTPS URL without any extra hosting or tunnel.

**AzamPay** is the default gateway (`TVData.startCheckout`). Its MNO flow is a
**push**: we send a phone number and an amount, the handset gets a USSD prompt,
and the person approves it there. **Pesapal** is still deployed and still works
(`{gateway:'pesapal'}`); it is a **redirect** to a hosted payment page.

```
web (landing/)    ─┐                ┌─ open_subscription_order (pending, rate-limited)
                    ├─→ azampay-checkout ─→ AzamPay ─→ USSD prompt on the handset
Flutter (Android) ─┘   pesapal-checkout ─→ Pesapal ─→ redirect_url ─→ hosted page

AzamPay ──callback?k=…──→ azampay-callback ─┐
Pesapal ──IPN──────────→ pesapal-ipn ──asks Pesapal to confirm──┤
                                            └─→ confirm_subscription_order
                                                (order + plan, one transaction)
```

### 6.2 The two things never taken from a client
1. **Who they are.** The user id comes from the caller's JWT, never the body.
2. **What it costs.** The amount is read from `public.plans` by the function.
   A client sends a plan key and a billing period, nothing more.

Both checkout functions enforce both. A Pesapal `return_url` from the caller is
honoured only on the site's own origin (`SITE_URL`), so the checkout cannot be
used as an open redirect, and live never returns anyone to localhost or plain http.

### 6.3 Arriving back is not payment
`payment-return.html` and the Flutter sheet **decide nothing**. A person
reaches them by closing the payment window, pressing back, or typing the URL.
They watch the order row and report what the callback wrote. The plan is
granted whether or not anybody returns.

AzamPay's checkout answers `{"success": true, "transactionId": "…"}`, which means
"the push was accepted", **not** "paid": the person has not typed their PIN and
may never do so. The order stays `pending`; only `azampay-callback` may complete it.

### 6.4 The callbacks are public, and assume they are being lied to
Both are deployed with the gateway's JWT check off, because AzamPay's and
Pesapal's servers hold no Supabase session (`tools/deploy_functions.mjs`).
Safety does not come from the caller.

**`azampay-callback`** (`supabase/functions/azampay-callback/index.ts`):
- **Shared secret, failing closed.** The callback URL is registered in the
  AzamPay portal as `…/azampay-callback?k=<AZAMPAY_CALLBACK_SECRET>`. With the
  secret unset every callback is refused with 503: an endpoint that grants plans
  has to fail closed. The `?k=` value is compared in **constant time** (both
  sides hashed with SHA-256), **before** the body is read or anything is
  written, so a stranger cannot even fill the log table.
- The body is capped at 16 KB and written raw to `gateway_callbacks` before it
  is interpreted, so a callback that hits a bug is replayable by hand.
- A success must say `transactionstatus: success`, name AzamPay's transaction
  reference, and carry an amount equal to the order's. A missing amount is a
  refusal, not a skipped check.
- AzamPay's transaction-inquiry endpoint is **not a gate**: it is not in the
  published API, and its answers could not be read reliably. It is called after
  the decision and kept in `gateway_callbacks.verified` as an audit record only.

**`pesapal-ipn`** (`supabase/functions/pesapal-ipn/index.ts`):
- Pesapal cannot carry a secret of ours, so the notification is only used to
  **look up** an order, by `merchant_reference` and tracking id together.
  Whether it was paid is then asked of Pesapal over an authenticated
  `GetTransactionStatus` call. A forged notification buys nothing.
- A completed status that names another currency than `TZS`, or another
  merchant reference than this order's, marks the order `invalid` for review.

**Both:**
- The environment variable (`AZAMPAY_ENV`, `PESAPAL_ENV`) must say exactly
  `live` or `sandbox`; unset means sandbox, and anything else (`Live`,
  `production`, a typo) makes the function refuse with 503 instead of quietly
  meaning sandbox.
- The grant itself happens **only** in `confirm_subscription_order` (§6.9).
- A business refusal ("already applied", "amount mismatch", "test payment")
  answers **200**, because a retry would not change the answer and a gateway
  retrying forever hides the real failures. A fault on our side answers **500**
  so the gateway tries again; the transaction rolled back, so nothing was
  half-written. Internal error text never goes into a reply.

### 6.5 Status mapping — use `status_code`, not the prose
`GetTransactionStatus` answers **200 with an error object** for an order that
has not been paid yet ("Pending Payment") and for an unrecognised tracking id
("Invalid order id provided"). Treating either as an exception makes the IPN
return 500 for the most ordinary outcome there is, and Pesapal then retries a
merely-unpaid order until it gives up. Matching the prose against "invalid" or
"failed" is worse still: it marks a live order dead while the customer is
typing their PIN.

| `status_code` | Meaning | Order becomes |
|---|---|---|
| 1 | COMPLETED | `completed`, plan granted (through §6.9) |
| 2 | FAILED | `failed` |
| 3 | REVERSED | `failed` if still open; flagged **REVERSED** for review if it was already completed (§6.14) |
| 0 | nothing paid yet | stays `pending` |

### 6.6 Sandbox and live
`PESAPAL_ENV` / `AZAMPAY_ENV` decide the host (`cybqa.pesapal.com` vs
`pay.pesapal.com`; `sandbox.azampay.co.tz` vs `checkout.azampay.co.tz`) and are
recorded on every order as `environment`, so a test order can never be mistaken
for a real one.

**A sandbox order never grants a plan.** Sandbox money is available to anyone
with a sandbox account, and before 0025 a sandbox payment granted a real plan
exactly as a live one did. Only a staging deployment may set
`ALLOW_SANDBOX_GRANTS=true`; `tools/deploy_functions.mjs` prints a loud warning
when it does. In production leave it unset.

**The callback URLs must be public; the return URL need not be.** The return URL
is a redirect in the landlord's own browser. The callbacks are called by the
gateways' servers and are the edge functions' own URLs.

### 6.7 Operating it
```
node tools/deploy_functions.mjs            deploy every function and sync secrets
node tools/deploy_functions.mjs --secrets  only sync the secrets
node tools/deploy_functions.mjs --list     what is deployed, and its verify_jwt
node tools/watch_payments.mjs --follow     the last orders and plans, live (read-only)
```
`tools/verify_payments.mjs` and `tools/verify_azampay.mjs` exercise checkout
against the sandboxes. They predate 0023/0025 and only pass on a staging
project where plans are purchasable and `ALLOW_SANDBOX_GRANTS=true`
(`tools/README.md`).

### 6.8 A plan is granted in exactly three places
`profiles.plan_type`, `subscription_status`, `billing_period` and
`subscription_end_date` record what someone has paid for. Only these write them:

| Writer | When |
|---|---|
| `confirm_subscription_order()` (0025) | a gateway callback has proved a live payment (§6.9) |
| `admin_grant_plan()` (0023) | the owner grants a plan by hand after an offline payment (§6.12) |
| `billing_housekeeping()` (0023) | nightly, to move lapsed plans back to Free (§6.13) |

**What a landlord may use is `public.effective_plan(uid)`**, never `plan_type`
alone: a paid plan counts only while `subscription_end_date` is in the future.
The plan limits (`sop_house_room_management.md` §3.5), the SMS quotas
(`sop_rental_billing.md` §6.3) and both clients (`TVData.effectivePlan`) go by
it, so a plan stops working the moment it lapses, whether or not the nightly job
has run.

**RLS alone does not keep clients out of these columns.** A policy is row-level
by definition: `profiles_update_own` (0004) correctly says "only your own row"
and says nothing about *which columns*, and for a while one request with an
ordinary user token was a free Enterprise plan:

```http
PATCH /rest/v1/profiles?id=eq.<own uid>
Authorization: Bearer <user jwt>
{"plan_type":"enterprise","subscription_status":"active"}
```

Column-level `GRANT`s are the missing half, and they compose with RLS: the grant
decides which columns `authenticated` may write at all, the policy still decides
which row. Migration 0015 does this and 0017 re-asserts it.

**Orders are written only by the server.** Since 0023 clients can read their own
orders and cannot insert or update any: the insert policy from 0013 let a
signed-in user file orders at any price, even marked `completed`, in the one
table that records money. Both checkout functions write orders with the service
role through `open_subscription_order` (§6.10).

**The rule:** when adding a column to `profiles` that the system treats as an
entitlement, add it to the *revoked* set, never to the granted list in 0015.
`tools/verify_payments.mjs` §6 asserts each billing column is refused and that
ordinary profile editing still works.

### 6.9 Confirming an order is one transaction
`public.confirm_subscription_order(p_order_id, p_amount, p_provider_ref, p_note, p_allow_sandbox)`
(0025) is the **only** path from "the gateway says it was paid" to a plan.
Service role only; both callbacks call it once they have authenticated the gateway.

Until 0025 each callback confirmed in two PostgREST round trips (stamp the order,
then write the profile), which had three faults: if the second write failed the
customer had paid and the plan never arrived; the new end date was computed from
a profile read outside any lock, so two orders for one landlord confirming at
once both extended from the same date; and JavaScript's `setMonth()` overflowed,
so 31 January + 1 month came out as 3 March. (The `.select()` claim added in
September, progress §27, closed the double grant but not these.)

In one transaction it:
1. locks the order `FOR UPDATE`;
2. **refuses an order already confirmed** (`confirmed_at` set): gateways retry,
   and a replay must never add a second month. The order's `status` is returned
   so the caller can tell "already paid" (`completed`) from "closed unpaid"
   (`cancelled` by §6.13) and flag the second for review;
3. **refuses anything that is not a live order**, unless `p_allow_sandbox`
   (the callbacks pass `ALLOW_SANDBOX_GRANTS === 'true'`). The test is
   `environment is not distinct from 'live'`, so an order with no environment
   is refused too;
4. **refuses a missing amount**, and an amount that is not the order's amount;
5. **refuses a gateway reference already used by another order** (one gateway
   transaction pays for one order), as an answer rather than as the unique-index
   exception the gateway would retry forever;
6. marks the order `completed` with `confirmed_at` and `gateway_txn_id`, locks
   the profile row and extends `subscription_end_date` from **whichever is
   later: now, or a paid plan that has not run out** (renewing early never
   shortens what was paid for). It adds one month or one year **on the
   Dar es Salaam calendar**, so a month from 31 January is 28/29 February. Both
   writes land, or neither does. A second order for the same landlord waits on
   the profile lock and then extends from the first one's new end date.

| `outcome` | Order becomes | `granted` |
|---|---|---|
| `granted` | `completed` | true |
| `already_confirmed` | unchanged | false |
| `not_found` | — | false |
| `sandbox_not_granted` | `invalid` | false |
| `amount_missing` / `amount_mismatch` | `invalid` | false |
| `duplicate_reference` | `invalid` | false |

A refused order's `gateway_note` is written for the landlord, who sees it on the
payment page ("…so your plan was not changed. Contact us with this reference.").
The technical detail stays in `gateway_callbacks` and the function log.

### 6.10 Opening an order: rate limits
`public.open_subscription_order(...)` (0025, service role only) writes the
`pending` order **before** any gateway is called, so a callback can never arrive
for an order this system has no memory of. It writes the price the checkout
function read from `public.plans`; it does not decide it.

It also stops push-prompt bombing (a signed-in caller making a stranger's handset
ring, as often as they liked):
- at most **3 pending orders per landlord** created in any 30 minutes;
- at most **3 push requests per phone number** in any 30 minutes, whatever
  became of them (a declined prompt still rang somebody's phone).

The fourth is refused with `TOO_MANY: …`, which the checkout functions return as
HTTP 429. The counts happen in the database under per-landlord and per-phone
advisory locks, because a count followed by an insert is a race: ten parallel
requests would all count zero. An order whose gateway call then fails is marked
`failed` at once, so a pending row keeps meaning "waiting for a person" and an
orphan does not lock the landlord out for half an hour.

### 6.11 Online payment is off at launch
Three switches, all off, and all three are needed to sell online:

| Switch | Where | Effect while off |
|---|---|---|
| `plans.is_purchasable = false` on every paid plan | database (0023 §6) | both checkout functions answer `PAYMENTS_OFF: Online payment isn't available yet. Contact us to upgrade.` (403) before touching a gateway |
| `TV_CONFIG.PAYMENTS_ENABLED = false` | `landing/assets/tv-config.js` | `TVData.startCheckout` refuses with `PAYMENTS_OFF` without a request; every upgrade button becomes "Contact us to upgrade" (WhatsApp, with a `mailto:` fallback, from `SUPPORT_WHATSAPP` / `SUPPORT_EMAIL`) |
| `AppConfig.paymentsEnabled` (default false) | Flutter, `lib/src/services/app_config.dart`; build with `--dart-define=PAYMENTS_ENABLED=true` | `SubscriptionService.startCheckout` refuses with `PAYMENTS_OFF`; the plans screen offers "Contact us" |

To sell online again: AzamPay live credentials and `AZAMPAY_ENV=live`,
`AZAMPAY_CALLBACK_SECRET` set and the callback URL registered with `?k=`,
`ALLOW_SANDBOX_GRANTS` unset, `node tools/deploy_functions.mjs`; then flip the
web and Flutter switches and run, in the SQL editor,
`update public.plans set is_purchasable = true where key in ('basic', 'pro', 'enterprise');`

Re-running migrations moves this switch: re-running **0014** turns purchasing
back **on** for every paid plan, and re-running **0023** turns it **off** again.
`tools/apply_migrations.mjs` never re-runs an applied file unless named.

`PAYMENTS_OFF` is also the code for a checkout that cannot start for reasons on
our side (missing credentials, a gateway that did not answer): the landlord is
told online payment is not available right now, and the detail goes to the log.

### 6.12 Manual plan grants
After an offline payment, in the Supabase SQL editor:

```sql
select public.admin_grant_plan('landlord@example.com', 'pro', 1, 'M-Pesa QX12AB34');
select public.admin_grant_plan('landlord@example.com', 'basic', 12);   -- a year
```

- Plans `basic`, `pro` or `enterprise`; 1–60 months; the account is found by
  its sign-in email.
- Extends from whichever is later, now or a paid plan that has not run out, on
  the Dar es Salaam calendar: the same rule as §6.9. Any multiple of 12 months is
  filed as yearly.
- Files a `completed` order with provider **`manual`**, environment `live`, the
  list price from `public.plans` as the amount and a `MANUAL-YYYYMMDD-HHMMSS-…`
  reference, so a re-run of 0015 (which puts every paid plan with no completed
  order back on Free) can never mistake the grant for the self-upgrade hole it
  closed.
- Not callable over the API by anyone, the service role included.
- The web reads a fresh profile before its plan pre-checks, so a grant made
  while the landlord's page is open takes effect on their next add.

### 6.13 Plans run out: `billing_housekeeping()`
`effective_plan()` already treats a lapsed plan as Free the moment it lapses.
The pg_cron job `tv_billing_daily` runs `public.billing_housekeeping()` every day
at **00:05 Dar es Salaam time** (21:05 UTC) so the stored rows say so too:
- a paid `plan_type` whose end date has passed, or that never had one, goes back
  to `free` / `inactive`, with `billing_period` cleared and
  `subscription_end_date` kept as the record of when it lapsed;
- a checkout order still `pending` after 24 hours becomes `cancelled`, with
  `confirmed_at` stamped, so a callback that turns up later is a no-op (§6.9 step 2).

It returns what it changed. Run it once by hand right after applying 0023
(`select public.billing_housekeeping();`): it moves paid plans with no or a past
end date to Free, and any genuine one must then be re-granted with
`admin_grant_plan()`.

### 6.14 What needs a person
Nothing below is undone or granted automatically. Every case is logged by the
function (`console.error`, in the Supabase function logs). In addition,
`azampay-callback` writes the label into the note of that callback's
`gateway_callbacks` row, and `pesapal-ipn` writes `REVERSED`, `FAILED AFTER
COMPLETION` and `PAID AFTER CLOSE` into the order's `gateway_note` and a
`gateway_callbacks` row, once per order however often Pesapal repeats itself.
A refused order's own `gateway_note` carries the sentence written for the
landlord (§6.9).

| Label | Means | What to do |
|---|---|---|
| `REVIEW MANUALLY` | a success with no transaction reference, no usable amount, the wrong amount, a reference already used, or a Pesapal confirmation that does not match the order (currency or reference) | check the gateway dashboard; if the money arrived, `admin_grant_plan()` |
| `REVERSED` / `FAILED AFTER COMPLETION` | Pesapal reports a completed order reversed or failed | a reversal is a dispute, and a dispute is a conversation before it is a downgrade; the plan is **not** changed automatically |
| `PAID AFTER CLOSE` | a success for an order `billing_housekeeping()` had already closed unpaid | no plan was granted; if the money arrived, `admin_grant_plan()` |

`node tools/watch_payments.mjs` shows recent orders and plans, read-only.
