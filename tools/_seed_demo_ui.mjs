// Throwaway: give a UI-review account enough data that the dashboard has
// something real to draw — tenants on different rent-due days, one deliberately
// behind, and a payment this month. Safe to delete.
//
//   node tools/_mkuser.mjs                              prints an email and a password
//   node tools/_seed_demo_ui.mjs <email> <password>
//   (or put the password in TV_DEMO_PASSWORD instead of on the command line)
//
// Goes through the app's own RPCs rather than raw inserts, so rows land with
// the same shape and counters the app maintains — and within the account's
// plan limits (migration 0023), read from public.plans: two properties when
// the plan holds them, otherwise one property of up to five rooms (Free).
//
// No SMS can come of it: the tenants carry sample-data phone numbers and
// @example.co.tz addresses, which the SMS gates never text, and SMS is off on
// a new account anyway.
import { loadEnv, ok, bad, info, head, GREEN, RED, YELLOW, RESET, BOLD } from './_env.mjs';

const env = loadEnv();
const email = process.argv[2];
const password = process.argv[3] || process.env.TV_DEMO_PASSWORD;
if (!email || !password) {
  console.error('usage: node tools/_seed_demo_ui.mjs <email> <password>   (both printed by node tools/_mkuser.mjs)');
  process.exit(1);
}
const BASE = env.SUPABASE_URL.replace(/\/$/, '');
const ANON = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;

let passed = 0;
let failed = 0;
let skipped = 0;
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; };

const signIn = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', apikey: ANON },
  body: JSON.stringify({ email, password }),
});
const session = await signIn.json().catch(() => ({}));
if (!session.access_token) {
  console.error('sign-in failed:', String(session.msg || session.error_description || session.error || '').slice(0, 200));
  process.exit(1);
}
const uid = session.user.id;
const H = {
  'Content-Type': 'application/json',
  apikey: ANON,
  Authorization: `Bearer ${session.access_token}`,
};

const rest = async (path) => {
  const r = await fetch(`${BASE}/rest/v1${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${t.slice(0, 200)}`);
  return JSON.parse(t);
};

