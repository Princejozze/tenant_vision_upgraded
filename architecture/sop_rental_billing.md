# SOP: Tenant Rental & Billing Lifecycle

## 1. Goal & Scope
Defines the deterministic calculations for tenant leases, monthly expected rent, balance tracking, and overdue status transitions.

---

## 2. Core Billing Rules

### 2.1 Expected Rent Calculation
- `startDate`: Date tenant occupancy began.
- `monthlyRent`: Agreed monthly rent amount.
- `rentDueDay`: Day of the month on which rent is due (default: 1 or matching `startDate.day`).
- **Rule:** Any active month or part of a month entered is counted as a payable month.
```dart
monthsElapsed = (currentDate.year - startDate.year) * 12 + (currentDate.month - startDate.month);
if (currentDate.day >= rentDueDay) {
  monthsElapsed += 1;
}
expectedRent = monthlyRent * max(0, monthsElapsed);
```

### 2.2 Balance Due & Overdue Evaluation
```dart
balance = expectedRent - totalPaid;
isOverdue = balance > 0;
```

### 2.3 Status Values:
- **`active`**: `balance <= 0` (Paid on time or in advance).
- **`grace_period`**: Within 3 days past due date if configured.
- **`overdue`**: `balance > 0` past due date.
- **`vacated`**: Tenant moved out and room vacated.

---

## 3. Next Due Date Calculation
- Next due date is computed based on how many months have been covered by `totalPaid`:
```dart
monthsPaid = floor(totalPaid / monthlyRent);
coverageUntilDate = DateTime(startDate.year, startDate.month + monthsPaid, rentDueDay);
```

---

## 4. Edge Cases & Invariants
- **Advance Payments:** If a tenant pays 3 months upfront, `balance` becomes negative (credit), `status` remains `'active'`, and `next_due_date` shifts 3 months forward.
- **Partial Payments:** If rent is 300,000 and tenant pays 200,000, balance is 100,000, status is `'overdue'` for the remainder.
