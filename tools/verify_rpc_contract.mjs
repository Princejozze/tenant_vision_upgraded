// Checks that the database functions accept exactly the parameters the Flutter
// app sends, and that the rules the database keeps on its own since the launch
// migrations (0023-0025) answer the way both apps expect.
//
//   node tools/verify_rpc_contract.mjs
//
// This is the one class of bug the other checks cannot catch. `flutter analyze`
// cannot see inside an `rpc()` call's parameter map, and the web app is not
// proof either because it is a separate call site. A single renamed or
// mistyped parameter compiles, ships, and then fails on a real device the first
// time a landlord adds a tenant.
//
// The throwaway landlord it signs up is on the Free plan. Its limits are read
// from public.plans (1 property, 5 rooms at launch), everything created here
// fits inside them, and each step past them asserts the PLAN_LIMIT refusal
// instead. Clean-up is reset_my_data(): since 0023 a property with tenants or
// payments cannot be deleted (HAS_HISTORY), only archived or reset.
//
// No SMS can come of it: the account's SMS switch is off (the default for
// every new account) and its tenants carry sample-data numbers and addresses,
// which the SMS gates never text.
//
// The parameter maps below are copied from the Dart call sites:
//   lib/src/services/supabase_house_service.dart    create_property_with_rooms,
//                                                   archive_property, restore_property
//   lib/src/services/supabase_tenant_service.dart   assign_tenant, vacate_tenant
//   lib/src/services/supabase_payment_service.dart  record_payment
//   lib/src/services/supabase_utility_service.dart  set_utility_share_paid
import { randomBytes, randomUUID } from 'node:crypto';
import {
  loadEnv, requirePublicKey, head, ok, bad, info, fail,
  GREEN, RED, YELLOW, RESET, BOLD, DIM,
} from './_env.mjs';

const env = loadEnv();
const key = requirePublicKey(env);

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };

let jwt = null;

