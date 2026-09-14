// Checks that the database functions accept exactly the parameters the Flutter
// app sends.
//
//   node tools/verify_rpc_contract.mjs
//
// This is the one class of bug the other checks cannot catch. `flutter analyze`
// cannot see inside an `rpc()` call's parameter map, and the web app is not
// proof either because it is a separate call site. A single renamed or
// mistyped parameter compiles, ships, and then fails on a real device the first
// time a landlord adds a tenant.
//
// The parameter maps below are copied from the Dart call sites:
//   lib/src/services/supabase_tenant_service.dart   assign_tenant, vacate_tenant
//   lib/src/services/supabase_payment_service.dart  record_payment
//   lib/src/services/supabase_house_service.dart    houses insert
import {
  loadEnv, requirePublicKey, head, ok, bad, info, fail,
  GREEN, RED, RESET, BOLD, DIM,
} from './_env.mjs';

const env = loadEnv();
const key = requirePublicKey(env);

let passed = 0;
let failed = 0;
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };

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

function iso(d) { return d.toISOString(); }
function ymd(d) { return d.toISOString().split('T')[0]; }

async function main() {
  console.log(`${BOLD}Tenant Vision — RPC contract check${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);

  // ---------------------------------------------------------------------
  head('Signing in a throwaway landlord');
  // ---------------------------------------------------------------------
  const email = `rpc-${Date.now()}@tenantvision.test`;
  const password = `Rpc-${Math.random().toString(36).slice(2)}-9A!`;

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
  pass(`signed in as ${email}`);

  let houseId, roomId, tenantId;

  try {
    // -------------------------------------------------------------------
    head('1. houses insert  (supabase_house_service.addHouse)');
    // -------------------------------------------------------------------
    const userId = signUp.body.user.id;
    const house = await api('/rest/v1/houses', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        landlord_id: userId,
        name: 'RPC Test House',
        location: 'Testville',
        address: 'Plot 1',
        total_rooms: 0,
        occupied_rooms: 0,
        has_utilities: false,
      }),
    });
    if (!house.ok) throw new Error(`houses insert -> ${house.status} ${JSON.stringify(house.body)}`);
    houseId = house.body[0].id;
    pass('houses insert accepted, landlord_id stamped');

    // -------------------------------------------------------------------
    head('2. rooms insert + counter trigger  (migration 0006)');
    // -------------------------------------------------------------------
    const room = await api('/rest/v1/rooms', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        house_id: houseId,
        room_number: 'A-1',
        floor: 'Ground',
        rent_amount: 250000,
        deposit_amount: 250000,
        status: 'vacant',
      }),
    });
    if (!room.ok) throw new Error(`rooms insert -> ${room.status} ${JSON.stringify(room.body)}`);
    roomId = room.body[0].id;
    pass('rooms insert accepted');

    const afterRoom = await api(`/rest/v1/houses?id=eq.${houseId}&select=total_rooms,occupied_rooms`);
    if (afterRoom.body[0]?.total_rooms === 1) {
      pass('total_rooms updated itself to 1 (no client-side counter needed)');
    } else {
      fail_(`total_rooms should be 1, is ${afterRoom.body[0]?.total_rooms}`);
    }

    // -------------------------------------------------------------------
    head('3. assign_tenant  (supabase_tenant_service.assignTenant)');
    // -------------------------------------------------------------------
    const start = new Date();
    start.setMonth(start.getMonth() - 3);

    const assign = await rpc('assign_tenant', {
      p_house_id: houseId,
      p_room_id: roomId,
      p_first_name: 'Asha',
      p_last_name: 'Mwinyi',
      p_monthly_rent: 250000,
      p_start_date: ymd(start),
      p_rent_due_day: 1,
      p_email: 'asha@example.co.tz',
      p_phone: '0754118220',
      p_national_id: null,
      p_emergency_contact: null,
      p_lease_end_date: null,
    });
    if (!assign.ok) throw new Error(`assign_tenant -> ${assign.status} ${JSON.stringify(assign.body)}`);
    tenantId = assign.body.id;
    pass('assign_tenant accepted every parameter the Dart code sends');

    // user_id had existed since the first schema but was never written by any
    // code in either client (migration 0008).
    if (assign.body.user_id === userId) {
      pass("user_id was stamped with the landlord who created the tenant");
    } else {
      fail_(`user_id should be ${userId}, is ${assign.body.user_id}`);
    }

    const roomNow = await api(`/rest/v1/rooms?id=eq.${roomId}&select=status`);
    if (roomNow.body[0]?.status === 'occupied') {
      pass('the room flipped to occupied in the same call');
    } else {
      fail_(`room should be occupied, is ${roomNow.body[0]?.status}`);
    }

    head('   double-booking is refused');
    const second = await rpc('assign_tenant', {
      p_house_id: houseId, p_room_id: roomId,
      p_first_name: 'Juma', p_last_name: 'Kileo',
      p_monthly_rent: 250000, p_start_date: ymd(new Date()),
      p_rent_due_day: 1, p_email: null, p_phone: null,
      p_national_id: null, p_emergency_contact: null, p_lease_end_date: null,
    });
    if (second.ok) fail_('a second tenant was allowed into an occupied room');
    else pass(`refused with ${second.status} — ${(second.body.message || '').slice(0, 60)}`);

    // -------------------------------------------------------------------
    head('4. record_payment  (supabase_payment_service.recordPayment)');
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
      if (!r.ok) { fail_(`payment ${i + 2} failed: ${JSON.stringify(r.body).slice(0, 100)}`); break; }
      numbers.add(r.body.receipt_number);
    }
    if (numbers.size === 5) pass('5 receipts in a row, 5 distinct numbers');
    else fail_(`expected 5 distinct receipt numbers, got ${numbers.size}`);

    // -------------------------------------------------------------------
    head('5. vacate_tenant  (supabase_tenant_service.vacateTenant)');
    // -------------------------------------------------------------------
    const vacate = await rpc('vacate_tenant', { p_tenant_id: tenantId });
    if (!vacate.ok) throw new Error(`vacate_tenant -> ${vacate.status} ${JSON.stringify(vacate.body)}`);
    if (vacate.body.status === 'vacated' && vacate.body.room_id === null) {
      pass('vacate_tenant marked them vacated and released the room');
    } else {
      fail_(`unexpected result: status=${vacate.body.status} room_id=${vacate.body.room_id}`);
    }

    const freed = await api(`/rest/v1/rooms?id=eq.${roomId}&select=status`);
    if (freed.body[0]?.status === 'vacant') pass('the room is vacant again');
    else fail_(`room should be vacant, is ${freed.body[0]?.status}`);

    // -------------------------------------------------------------------
    head('6. the shared balance calculation agrees with the database');
    // -------------------------------------------------------------------
    // expected_rent() in SQL, Tenant.expectedRent in Dart and expectedRent() in
    // tv-data.js must all produce the same number, or the two apps will show a
    // landlord different arrears for the same tenant.
    const check = await rpc('expected_rent', {
      monthly_rent: 250000,
      start_date: ymd(start),
      rent_due_day: 1,
    });

    const now = new Date();
    let months =
      (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
    if (now.getDate() >= 1) months += 1;
    const jsAnswer = 250000 * Math.max(0, months);

    if (check.ok && Number(check.body) === jsAnswer) {
      pass(`SQL and JS both say ${jsAnswer.toLocaleString('en-US')} TZS billed to date`);
    } else {
      fail_(`SQL says ${check.body}, the JS/Dart formula says ${jsAnswer}`);
    }
  } catch (err) {
    fail_(err.message);
  } finally {
    head('Cleanup');
    if (houseId) {
      await api(`/rest/v1/houses?id=eq.${houseId}`, { method: 'DELETE' });
      info('test property and everything under it removed');
    }
    info(`account ${email} remains — delete in Authentication -> Users`);
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${passed} passed, ${failed} failed${RESET}\n`);
  if (failed) {
    console.log(`${DIM}A failure here means the Flutter app would break on a real device.${RESET}\n`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main();
