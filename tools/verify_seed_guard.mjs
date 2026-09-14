// Checks that "Load sample data" cannot run twice.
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
import {
  loadEnv, requirePublicKey, head, ok, bad, info,
  GREEN, RED, RESET, BOLD,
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

const seed = () => api('/rest/v1/rpc/seed_demo_data', { method: 'POST', body: '{}' });
const reset = () => api('/rest/v1/rpc/reset_my_data', { method: 'POST', body: '{}' });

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

async function main() {
  console.log(`${BOLD}Tenant Vision — seed guard${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);

  const email = `seedguard-${Date.now()}@tenantvision.test`;
  const password = `Seed-${Math.random().toString(36).slice(2)}-9A!`;

  const up = await api('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, data: { full_name: 'Seed Guard' } }),
  });
  if (!up.ok || !up.body.access_token) {
    fail_(`could not create a test account (${up.status})`);
    process.exit(1);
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
    pass(`1st call -> ${String(first.body).replace(/"/g, '')}`);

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
    head('3. Two calls at the same instant  (the double-click)');
    // ---------------------------------------------------------------------
    await reset();
    const cleared = await counts();
    if (cleared.houses === 0) pass('reset_my_data() cleared everything');
    else fail_(`reset left ${show(cleared)}`);

    const [a, b] = await Promise.all([seed(), seed()]);
    const results = [String(a.body), String(b.body)];
    const seeded = results.filter((r) => /seeded/i.test(r)).length;
    const skipped = results.filter((r) => /skipped/i.test(r)).length;

    if (seeded === 1 && skipped === 1) {
      pass('exactly one seeded, one skipped');
    } else {
      fail_(`${RED}both calls seeded — the guard is not concurrency-safe${RESET}`);
    }

    const afterRace = await counts();
    if (same(afterRace, EXPECTED)) pass(`after the pair: ${show(afterRace)}`);
    else fail_(`${RED}after the pair: ${show(afterRace)} (expected ${show(EXPECTED)})${RESET}`);
  } catch (e) {
    fail_(e.message);
  } finally {
    head('Cleanup');
    await reset();
    info(`demo data removed (account ${email} remains)`);
  }

  head('Result');
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${passed} passed, ${failed} failed${RESET}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