async function api(path, init = {}) {
  const res = await fetch(`${env.SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${jwt || key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

const rpc = (fn, params) =>
  api(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(params) });

// A GET runs the function in a READ-ONLY transaction (PostgREST), so asking
// whether a function is callable cannot change anything, even if a grant that
// should be gone were still there.
const probe = (fn, params = {}) => {
  const qs = new URLSearchParams(params).toString();
  return api(`/rest/v1/rpc/${fn}${qs ? `?${qs}` : ''}`, { method: 'GET' });
};

const insert = (table, row) =>
  api(`/rest/v1/${table}`, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(row),
  });

const rowsOf = (res) => (Array.isArray(res.body) ? res.body : []);
const oneOf = (res) => (Array.isArray(res.body) ? res.body[0] : res.body);

/** What a refusal says, short enough for one line. */
function says(res) {
  const b = res.body;
  const text = typeof b === 'string' ? b : (b?.message ?? b?.error ?? JSON.stringify(b));
  return String(text ?? '').replace(/\s+/g, ' ').slice(0, 120);
}

/** The '<CODE>: <sentence>' every launch-era refusal carries, or null. */
function codeOf(res) {
  const b = res.body;
  const text = String(typeof b === 'string' ? b : (b?.message ?? b?.error ?? '')).trim();
  const m = /^([A-Z_]{3,}):\s*([\s\S]*)$/.exec(text);
  return m ? { code: m[1], sentence: m[2].trim() } : null;
}

/** Pass when the call was refused with `code`; returns whether it was. */
function expectCode(res, code, label) {
  const c = codeOf(res);
  if (!res.ok && c?.code === code) {
    pass(`${label} — ${code}: ${c.sentence.slice(0, 90)}`);
    return true;
  }
  if (res.ok) fail_(`${label} — it was ACCEPTED (expected ${code})`);
  else fail_(`${label} — expected ${code}, got ${res.status} ${says(res)}`);
  return false;
}

const pad = (n) => String(n).padStart(2, '0');
// Local calendar dates, by hand. toISOString() is UTC, and in Dar es Salaam
// local midnight is 21:00 the day before — a start date picked "today" came
// out as yesterday for three hours every night.
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const iso = (d) => d.toISOString();

/** The most recent date, today or earlier, that fell on a 31st. */
function last31st(today) {
  for (let back = 0; back < 13; back++) {
    const d = new Date(today.getFullYear(), today.getMonth() - back, 31);
    // A month without a 31st rolls over into the next month; skip it.
    if (d.getDate() === 31 && d <= today) return d;
  }
  return null;
}

/** Months billed by `on` for a due day — expected_rent()'s arithmetic. */
function monthsBilled(startStr, dueDay, on) {
  const [sy, sm] = startStr.split('-').map(Number);
  const daysThatMonth = new Date(on.y, on.m, 0).getDate();
  let months = (on.y - sy) * 12 + (on.m - sm);
  if (on.d >= Math.min(dueDay, daysThatMonth)) months += 1;
  return Math.max(0, months);
}

async function main() {
  console.log(`${BOLD}Tenant Vision — RPC contract check${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);

  // ---------------------------------------------------------------------
  head('Signing in a throwaway landlord');
  // ---------------------------------------------------------------------
  const email = `rpc-${Date.now()}@tenantvision.test`;
  const password = `Rpc-${randomBytes(12).toString('base64url')}-9a!`;

  const signUp = await api('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({
      email, password,
      data: { full_name: 'RPC Contract Robot', role: 'Landlord' },
    }),
  });

  if (!signUp.ok || !signUp.body.access_token) {
    fail(
      `Could not create a test account (${signUp.status}). ` +
      `${signUp.body.msg || ''}\nIf email confirmation is on, run: node tools/configure_auth.mjs`
    );
  }
  jwt = signUp.body.access_token;
  const userId = signUp.body.user.id;
  pass(`signed in as ${email}`);

  let houseId, house2Id, roomId, room101, tenantId, tenant2Id;
  const today = new Date();

  try {
    // -------------------------------------------------------------------
    head('0. Which plan this account is on  (0023: effective_plan, public.plans)');
    // -------------------------------------------------------------------
    const planKey = await rpc('effective_plan', { p_uid: userId });
    if (planKey.ok && planKey.body === 'free') {
      pass("effective_plan() says a new account is on 'free'");
    } else {
      fail_(`effective_plan() should say 'free', said ${planKey.status} ${says(planKey)}`);
    }

    const planRes = await api('/rest/v1/plans?key=eq.free&select=key,name,max_properties,max_rooms');
    const plan = rowsOf(planRes)[0];
    if (!plan) throw new Error(`could not read the Free plan from public.plans (${planRes.status} ${says(planRes)})`);
    const maxP = Number(plan.max_properties);
    const maxR = Number(plan.max_rooms);
    info(`${plan.name}: ${maxP < 0 ? 'unlimited' : maxP} propert${maxP === 1 ? 'y' : 'ies'}, ` +
         `${maxR < 0 ? 'unlimited' : maxR} rooms, archived properties not counted`);
    if (maxR >= 0 && maxR < 5) {
      throw new Error(`the ${plan.name} plan allows only ${maxR} rooms; this check needs room for 5`);
    }

    // -------------------------------------------------------------------
    head('1. create_property_with_rooms  (supabase_house_service.addHouse)');
    // -------------------------------------------------------------------
    // Exactly the map the Dart code sends: seven parameters. p_default_rent
    // and p_default_deposit exist, default to 0, and neither app sends them.
    const house = await rpc('create_property_with_rooms', {
      p_name: 'RPC Test House',
      p_location: 'Testville',
      p_address: 'Plot 1',
      p_property_type: 'storey',
      p_units_per_floor: [2, 2],
      p_description: null,
      p_has_utilities: false,
    });
    if (!house.ok) {
      throw new Error(`create_property_with_rooms -> ${house.status} ${JSON.stringify(house.body)}`);
    }
    houseId = house.body.id;
    pass('create_property_with_rooms accepted every parameter the Dart code sends');

    if (house.body.landlord_id === userId) {
      pass('landlord_id was stamped from auth.uid()');
    } else {
      fail_(`landlord_id should be ${userId}, is ${house.body.landlord_id}`);
    }

    // The whole point of provisioning: the capacity declared on the form is the
    // capacity that exists, without the landlord adding a single room by hand.
    // Four, not five, so a hand-added fifth can prove the counter below.
    if (house.body.total_rooms === 4) {
      pass('4 rooms were provisioned from [2, 2] and counted by the trigger');
    } else {
      fail_(`total_rooms should be 4, is ${house.body.total_rooms}`);
    }
    if (house.body.floor_count === 2) {
      pass('floor_count followed the per-floor array');
    } else {
      fail_(`floor_count should be 2, is ${house.body.floor_count}`);
    }

    const provisioned = await api(
      `/rest/v1/rooms?house_id=eq.${houseId}&select=id,room_number,floor,status&order=room_number`
    );
    const roomNumbers = rowsOf(provisioned).map((r) => r.room_number).join(',');
    if (roomNumbers === '101,102,201,202') {
      pass(`rooms numbered by floor: ${roomNumbers}`);
    } else {
      fail_(`rooms should be 101,102,201,202 — are ${roomNumbers}`);
    }
    if (rowsOf(provisioned).length && rowsOf(provisioned).every((r) => r.status === 'vacant')) {
      pass('every provisioned room starts vacant, ready for a tenant');
    } else {
      fail_('a provisioned room did not start vacant');
    }
    room101 = rowsOf(provisioned).find((r) => r.room_number === '101')?.id;

    // -------------------------------------------------------------------
    head('2. rooms insert + counter trigger (0006), and the room limit (0023)');
    // -------------------------------------------------------------------
    const room = await insert('rooms', {
      house_id: houseId,
      room_number: 'A-1',
      floor: 'Ground',
      rent_amount: 250000,
      deposit_amount: 250000,
      status: 'vacant',
    });
    if (!room.ok) throw new Error(`rooms insert -> ${room.status} ${JSON.stringify(room.body)}`);
    roomId = room.body[0].id;
    pass('rooms insert accepted');

    const afterRoom = await api(`/rest/v1/houses?id=eq.${houseId}&select=total_rooms,occupied_rooms`);
    if (rowsOf(afterRoom)[0]?.total_rooms === 5) {
      pass('total_rooms updated itself to 5 (no client-side counter needed)');
    } else {
      fail_(`total_rooms should be 5, is ${rowsOf(afterRoom)[0]?.total_rooms}`);
    }

    // Capacity declared up front is a starting point, not a ceiling — but the
    // plan is. Fill to it if the plan allows a few more than five, then one more.
    if (maxR < 0) {
      skip(`room limit — the ${plan.name} plan has no room limit`);
    } else if (maxR - 5 > 20) {
      skip(`room limit — the ${plan.name} plan allows ${maxR} rooms; not filling them all to test it`);
    } else {
      for (let i = 1; i <= maxR - 5; i++) {
        const filler = await insert('rooms', {
          house_id: houseId, room_number: `F-${i}`, floor: 'Ground',
          rent_amount: 0, deposit_amount: 0, status: 'vacant',
        });
        if (!filler.ok) throw new Error(`filler room ${i} -> ${filler.status} ${says(filler)}`);
      }
      const over = await insert('rooms', {
        house_id: houseId, room_number: 'A-2', floor: 'Ground',
        rent_amount: 0, deposit_amount: 0, status: 'vacant',
      });
      expectCode(over, 'PLAN_LIMIT', `room ${maxR + 1} on the ${plan.name} plan is refused`);
      const count = await api(`/rest/v1/houses?id=eq.${houseId}&select=total_rooms`);
      if (rowsOf(count)[0]?.total_rooms === maxR) pass(`nothing was written: total_rooms is still ${maxR}`);
      else fail_(`total_rooms should still be ${maxR}, is ${rowsOf(count)[0]?.total_rooms}`);
    }

    // -------------------------------------------------------------------
    head('3. The property limit and the size ceiling  (0023)');
    // -------------------------------------------------------------------
    if (maxP === 1) {
      const second = await rpc('create_property_with_rooms', {
        p_name: 'RPC Second House', p_location: 'Testville', p_address: 'Plot 2',
        p_property_type: 'single', p_units_per_floor: [1],
        p_description: null, p_has_utilities: false,
      });
      expectCode(second, 'PLAN_LIMIT', "a Free account's 2nd property is refused");
      const houses = await api('/rest/v1/houses?select=id');
      if (rowsOf(houses).length === 1) pass('the refused call left nothing behind — still 1 property');
      else fail_(`expected 1 property after the refusal, found ${rowsOf(houses).length}`);
    } else {
      skip(`property limit — the ${plan.name} plan allows ${maxP < 0 ? 'unlimited' : maxP} properties; this check is written for 1`);
    }

    // Refused before a single row is written, whatever the plan.
    const tooBig = [
      ['a floor of 201 rooms', { p_property_type: 'single', p_units_per_floor: [201] }],
      ['51 floors', { p_property_type: 'storey', p_units_per_floor: Array(51).fill(1) }],
      ['2,200 rooms in one call', { p_property_type: 'storey', p_units_per_floor: Array(11).fill(200) }],
    ];
    for (const [label, shape] of tooBig) {
      const r = await rpc('create_property_with_rooms', {
        p_name: 'RPC Too Big', p_location: 'Testville', p_address: 'Plot 3',
        ...shape, p_description: null, p_has_utilities: false,
      });
      expectCode(r, 'TOO_MANY', `${label} is refused`);
    }

    // -------------------------------------------------------------------
    head('4. assign_tenant  (supabase_tenant_service.assignTenant)');
    // -------------------------------------------------------------------
    const start = new Date(today);
    start.setMonth(start.getMonth() - 3);
    const startStr = ymd(start);
    const startDay = Number(startStr.slice(8));

    const assign = await rpc('assign_tenant', {
      p_house_id: houseId,
      p_room_id: roomId,
      p_first_name: 'Asha',
      p_last_name: 'Mwinyi',
      p_monthly_rent: 250000,
      p_start_date: startStr,
      p_email: 'asha@example.co.tz',
      p_phone: '0754118220',
      p_national_id: null,
      p_emergency_contact: null,
    });
    if (!assign.ok) throw new Error(`assign_tenant -> ${assign.status} ${JSON.stringify(assign.body)}`);
    tenantId = assign.body.id;
    pass('assign_tenant accepted every parameter the Dart code sends');

    // The due day is not a field any more — it is the day the room was handed
    // over, derived server-side so the client cannot contradict the tenancy.
    if (assign.body.rent_due_day === startDay) {
      pass(`rent_due_day was derived from the start date (${startDay})`);
    } else {
      fail_(`rent_due_day should be ${startDay}, is ${assign.body.rent_due_day}`);
    }
    if (assign.body.lease_end_date === null) {
      pass('an active tenancy has no end date');
    } else {
      fail_(`lease_end_date should be null, is ${assign.body.lease_end_date}`);
    }

    // user_id had existed since the first schema but was never written by any
    // code in either client (migration 0008).
    if (assign.body.user_id === userId) {
      pass('user_id was stamped with the landlord who created the tenant');
    } else {
      fail_(`user_id should be ${userId}, is ${assign.body.user_id}`);
    }

    const roomNow = await api(`/rest/v1/rooms?id=eq.${roomId}&select=status`);
    if (rowsOf(roomNow)[0]?.status === 'occupied') {
      pass('the room flipped to occupied in the same call');
    } else {
      fail_(`room should be occupied, is ${rowsOf(roomNow)[0]?.status}`);
    }

    head('   double-booking is refused');
    const second = await rpc('assign_tenant', {
      p_house_id: houseId, p_room_id: roomId,
      p_first_name: 'Juma', p_last_name: 'Kileo',
      p_monthly_rent: 250000, p_start_date: ymd(today),
      p_email: null, p_phone: null,
      p_national_id: null, p_emergency_contact: null,
    });
    if (second.ok) fail_('a second tenant was allowed into an occupied room');
    else pass(`refused with ${second.status} — ${says(second).slice(0, 60)}`);

    head('   no tenancy at zero rent  (0023)');
    // Rooms are provisioned unpriced, so the form used to arrive pre-filled
    // with the room's 0 — and a tenancy at 0 is never overdue.
    const zero = await rpc('assign_tenant', {
      p_house_id: houseId, p_room_id: room101,
      p_first_name: 'Neema', p_last_name: 'Shirima',
      p_monthly_rent: 0, p_start_date: ymd(today),
      p_email: 'neema@example.co.tz', p_phone: '0715903447',
      p_national_id: null, p_emergency_contact: null,
    });
    expectCode(zero, 'INVALID', 'a tenancy at TZS 0 a month is refused');
    const stillVacant = await api(`/rest/v1/rooms?id=eq.${room101}&select=status`);
    if (rowsOf(stillVacant)[0]?.status === 'vacant') pass('and room 101 was left vacant');
    else fail_(`room 101 should still be vacant, is ${rowsOf(stillVacant)[0]?.status}`);

    head('   a tenancy that starts on the 31st  (0023: due day 1-31)');
    const on31 = last31st(today);
    const t31 = await rpc('assign_tenant', {
      p_house_id: houseId, p_room_id: room101,
      p_first_name: 'Juma', p_last_name: 'Kileo',
      p_monthly_rent: 180000, p_start_date: ymd(on31),
      p_email: 'juma@example.co.tz', p_phone: '0762441018',
      p_national_id: null, p_emergency_contact: null,
    });
    if (!t31.ok) {
      fail_(`a start date of ${ymd(on31)} was refused: ${t31.status} ${says(t31)}`);
    } else {
      tenant2Id = t31.body.id;
      pass(`a start date of ${ymd(on31)} is accepted`);
      if (t31.body.rent_due_day === 31) pass('rent falls due on day 31 (effective_due_day clamps short months)');
      else fail_(`rent_due_day should be 31, is ${t31.body.rent_due_day}`);
    }

    // -------------------------------------------------------------------
    head('5. record_payment  (supabase_payment_service.recordPayment)');
    // -------------------------------------------------------------------
    const pay = await rpc('record_payment', {
      p_tenant_id: tenantId,
      p_amount: 250000,
      p_payment_method: 'bank_transfer',   // the value the Dart fix now sends
      p_payment_type: 'rent',
      p_reference: 'CRDB-0001',
      p_notes: 'Contract check',
      p_payment_date: iso(new Date()),
    });
    if (!pay.ok) throw new Error(`record_payment -> ${pay.status} ${JSON.stringify(pay.body)}`);
    pass(`record_payment accepted; receipt ${pay.body.receipt_number}`);

    if (pay.body.payment_method === 'bank_transfer') {
      pass("payment_method stored as 'bank_transfer' (the CHECK constraint accepts it)");
    } else {
      fail_(`payment_method stored as '${pay.body.payment_method}'`);
    }

    head("   the old Dart spelling would have been rejected");
    const bad_ = await rpc('record_payment', {
      p_tenant_id: tenantId, p_amount: 1000,
      p_payment_method: 'bankTransfer',    // what .name used to produce
      p_payment_type: 'rent', p_reference: null, p_notes: null,
      p_payment_date: iso(new Date()),
    });
    if (bad_.ok) {
      fail_("'bankTransfer' was accepted — the CHECK constraint is not doing its job");
    } else {
      pass(`'bankTransfer' refused with ${bad_.status} — confirms the bug was real`);
    }

    head('   receipt numbers do not collide');
    const numbers = new Set();
    for (let i = 0; i < 5; i++) {
      const r = await rpc('record_payment', {
        p_tenant_id: tenantId, p_amount: 1000,
        p_payment_method: 'cash', p_payment_type: 'rent',
        p_reference: null, p_notes: null, p_payment_date: iso(new Date()),
      });
      if (!r.ok) { fail_(`payment ${i + 2} failed: ${says(r).slice(0, 100)}`); break; }
      numbers.add(r.body.receipt_number);
    }
    if (numbers.size === 5) pass('5 receipts in a row, 5 distinct numbers');
    else fail_(`expected 5 distinct receipt numbers, got ${numbers.size}`);

    head('   a receipt carries the payment date, in Dar es Salaam  (0023)');
    // 21:30 UTC is 00:30 the next morning in Dar es Salaam. The number used to
    // come from the server's UTC date of the write; now it is the payment's
    // own date, converted to Africa/Dar_es_Salaam.
    const paidAt = new Date(Date.UTC(
      today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 10, 21, 30));
    const eatDay = new Date(paidAt.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
    const utcDay = paidAt.toISOString().slice(0, 10);
    const late = await rpc('record_payment', {
      p_tenant_id: tenantId, p_amount: 1000,
      p_payment_method: 'cash', p_payment_type: 'rent',
      p_reference: null, p_notes: 'Paid at 00:30 in Dar es Salaam',
      p_payment_date: iso(paidAt),
    });
    const wantPrefix = `REC-${eatDay.replace(/-/g, '')}-`;
    if (late.ok && String(late.body.receipt_number || '').startsWith(wantPrefix)) {
      pass(`paid 00:30 on ${eatDay} in Dar es Salaam (${utcDay} UTC) → ${late.body.receipt_number}`);
    } else {
      fail_(`expected a receipt starting ${wantPrefix}, got ${late.ok ? late.body.receipt_number : `${late.status} ${says(late)}`}`);
    }

    head("   a payment is filed under its tenant's room  (0023)");
    if (!tenant2Id) {
      skip('payment stamping — needs the second tenant, who could not be assigned');
    } else {
      // Written straight to the table with no property or room at all: the
      // trigger takes both from the tenant, as record_payment() does.
      const direct = await insert('payments', {
        tenant_id: tenant2Id, amount: 500, currency: 'TZS',
        payment_type: 'rent', payment_method: 'cash', status: 'completed',
        payment_date: iso(new Date()), house_id: null, room_id: null,
        notes: 'Contract check: stamped by trigger',
      });
      const p = direct.ok ? oneOf(direct) : null;
      if (p && p.house_id === houseId && p.room_id === room101) {
        pass("a payment written without a property or room was stamped with the tenant's");
      } else {
        fail_(`payment stamping: ${direct.ok ? `house ${p?.house_id}, room ${p?.room_id}` : `${direct.status} ${says(direct)}`}`);
      }
      if (p && /^REC-\d{8}-\d{4,}$/.test(String(p.receipt_number || ''))) {
        pass(`and numbered by the trigger: ${p.receipt_number}`);
      } else if (p) {
        fail_(`a completed payment should get a receipt number, got ${p.receipt_number}`);
      }
    }

    // -------------------------------------------------------------------
    head('6. Utility bills add up  (0023)');
    // -------------------------------------------------------------------
    if (!tenant2Id) {
      skip('utility bills — need the second tenant, who could not be assigned');
    } else {
      const type = await insert('utility_types', {
        house_id: houseId, name: 'Water', icon: 'droplet', billing_type: 'customPerTenant',
      });
      if (!type.ok) throw new Error(`utility_types insert -> ${type.status} ${says(type)}`);
      const typeId = oneOf(type).id;

      const ym = ymd(today).slice(0, 7);
      const bill = (amounts, total, day = '17') => insert('utility_bills', {
        house_id: houseId, utility_type_id: typeId, utility_type_name: 'Water',
        month: `${ym}-${day}`, total_amount: total, tenant_amounts: amounts,
      });

      expectCode(await bill({ [tenantId]: 12000, [tenant2Id]: 5000 }, 20000), 'INVALID',
        'shares of 17,000 on a 20,000 bill are refused');
      expectCode(await bill({ [tenantId]: 20000, [tenant2Id]: 0 }, 20000), 'INVALID',
        'a share of 0 is refused');

      const good = await bill({ [tenantId]: 12000, [tenant2Id]: 8000 }, 20000);
      if (!good.ok) {
        fail_(`a balanced bill was refused: ${good.status} ${says(good)}`);
      } else {
        const billId = oneOf(good).id;
        pass('a bill whose shares add up to its total is saved');
        if (String(oneOf(good).month).slice(0, 10) === `${ym}-01`) {
          pass(`filed under the 1st of its month (sent ${ym}-17, stored ${ym}-01)`);
        } else {
          fail_(`month should be normalised to ${ym}-01, is ${oneOf(good).month}`);
        }

        const dup = await bill({ [tenantId]: 12000, [tenant2Id]: 8000 }, 20000, '05');
        if (dup.ok) {
          fail_('a second Water bill for the same month was accepted — if 0023 printed a NOTICE about ' +
                'duplicate bills, utility_bills_type_month_uniq was not built');
        } else {
          expectCode(dup, 'INVALID', 'a second Water bill for the same month is refused');
        }

        const flags = (r) => (r.ok ? (oneOf(r)?.tenant_paid_status || {}) : null);
        const s1 = await rpc('set_utility_share_paid', { p_bill_id: billId, p_tenant_id: tenantId, p_paid: true });
        const f1 = flags(s1);
        if (f1 && f1[tenantId] === true) pass('set_utility_share_paid marked one share paid');
        else fail_(`set_utility_share_paid -> ${s1.status} ${says(s1)}`);

        const s2 = await rpc('set_utility_share_paid', { p_bill_id: billId, p_tenant_id: tenant2Id, p_paid: true });
        const f2 = flags(s2);
        if (f2 && f2[tenantId] === true && f2[tenant2Id] === true) {
          pass("marking a second tenant kept the first one's flag (one key at a time, not the whole map)");
        } else {
          fail_(`after the second call the flags are ${JSON.stringify(f2)}`);
        }

        const s3 = await rpc('set_utility_share_paid', { p_bill_id: billId, p_tenant_id: tenantId, p_paid: false });
        const f3 = flags(s3);
        if (f3 && f3[tenantId] === false && f3[tenant2Id] === true) {
          pass('un-marking one share left the other alone');
        } else {
          fail_(`after un-marking, the flags are ${JSON.stringify(f3)}`);
        }

        const s4 = await rpc('set_utility_share_paid', { p_bill_id: billId, p_tenant_id: randomUUID(), p_paid: true });
        expectCode(s4, 'INVALID', 'a tenant with no share in the bill is refused');
      }
    }

    // -------------------------------------------------------------------
    head('7. vacate_tenant  (supabase_tenant_service.vacateTenant)');
    // -------------------------------------------------------------------
    const vacate = await rpc('vacate_tenant', { p_tenant_id: tenantId });
    if (!vacate.ok) throw new Error(`vacate_tenant -> ${vacate.status} ${JSON.stringify(vacate.body)}`);
    if (vacate.body.status === 'vacated' && vacate.body.room_id === null) {
      pass('vacate_tenant marked them vacated and released the room');
    } else {
      fail_(`unexpected result: status=${vacate.body.status} room_id=${vacate.body.room_id}`);
    }

    const freed = await api(`/rest/v1/rooms?id=eq.${roomId}&select=status`);
    if (rowsOf(freed)[0]?.status === 'vacant') pass('the room is vacant again');
    else fail_(`room should be vacant, is ${rowsOf(freed)[0]?.status}`);

    // -------------------------------------------------------------------
    head('8. the shared balance calculation agrees with the database');
    // -------------------------------------------------------------------
    // expected_rent() in SQL, Tenant.expectedRent in Dart and expectedRent() in
    // tv-data.js must all produce the same number, or the two apps will show a
    // landlord different arrears for the same tenant. The due day is the day
    // the tenancy started, so the check runs on the derived value.
    //
    // expected_rent() counts by the database's current_date (UTC); late in
    // the evening in Dar es Salaam that is still yesterday. The formula must
    // match on one of the two "todays" — they differ only on a due date.
    const check = await rpc('expected_rent', {
      monthly_rent: 250000,
      start_date: startStr,
      rent_due_day: startDay,
    });
    const now = new Date();
    const utcToday = { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1, d: now.getUTCDate() };
    const localToday = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
    const answers = new Set([
      250000 * monthsBilled(startStr, startDay, utcToday),
      250000 * monthsBilled(startStr, startDay, localToday),
    ]);
    if (check.ok && answers.has(Number(check.body))) {
      pass(`SQL and JS both say ${Number(check.body).toLocaleString('en-US')} TZS billed to date`);
    } else {
      fail_(`SQL says ${check.ok ? check.body : `${check.status} ${says(check)}`}, the JS/Dart formula says ${[...answers].join(' or ')}`);
    }

    // -------------------------------------------------------------------
    head('9. short months clamp to the last day  (migration 0011)');
    // -------------------------------------------------------------------
    // A tenancy that began on the 31st has no due day in February. Without the
    // clamp, February never counted as a payable month at all.
    const feb = await rpc('effective_due_day', { p_due_day: 31, p_on: '2027-02-10' });
    if (feb.ok && Number(feb.body) === 28) {
      pass('a 31st due day falls on 28 February');
    } else {
      fail_(`effective_due_day(31, Feb 2027) should be 28, is ${feb.ok ? feb.body : `${feb.status} ${says(feb)}`}`);
    }

    const leap = await rpc('effective_due_day', { p_due_day: 31, p_on: '2028-02-10' });
    if (leap.ok && Number(leap.body) === 29) {
      pass('and on 29 February in a leap year');
    } else {
      fail_(`effective_due_day(31, Feb 2028) should be 29, is ${leap.ok ? leap.body : `${leap.status} ${says(leap)}`}`);
    }

    // -------------------------------------------------------------------
    head('10. rent_paid_through  (money divided into months)');
    // -------------------------------------------------------------------
    // Three months' rent moves the paid-through date three months forward,
    // landing on the same day the tenancy started.
    const through = await rpc('rent_paid_through', {
      p_start: '2026-01-31',
      p_due_day: 31,
      p_months_paid: 3,
    });
    if (through.ok && through.body === '2026-04-30') {
      pass('3 months from 31 Jan is 30 April — clamped to the month it lands in');
    } else {
      fail_(`rent_paid_through should be 2026-04-30, is ${through.ok ? through.body : `${through.status} ${says(through)}`}`);
    }

    const unpaid = await rpc('rent_paid_through', {
      p_start: '2026-03-14',
      p_due_day: 14,
      p_months_paid: 0,
    });
    if (unpaid.ok && unpaid.body === '2026-03-14') {
      pass('nothing paid leaves the date on the tenancy start');
    } else {
      fail_(`rent_paid_through should be 2026-03-14, is ${unpaid.ok ? unpaid.body : `${unpaid.status} ${says(unpaid)}`}`);
    }

    // -------------------------------------------------------------------
    head('11. A property with history is archived, not deleted  (0023, 0018)');
    // -------------------------------------------------------------------
    const del = await api(`/rest/v1/houses?id=eq.${houseId}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' },
    });
    expectCode(del, 'HAS_HISTORY', 'deleting a property with tenants and payments is refused');
    const still = await api(`/rest/v1/houses?id=eq.${houseId}&select=id`);
    if (rowsOf(still).length === 1) pass('the property, its tenancies and its receipts are all still there');
    else fail_('the property is gone — the delete guard did not hold');

    if (tenant2Id) {
      const v2 = await rpc('vacate_tenant', { p_tenant_id: tenant2Id });
      if (!v2.ok) fail_(`could not vacate the second tenant before archiving: ${says(v2)}`);
    }
    const arch = await rpc('archive_property', { p_house_id: houseId, p_reason: 'RPC contract check' });
    if (arch.ok && arch.body?.archived_at) pass('archive_property took it off the active list (Dart: archiveHouse)');
    else fail_(`archive_property -> ${arch.status} ${says(arch)}`);

    const next = await rpc('create_property_with_rooms', {
      p_name: 'RPC Second House', p_location: 'Testville', p_address: 'Plot 2',
      p_property_type: 'single', p_units_per_floor: [1],
      p_description: null, p_has_utilities: false,
    });
    if (next.ok) {
      house2Id = next.body.id;
      pass('with the first one archived, a new property fits the plan — archived properties do not count');
    } else {
      fail_(`a property after archiving was refused: ${next.status} ${says(next)}`);
    }

    if (maxP === 1 && house2Id) {
      const back = await rpc('restore_property', { p_house_id: houseId });
      expectCode(back, 'PLAN_LIMIT', 'restoring the archived one would make 2 active properties — refused');
    } else if (maxP !== 1) {
      skip(`restore over the limit — the ${plan.name} plan allows ${maxP < 0 ? 'unlimited' : maxP} properties`);
    }

    // -------------------------------------------------------------------
    head('12. Rows that point at each other agree  (0023)');
    // -------------------------------------------------------------------
    const otherRooms = house2Id ? await api(`/rest/v1/rooms?house_id=eq.${house2Id}&select=id`) : null;
    const otherRoom = otherRooms ? rowsOf(otherRooms)[0]?.id : null;
    if (!otherRoom) {
      skip('tenant/room agreement — needs a room in a second property');
    } else {
      const move = await api(`/rest/v1/tenants?id=eq.${tenantId}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ room_id: otherRoom }),
      });
      expectCode(move, 'INVALID', "a tenant cannot be pointed at a room in another property");
    }

    // -------------------------------------------------------------------
    head('13. Functions no signed-in user may call  (0023, 0024)');
    // -------------------------------------------------------------------
    // Probed with GET: a read-only transaction, so even a grant that should
    // have been revoked could not change anything here. Every argument is one
    // that would do nothing anyway — a random tenant, a random message, an
    // address no account uses.
    const locked = [
      ['next_receipt_number', {}, 'next_receipt_number() — receipts are numbered by a trigger now'],
      ['next_receipt_number', { p_on: ymd(today) }, 'next_receipt_number(date)'],
      ['queue_sms', { p_tenant_id: randomUUID(), p_kind: 'welcome' }, 'queue_sms() — only the server queues texts'],
      ['claim_sms_batch', { p_limit: '1', p_message_id: randomUUID() }, 'claim_sms_batch() — only the dispatcher claims texts'],
      ['seed_sms_defaults', { p_landlord: userId }, 'seed_sms_defaults()'],
      ['admin_grant_plan', {
        p_email: `nobody-${Date.now()}@tenantvision.test`, p_plan: 'basic', p_months: '1',
      }, 'admin_grant_plan() — plans are granted from the SQL editor only'],
    ];
    for (const [fn, params, label] of locked) {
      const r = await probe(fn, params);
      if (r.status === 401 || r.status === 403) {
        pass(`${label}: refused (${r.status})`);
      } else if (r.status === 404) {
        fail_(`${label}: not found (${says(r)}) — are migrations 0023-0025 applied?`);
      } else {
        fail_(`${label}: a signed-in landlord could call it (HTTP ${r.status} ${says(r)})`);
      }
    }
  } catch (err) {
    fail_(err.message);
  } finally {
    head('Cleanup');
    // reset_my_data() is the one client path that may delete a property with
    // history (0023): it clears this account's properties, archived ones
    // included, with every room, tenancy, payment and bill under them.
    const reset = await rpc('reset_my_data', {});
    if (reset.ok) {
      const left = await Promise.all(
        ['houses', 'rooms', 'tenants', 'payments'].map((t) => api(`/rest/v1/${t}?select=id`))
      );
      const [h, r, t, p] = left.map((res) => rowsOf(res).length);
      if (h + r + t + p === 0) pass(`reset_my_data() cleared the account (${String(reset.body)})`);
      else fail_(`reset_my_data() left houses=${h} rooms=${r} tenants=${t} payments=${p}`);
    } else {
      fail_(`reset_my_data() failed: ${reset.status} ${says(reset)}`);
    }
    info(`account ${email} remains — delete in Authentication -> Users`);
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log();
  if (failed) {
    console.log(`${DIM}A failure here means the Flutter app would break on a real device, or a rule the database should keep is not being kept.${RESET}\n`);
  }
  // exitCode, not process.exit(): exiting with fetch sockets still open trips a
  // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
