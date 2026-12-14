// Checks that "Load sample data" cannot run twice, and what it leaves behind.
//
//   node tools/verify_seed_guard.mjs
//
// seed_demo_data() guards itself by asking whether the account already has
// properties. Reading that and acting on it are two steps, so two calls arriving
// together both saw an empty account and both seeded — a double click produced
// six properties, thirty-four rooms and every tenant listed twice.
//
// Migration 0010 takes a transaction-level advisory lock keyed on the user, so
// the second call waits and then correctly reports that it skipped. This asserts
// that, sequentially and concurrently.
//
// Since 0023 the sample is loaded past the plan limits: three properties and
// seventeen rooms, on a Free account that may hold one and five. Until it is
// cleared with reset_my_data(), every further property or room is refused
// with PLAN_LIMIT — asserted here, along with what else the seed must get
// right: receipts numbered by the trigger from each payment's own date (in
// Dar es Salaam), and not a single SMS queued for its made-up tenants.
import { randomBytes } from 'node:crypto';
import {
  loadEnv, requirePublicKey, head, ok, bad, info,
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

const seed = () => api('/rest/v1/rpc/seed_demo_data', { method: 'POST', body: '{}' });
const reset = () => api('/rest/v1/rpc/reset_my_data', { method: 'POST', body: '{}' });
const rowsOf = (res) => (Array.isArray(res.body) ? res.body : []);

function says(res) {
  const b = res.body;
  const text = typeof b === 'string' ? b : (b?.message ?? b?.error ?? JSON.stringify(b));
  return String(text ?? '').replace(/\s+/g, ' ').slice(0, 120);
}

/** Pass when refused with '<code>: …'. */
function expectCode(res, code, label) {
  const text = String(typeof res.body === 'string' ? res.body : (res.body?.message ?? '')).trim();
  const m = /^([A-Z_]{3,}):\s*([\s\S]*)$/.exec(text);
  if (!res.ok && m?.[1] === code) pass(`${label} — ${code}: ${m[2].slice(0, 80)}`);
  else if (res.ok) fail_(`${label} — it was ACCEPTED (expected ${code})`);
  else fail_(`${label} — expected ${code}, got ${res.status} ${says(res)}`);
}

async function counts() {
  const [h, r, t] = await Promise.all([
    api('/rest/v1/houses?select=id'),
    api('/rest/v1/rooms?select=id'),
    api('/rest/v1/tenants?select=id'),
  ]);
  return {
    houses: Array.isArray(h.body) ? h.body.length : -1,
    rooms: Array.isArray(r.body) ? r.body.length : -1,
    tenants: Array.isArray(t.body) ? t.body.length : -1,
  };
}

const EXPECTED = { houses: 3, rooms: 17, tenants: 12 };
const same = (a, b) =>
  a.houses === b.houses && a.rooms === b.rooms && a.tenants === b.tenants;
const show = (c) => `houses=${c.houses} rooms=${c.rooms} tenants=${c.tenants}`;

/** A property the size the web form makes by default. */
const oneMoreProperty = () => api('/rest/v1/rpc/create_property_with_rooms', {
  method: 'POST',
  body: JSON.stringify({
    p_name: 'Seed Guard Extra', p_location: 'Testville', p_address: 'Plot 9',
    p_property_type: 'single', p_units_per_floor: [1],
    p_description: null, p_has_utilities: false,
  }),
});

async function main() {
  console.log(`${BOLD}Tenant Vision — seed guard${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);

  const email = `seedguard-${Date.now()}@tenantvision.test`;
  const password = `Seed-${randomBytes(12).toString('base64url')}-9a!`;

  const up = await api('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, data: { full_name: 'Seed Guard' } }),
  });
  if (!up.ok || !up.body.access_token) {
    fail_(`could not create a test account (${up.status})`);
    process.exitCode = 1;
    return;
  }
  jwt = up.body.access_token;

  try {
    // ---------------------------------------------------------------------
    head('1. A brand-new account starts empty');
    // ---------------------------------------------------------------------
    // This is what exposed the permissive-policy leak: a fresh account was
    // reporting three houses it had never created.
    const start = await counts();
    if (start.houses === 0 && start.rooms === 0 && start.tenants === 0) {
      pass('nothing visible before seeding');
    } else {
      fail_(`${RED}a new account can already see ${show(start)}${RESET}`);
    }

    // ---------------------------------------------------------------------
    head('2. Seeding twice in a row');
    // ---------------------------------------------------------------------
    const first = await seed();
    if (first.ok && /seeded/i.test(String(first.body))) {
      pass(`1st call -> ${String(first.body).replace(/"/g, '')}`);
    } else {
      fail_(`1st call did not seed: ${first.status} ${says(first)}`);
    }

    const afterFirst = await counts();
    if (same(afterFirst, EXPECTED)) pass(`after 1st: ${show(afterFirst)}`);
    else fail_(`after 1st expected ${show(EXPECTED)}, got ${show(afterFirst)}`);

    const second = await seed();
    if (/skipped/i.test(String(second.body))) pass('2nd call was refused');
    else fail_(`2nd call was not refused: ${String(second.body)}`);

    const afterSecond = await counts();
    if (same(afterSecond, EXPECTED)) pass(`still ${show(afterSecond)}`);
    else fail_(`${RED}duplicated to ${show(afterSecond)}${RESET}`);

    // ---------------------------------------------------------------------
    head('3. With the sample loaded, a Free account is full  (0023)');
    // ---------------------------------------------------------------------
    // The sample is let past the limits for its own transaction only. After
    // it, the triggers count it like anything else.
    const planRes = await api('/rest/v1/plans?key=eq.free&select=name,max_properties,max_rooms');
    const plan = rowsOf(planRes)[0];
    if (!plan) {
      fail_(`could not read the Free plan from public.plans (${planRes.status} ${says(planRes)})`);
    } else {
      const maxP = Number(plan.max_properties);
      const maxR = Number(plan.max_rooms);
      info(`${plan.name}: ${maxP < 0 ? 'unlimited' : maxP} propert${maxP === 1 ? 'y' : 'ies'}, ${maxR < 0 ? 'unlimited' : maxR} rooms`);

      if (maxP >= 0 && EXPECTED.houses >= maxP) {
        expectCode(await oneMoreProperty(), 'PLAN_LIMIT', 'another property is refused');
      } else {
        skip(`property limit — the ${plan.name} plan holds more than the sample's ${EXPECTED.houses} properties`);
      }

      if (maxR >= 0 && EXPECTED.rooms >= maxR) {
        const anyHouse = rowsOf(await api('/rest/v1/houses?select=id&limit=1'))[0]?.id;
        const room = await api('/rest/v1/rooms', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            house_id: anyHouse, room_number: 'Z-99', floor: 'Ground',
            rent_amount: 0, deposit_amount: 0, status: 'vacant',
          }),
        });
        expectCode(room, 'PLAN_LIMIT', 'another room in a sample property is refused');
      } else {
        skip(`room limit — the ${plan.name} plan holds more than the sample's ${EXPECTED.rooms} rooms`);
      }

      const stillSeeded = await counts();
      if (same(stillSeeded, EXPECTED)) pass(`and the refusals wrote nothing: ${show(stillSeeded)}`);
      else fail_(`after the refusals expected ${show(EXPECTED)}, got ${show(stillSeeded)}`);
    }

    // ---------------------------------------------------------------------
    head('4. Receipts and texts the sample leaves behind  (0023, 0024)');
    // ---------------------------------------------------------------------
    // The seed writes its payments without receipt numbers; the trigger fills
    // them in from each payment's own date, in Dar es Salaam (UTC+3, no DST).
    // The old seed numbered months of history with today's date.
    const pays = rowsOf(await api('/rest/v1/payments?select=receipt_number,payment_date'));
    if (!pays.length) {
      fail_('the sample has no payments to check');
    } else {
      const wrong = pays.filter((p) => {
        const m = /^REC-(\d{8})-\d{4,}$/.exec(String(p.receipt_number || ''));
        if (!m) return true;
        const eat = new Date(new Date(p.payment_date).getTime() + 3 * 3600e3)
          .toISOString().slice(0, 10).replace(/-/g, '');
        return m[1] !== eat;
      });
      if (wrong.length === 0) {
        pass(`all ${pays.length} sample payments are numbered from their own date (EAT)`);
      } else {
        const w = wrong[0];
        fail_(`${wrong.length} of ${pays.length} receipts do not match their payment date — ` +
              `e.g. ${w.receipt_number} for a payment on ${w.payment_date}`);
      }
      const distinct = new Set(pays.map((p) => p.receipt_number)).size;
      if (distinct === pays.length) pass('and no two share a number');
      else fail_(`${pays.length - distinct} duplicate receipt number(s)`);
    }

    // Twelve made-up tenancies and their payments must not queue one SMS: the
    // seed flags its own transaction, SMS is off for a new account, and the
    // sample tenants are on the list the gates never text.
    const sms = await api('/rest/v1/sms_messages?select=id,status');
    if (sms.ok && rowsOf(sms).length === 0) pass('loading the sample queued no SMS, not even a skipped one');
    else if (sms.ok) fail_(`loading the sample left ${rowsOf(sms).length} SMS row(s) for its made-up tenants`);
    else fail_(`could not read the SMS log: ${sms.status} ${says(sms)}`);

    // ---------------------------------------------------------------------
    head('5. Two calls at the same instant  (the double-click)');
    // ---------------------------------------------------------------------
    await reset();
    const cleared = await counts();
    if (cleared.houses === 0) pass('reset_my_data() cleared everything');
    else fail_(`reset left ${show(cleared)}`);

    const [a, b] = await Promise.all([seed(), seed()]);
    const results = [String(a.body), String(b.body)];
    const seeded = results.filter((r) => /seeded/i.test(r)).length;
    const skippedSeeds = results.filter((r) => /skipped/i.test(r)).length;

    if (seeded === 1 && skippedSeeds === 1) {
      pass('exactly one seeded, one skipped');
    } else {
      fail_(`${RED}expected one seeded and one skipped, got: ${results.join(' | ').slice(0, 160)}${RESET}`);
    }

    const afterRace = await counts();
    if (same(afterRace, EXPECTED)) pass(`after the pair: ${show(afterRace)}`);
    else fail_(`${RED}after the pair: ${show(afterRace)} (expected ${show(EXPECTED)})${RESET}`);

    // ---------------------------------------------------------------------
    head('6. Clearing the sample frees the plan again');
    // ---------------------------------------------------------------------
    await reset();
    const extra = await oneMoreProperty();
    if (extra.ok) pass('after reset_my_data() a property can be added again');
    else fail_(`after reset_my_data() a property was still refused: ${extra.status} ${says(extra)}`);
  } catch (e) {
    fail_(e.message);
  } finally {
    head('Cleanup');
    const r = await reset();
    const left = await counts();
    if (r.ok && left.houses === 0 && left.rooms === 0 && left.tenants === 0) {
      pass('reset_my_data() left the account empty');
    } else {
      fail_(`clean-up left ${show(left)} (${r.status} ${says(r)})`);
    }
    info(`account ${email} remains — delete in Authentication -> Users`);
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log();
  // exitCode, not process.exit(): exiting with fetch sockets still open trips a
  // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