const rpc = async (fn, body) => {
  const r = await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: H, body: JSON.stringify(body),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} -> ${r.status} ${t.slice(0, 220)}`);
  return JSON.parse(t);
};

console.log(`${BOLD}Tenant Vision — UI demo data${RESET}`);
info(`account ${email}`);

// --- the plan's room to work in ---------------------------------------------
const planKey = await rpc('effective_plan', { p_uid: uid });
const plan = (await rest(`/plans?key=eq.${encodeURIComponent(planKey)}&select=name,max_properties,max_rooms`))[0]
  ?? { name: planKey, max_properties: 1, max_rooms: 5 };
const maxP = Number(plan.max_properties);
const maxR = Number(plan.max_rooms);
info(`${plan.name} plan: ${maxP < 0 ? 'unlimited' : maxP} propert${maxP === 1 ? 'y' : 'ies'}, ${maxR < 0 ? 'unlimited' : maxR} rooms`);

// --- properties --------------------------------------------------------------
head('Properties');
const active = await rest('/houses?select=id&archived_at=is.null');
if (active.length > 0) {
  skip(`the account already has ${active.length} propert${active.length === 1 ? 'y' : 'ies'} — none added`);
} else {
  const fitsTwo = (maxP < 0 || maxP >= 2) && (maxR < 0 || maxR >= 14);
  const wanted = fitsTwo
    ? [
        ['Mikocheni Apartments', 'Mikocheni', 'Plot 44, Mikocheni B', [4, 4], 250000],
        ['Sinza Court', 'Sinza', 'Sinza Mori, near the roundabout', [3, 3], 180000],
      ]
    : (() => {
        // One property, as many rooms as the plan allows up to eight.
        const n = maxR < 0 ? 8 : Math.min(maxR, 8);
        const units = n >= 2 ? [Math.ceil(n / 2), Math.floor(n / 2)] : [n];
        return [['Mikocheni Apartments', 'Mikocheni', 'Plot 44, Mikocheni B', units, 250000]];
      })();
  for (const [name, location, address, units, rent] of wanted) {
    if (units.some((u) => u < 1)) {
      fail_(`the ${plan.name} plan allows no rooms, so "${name}" cannot be created`);
      continue;
    }
    try {
      const h = await rpc('create_property_with_rooms', {
        p_name: name,
        p_location: location,
        p_address: address,
        p_property_type: 'storey',
        p_units_per_floor: units,
        p_default_rent: rent,
      });
      pass(`${name}: ${h.total_rooms} rooms`);
    } catch (e) {
      fail_(`${name} was not created: ${e.message}`);
    }
  }
}

// --- tenants ---------------------------------------------------------------
head('Tenants');
const rooms = [];
for (const h of await rest('/houses?select=id&archived_at=is.null&order=created_at')) {
  rooms.push(...await rest(`/rooms?house_id=eq.${h.id}&status=eq.vacant&select=id,room_number,house_id&order=room_number`));
}
info(`${rooms.length} vacant rooms available`);

const today = new Date();

// The deployed assign_tenant takes no p_rent_due_day — the due day is derived
// from the start date. So spreading due days across the coming week means
// varying the start date's day-of-month, which is how a real tenancy gets one.
//
// Formatted by hand rather than via toISOString(): in UTC+3, local midnight on
// the 1st is 21:00 on the LAST day of the previous month, so the ISO string
// came back as the wrong day. Due days may be 1-31 since 0023, but a start on
// the 29th-31st does not exist in every month, so the spread stays in 1-28.
function startOn(dayOfMonth, monthsAgo) {
  const d0 = new Date(today.getFullYear(), today.getMonth() - monthsAgo, 1);
  const y = d0.getFullYear();
  const m = String(d0.getMonth() + 1).padStart(2, '0');
  const day = String(Math.min(Math.max(dayOfMonth, 1), 28)).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

// Sample-data numbers and addresses: the SMS gates never text either.
const d = today.getDate();
const people = [
  ['Asha',   'Mwinyi',  250000, (d % 28) + 1,       1, '0754118220'],
  ['Juma',   'Kileo',   250000, ((d + 2) % 28) + 1, 1, '0762441018'],
  ['Neema',  'Shirima', 180000, ((d + 4) % 28) + 1, 1, '0715903447'],
  ['Baraka', 'Nyoni',   180000, 1,                  3, '0688274552'],  // months in, unpaid
];

const created = [];
for (let i = 0; i < people.length; i++) {
  const [first, last, rent, dueDay, monthsAgo, phone] = people[i];
  if (i >= rooms.length) {
    skip(`${first} ${last} — no vacant room left on this plan`);
    continue;
  }
  try {
    const t = await rpc('assign_tenant', {
      p_house_id: rooms[i].house_id,
      p_room_id: rooms[i].id,
      p_first_name: first,
      p_last_name: last,
      p_monthly_rent: rent,
      p_start_date: startOn(dueDay, monthsAgo),
      p_email: `${first}.${last}@example.co.tz`.toLowerCase(),
      p_phone: phone,
      p_national_id: null,
      p_emergency_contact: null,
    });
    const row = Array.isArray(t) ? t[0] : t;
    created.push({ id: row?.id, first, rent });
    pass(`${first} ${last} in room ${rooms[i].room_number}, rent due on day ${row?.rent_due_day}`);
  } catch (e) {
    fail_(`${first} ${last} was not assigned: ${e.message}`);
  }
}

// --- one payment this month ------------------------------------------------
head('Payments');
if (created[0]?.id) {
  try {
    const p = await rpc('record_payment', {
      p_tenant_id: created[0].id,
      p_amount: created[0].rent,
      p_payment_method: 'mpesa',      // payments_method_check has no 'mobile_money'
      p_payment_type: 'rent',
      p_reference: null,
      p_notes: 'Rent received',
      p_payment_date: today.toISOString(),
    });
    pass(`recorded 1 payment for ${created[0].first} — receipt ${p.receipt_number}`);
  } catch (e) {
    fail_(`the payment was not recorded: ${e.message}`);
  }
} else {
  skip('payment — no tenant was assigned to pay');
}

const count = async (path) => (await rest(path)).length;
const summary = {
  houses: await count('/houses?select=id'),
  rooms: await count('/rooms?select=id'),
  tenants: await count('/tenants?select=id'),
  payments: await count('/payments?select=id'),
};

head('Result');
const colour = failed === 0 ? GREEN : RED;
console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
            `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
console.log(`  account now holds ${summary.houses} propert${summary.houses === 1 ? 'y' : 'ies'}, ${summary.rooms} rooms, ` +
            `${summary.tenants} tenants, ${summary.payments} payments\n`);
process.exitCode = failed === 0 ? 0 : 1;   // not process.exit(): see verify_rpc_contract.mjs
