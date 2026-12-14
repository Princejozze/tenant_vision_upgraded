// Supabase link + security verification.
//
//   node tools/verify_supabase_link.mjs
//
// NOTE ON WHAT "PASS" MEANS HERE.
// The previous version of this script passed when it could SELECT, INSERT and
// DELETE a row in the production `houses` table using the public anon key. That
// was never a connectivity check — it was a demonstration that Row Level
// Security was switched off and anybody on the internet could write to the
// database.
//
// Since supabase/migrations/0004_rls.sql, the assertion is inverted: the public
// key must now be able to reach NOTHING. That is the test.
//
// Since the launch migrations (0023-0025) it also covers the tables and
// functions added for SMS and payments: the anon role holds no grant on any of
// them, so a refusal is the only acceptable answer, and app_settings (the
// operator's SMS switches) is unreadable to signed-in landlords too.
//
// The test accounts clean up after themselves with reset_my_data().
import { randomBytes, randomUUID } from 'node:crypto';
import {
  loadEnv, requirePublicKey, rest,
  head, ok, bad, warn, info, GREEN, RED, YELLOW, RESET, BOLD, DIM,
} from './_env.mjs';

const env = loadEnv();
const publicKey = requirePublicKey(env);
const FUNCTIONS = `${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1`;

const TABLES = [
  'houses', 'rooms', 'tenants', 'payments',
  'profiles', 'utility_types', 'utility_bills',
  'expenses', 'reminders', 'support_inquiries',
];

// Tables the anon role has no grant on at all (0012, 0014, 0017, 0023, 0024).
// "200 but 0 rows" would mean a grant is back and only RLS stands in the way,
// so here only a refusal passes. `exposed` tables are ones a signed-in landlord
// reads, so PostgREST must know them: a 404 there means a missing migration.
// The server-only ones may legitimately not be exposed at all.
const NO_GRANT_TABLES = [
  ['sms_messages', { exposed: true }],
  ['sms_settings', { exposed: true }],
  ['sms_templates', { exposed: true }],
  ['subscription_orders', { exposed: true }],
  ['app_settings', { exposed: false }],
  ['gateway_callbacks', { exposed: false }],
  ['gateway_ipn', { exposed: false }],
  ['receipt_counters', { exposed: false }],
];

let passed = 0;
let failed = 0;
let skipped = 0;
const skippedWhy = [];
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };
const skip = (m) => { console.log(`  ${YELLOW}○ SKIP${RESET} ${m}`); skipped++; skippedWhy.push(m); };

const password = () => `Tv-${randomBytes(12).toString('base64url')}-9A!`;
const asUser = (jwt, init = {}) => ({ ...init, headers: { Authorization: `Bearer ${jwt}`, ...(init.headers || {}) } });
const rows = (r) => (Array.isArray(r.body) ? r.body : []);
const says = (r) => String(typeof r.body === 'string' ? r.body : (r.body?.message ?? r.body?.error ?? JSON.stringify(r.body)))
  .replace(/\s+/g, ' ').slice(0, 100);

/** POST to an edge function and read whatever comes back. */
async function callFunction(slug, { headers = {}, body = {}, query = '' } = {}) {
  try {
    const res = await fetch(`${FUNCTIONS}/${slug}${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 160) }; }
    return { status: res.status, json };
  } catch (e) {
    return { status: 0, json: { error: e.message } };
  }
}

/** Reads `table` with `key`/`jwt`; refused (401/403) or hidden (404 where allowed) passes. */
function judgeNoGrant(label, table, r, { exposed, who }) {
  const pad = table.padEnd(20);
  if (r.status === 401 || r.status === 403) {
    pass(`${pad} ${r.status} — refused to ${who}`);
  } else if (r.status === 404 && !exposed) {
    pass(`${pad} 404 — not exposed through the API at all`);
  } else if (r.status === 404) {
    fail_(`${pad} 404 — PostgREST does not know this table (migrations not applied?)`);
  } else if (r.status === 200 && rows(r).length > 0) {
    fail_(`${pad} 200 AND RETURNED ${rows(r).length} ROW(S) — ${RED}${who} can read ${label}${RESET}`);
  } else if (r.status === 200) {
    fail_(`${pad} 200 with 0 rows — ${who} holds a grant it should not have; only RLS is in the way (re-apply 0023/0024)`);
  } else {
    fail_(`${pad} unexpected ${r.status} ${says(r)}`);
  }
}

async function main() {
  console.log(`${BOLD}Tenant Vision — Supabase verification${RESET}`);
  info(`project  ${env.SUPABASE_PROJECT_REF}`);
  info(`public key ${publicKey.slice(0, 16)}…`);

  // -------------------------------------------------------------------------
  head('1. The project is reachable');
  // -------------------------------------------------------------------------
  try {
    const r = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: publicKey },
    });
    if (r.ok) pass(`auth endpoint answered ${r.status}`);
    else fail_(`auth endpoint answered ${r.status}`);
  } catch (e) {
    fail_(`cannot reach ${env.SUPABASE_URL} — ${e.message}`);
  }

  // -------------------------------------------------------------------------
  head('2. Auth is configured the way the app expects');
  // -------------------------------------------------------------------------
  try {
    const r = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: publicKey },
    });
    const s = await r.json();

    if (s.disable_signup === false) pass('sign-up is enabled');
    else fail_('sign-up is DISABLED — nobody can create an account');

    if (s.mailer_autoconfirm === true) {
      pass('email auto-confirm is on — sign-up signs the user straight in');
    } else {
      warn('email confirmation is required — sign-up shows a "check your inbox" screen');
      info('To change: node tools/configure_auth.mjs');
    }

    if (s.external?.google === true) pass('Google provider is enabled');
    else warn('Google provider is not enabled — see SUPABASE_SETUP.md, Task C');
  } catch (e) {
    fail_(`could not read auth settings — ${e.message}`);
  }

  // -------------------------------------------------------------------------
  head('3. The public key is locked out of every table  ← the security test');
  // -------------------------------------------------------------------------
  for (const table of TABLES) {
    const r = await rest(env, publicKey, `/${table}?select=*&limit=1`);

    if (r.status === 401 || r.status === 403) {
      pass(`${table.padEnd(20)} ${r.status} — refused`);
    } else if (r.status === 404) {
      fail_(`${table.padEnd(20)} 404 — table does not exist (migrations not applied?)`);
    } else if (r.status === 200 && Array.isArray(r.body) && r.body.length === 0) {
      pass(`${table.padEnd(20)} 200 but 0 rows — RLS is filtering`);
    } else if (r.status === 200) {
      fail_(
        `${table.padEnd(20)} 200 AND RETURNED ${r.body.length} ROW(S) — ` +
          `${RED}anyone can read this table${RESET}`
      );
    } else {
      warn(`${table.padEnd(20)} unexpected ${r.status}`);
    }
  }

  head('   ...and out of every SMS and payment table, with no grant at all');
  for (const [table, opts] of NO_GRANT_TABLES) {
    const r = await rest(env, publicKey, `/${table}?select=*&limit=1`);
    judgeNoGrant(table, table, r, { ...opts, who: 'the public key' });
  }

  head('   ...and out of the database functions');
  // GET runs a function read-only, so even a wrongly granted one changes nothing.
  for (const [fn, qs] of [
    ['seed_demo_data', ''],
    ['reset_my_data', ''],
    ['effective_plan', `?p_uid=${randomUUID()}`],
    ['create_property_with_rooms', '?p_name=x&p_location=x&p_address=x&p_property_type=single&p_units_per_floor=%7B1%7D'],
  ]) {
    const r = await rest(env, publicKey, `/rpc/${fn}${qs}`, { method: 'GET' });
    if (r.status === 401 || r.status === 403) pass(`${fn.padEnd(28)} ${r.status} — refused`);
    else fail_(`${fn.padEnd(28)} ${r.status} — the public key reached it (${says(r)})`);
  }

  // -------------------------------------------------------------------------
  head('4. The public key cannot write');
  // -------------------------------------------------------------------------
  const write = await rest(env, publicKey, '/houses', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      name: '__RLS_PROBE__',
      location: 'nowhere',
      address: 'nowhere',
    }),
  });

  if (write.ok) {
    fail_(
      `INSERT SUCCEEDED with the public key — ${RED}the database is writable by anyone${RESET}`
    );
    // Clean up after ourselves so the probe doesn't leave litter behind.
    const id = Array.isArray(write.body) && write.body[0]?.id;
    if (id) {
      await rest(env, publicKey, `/houses?id=eq.${id}`, { method: 'DELETE' });
      info('(probe row removed)');
    }
  } else {
    pass(`INSERT refused with ${write.status}`);
  }

  // A queued row is what the dispatcher sends, so this one matters most. The
  // number is not a phone number at all, in case it ever were accepted.
  const smsWrite = await rest(env, publicKey, '/sms_messages', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      landlord_id: randomUUID(), kind: 'announcement', phone: '000000000000',
      body: '__RLS_PROBE__', status: 'skipped',
    }),
  });
  if (smsWrite.status === 401 || smsWrite.status === 403) pass(`sms_messages INSERT refused with ${smsWrite.status}`);
  else fail_(`sms_messages INSERT answered ${smsWrite.status} with the public key — ${says(smsWrite)}`);

  // -------------------------------------------------------------------------
  head('5. A signed-in landlord CAN use the app — and no more');
  // -------------------------------------------------------------------------
  // Proves the policies do not over-block: sign up a throwaway account, seed it,
  // read it back, then delete everything it created.
  const email = `verify-${Date.now()}@tenantvision.test`;

  try {
    const signUp = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: publicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: password(),
        data: { full_name: 'Verification Robot', region: 'Dar es Salaam', role: 'Landlord' },
      }),
    });
    const session = await signUp.json();

    if (!signUp.ok) {
      fail_(`sign-up failed (${signUp.status}): ${session.msg || session.error_description || ''}`);
    } else if (!session.access_token) {
      warn('sign-up succeeded but returned no session (email confirmation is on)');
      skip('signed-in checks — sign-up returned no session (email confirmation is on); run tools/configure_auth.mjs');
    } else {
      pass('sign-up returned a session');
      const jwt = session.access_token;

      const prof = await rest(env, publicKey, '/profiles?select=*', asUser(jwt));
      if (prof.status === 200 && prof.body.length === 1) {
        pass(`profile row was auto-created for ${prof.body[0].email}`);
      } else {
        fail_(`expected exactly 1 profile row, got ${prof.status} / ${JSON.stringify(prof.body).slice(0, 120)}`);
      }

      const seed = await rest(env, publicKey, '/rpc/seed_demo_data', asUser(jwt, { method: 'POST', body: '{}' }));
      if (seed.ok) pass(`seed_demo_data() -> ${String(seed.body).replace(/"/g, '')}`);
      else fail_(`seed_demo_data() failed (${seed.status}): ${says(seed)}`);

      const houses = await rest(env, publicKey, '/houses?select=id,name', asUser(jwt));
      if (houses.status === 200 && houses.body.length === 3) {
        pass(`landlord reads back their own 3 properties`);
      } else {
        fail_(`expected 3 houses, got ${houses.status} / ${JSON.stringify(houses.body).slice(0, 120)}`);
      }

      // The real isolation test: the anon key must not see what we just created.
      const leak = await rest(env, publicKey, '/houses?select=id&limit=1');
      if (leak.status === 200 && Array.isArray(leak.body) && leak.body.length > 0) {
        fail_(`${RED}LEAK: the public key can see the rows just created${RESET}`);
      } else {
        pass('the public key still sees nothing after rows exist');
      }

      // Their own SMS switch, which the SMS page reads and writes.
      const sms = await rest(env, publicKey, '/sms_settings?select=enabled', asUser(jwt));
      if (sms.status === 200 && rows(sms).length === 1 && rows(sms)[0].enabled === false) {
        pass('the landlord reads their own SMS settings — off until they turn it on');
      } else {
        fail_(`own sms_settings: ${sms.status} ${JSON.stringify(sms.body).slice(0, 120)}`);
      }

      // The operator's switches (sms_enabled, the service-wide daily cap)
      // are read only by SECURITY DEFINER functions (0024).
      const appSettings = await rest(env, publicKey, '/app_settings?select=*', asUser(jwt));
      judgeNoGrant('app_settings', 'app_settings', appSettings, { exposed: false, who: 'a signed-in landlord' });

      // The send log is a record; the landlord reads it and never writes it.
      const logWrite = await rest(env, publicKey, '/sms_messages', asUser(jwt, {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          landlord_id: session.user.id, kind: 'announcement', phone: '000000000000',
          body: '__RLS_PROBE__', status: 'skipped',
        }),
      }));
      if (logWrite.status === 401 || logWrite.status === 403) {
        pass(`the landlord cannot write to the SMS log (${logWrite.status})`);
      } else {
        fail_(`a landlord INSERT into sms_messages answered ${logWrite.status} — ${says(logWrite)}`);
      }

      // Tidy up.
      const reset = await rest(env, publicKey, '/rpc/reset_my_data', asUser(jwt, { method: 'POST', body: '{}' }));
      const after = await rest(env, publicKey, '/houses?select=id', asUser(jwt));
      if (reset.ok && rows(after).length === 0) pass('reset_my_data() removed the sample data');
      else fail_(`clean-up: reset_my_data() ${reset.status}, ${rows(after).length} house(s) left`);
      info(`(test account ${email} left behind — delete it in Authentication -> Users)`);
    }
  } catch (e) {
    fail_(`signed-in checks errored — ${e.message}`);
  }

  // -------------------------------------------------------------------------
  head('6. One landlord cannot see another  ← the test that was missing');
  // -------------------------------------------------------------------------
  // Every check above used the ANONYMOUS key. That is not the same question as
  // "can a signed-in user see someone else's rows", and the difference hid a
  // real hole: the project carried pre-existing "Allow authenticated all"
  // policies with a `true` qualifier. PostgreSQL ORs permissive policies
  // together, so `true OR (landlord_id = auth.uid())` was always true. The anon
  // tests still passed, because a revoked GRANT is checked before any policy.
  //
  // This creates two real accounts and has each try to read the other's data.
  try {
    const mkUser = async (tag) => {
      const mail = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@tenantvision.test`;
      const res = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
        method: 'POST',
        headers: { apikey: publicKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: mail, password: password(), data: { full_name: tag } }),
      });
      const body = await res.json();
      return { email: mail, jwt: body.access_token, id: body.user?.id };
    };

    const alice = await mkUser('iso-alice');
    const bob = await mkUser('iso-bob');

    if (!alice.jwt || !bob.jwt) {
      warn('could not create two test accounts; skipping the isolation check');
      skip('isolation check — could not create two test accounts');
    } else {
      // Alice creates a property with a recognisable name. A direct insert,
      // so it goes through the plan-limit trigger too: one property is what
      // the Free plan allows.
      const marker = `ISOLATION-PROBE-${Date.now()}`;
      const made = await rest(env, publicKey, '/houses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alice.jwt}`,
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          landlord_id: alice.id,
          name: marker,
          location: 'Private',
          address: 'Private',
        }),
      });

      if (!made.ok) {
        fail_(`Alice could not create a property (${made.status} ${says(made)})`);
      } else {
        const houseId = made.body[0].id;
        pass('Alice created a property');

        // Bob lists houses.
        const bobSees = await rest(env, publicKey, '/houses?select=id,name', asUser(bob.jwt));
        const leaked = Array.isArray(bobSees.body)
          ? bobSees.body.filter((h) => h.name === marker)
          : [];

        if (leaked.length > 0) {
          fail_(`${RED}LEAK: Bob can see Alice's property${RESET}`);
        } else {
          pass("Bob cannot see Alice's property");
        }

        if (Array.isArray(bobSees.body) && bobSees.body.length === 0) {
          pass('Bob\'s own list is empty, as it should be');
        } else if (Array.isArray(bobSees.body)) {
          fail_(`Bob sees ${bobSees.body.length} house(s) he never created`);
        }

        // Bob tries to read it by id, edit it, and delete it.
        const direct = await rest(env, publicKey, `/houses?id=eq.${houseId}`, asUser(bob.jwt));
        if (Array.isArray(direct.body) && direct.body.length === 0) {
          pass('Bob cannot fetch it by id either');
        } else {
          fail_(`${RED}LEAK: Bob fetched Alice's property directly${RESET}`);
        }

        const edit = await rest(env, publicKey, `/houses?id=eq.${houseId}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${bob.jwt}`,
            Prefer: 'return=representation',
          },
          body: JSON.stringify({ name: 'HIJACKED' }),
        });
        const changed = Array.isArray(edit.body) && edit.body.length > 0;
        if (changed) fail_(`${RED}LEAK: Bob edited Alice's property${RESET}`);
        else pass('Bob cannot edit it');

        const del = await rest(env, publicKey, `/houses?id=eq.${houseId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${bob.jwt}`, Prefer: 'return=representation' },
        });
        const removed = Array.isArray(del.body) && del.body.length > 0;
        if (removed) fail_(`${RED}LEAK: Bob deleted Alice's property${RESET}`);
        else pass('Bob cannot delete it');

        // And it is still Alice's, unchanged.
        const still = await rest(env, publicKey, `/houses?id=eq.${houseId}&select=name`, asUser(alice.jwt));
        if (Array.isArray(still.body) && still.body[0]?.name === marker) {
          pass('Alice still has her property, untouched');
        } else {
          fail_('Alice\'s property was altered or lost');
        }
      }

      // The SMS switch is writable by its owner, so the policy is all that
      // stops Bob switching Alice's texts on (they would go at her cost).
      const bobReads = await rest(env, publicKey, `/sms_templates?landlord_id=eq.${alice.id}&select=id`, asUser(bob.jwt));
      if (bobReads.status === 200 && rows(bobReads).length === 0) pass("Bob cannot read Alice's SMS templates");
      else fail_(`Bob reading Alice's SMS templates: ${bobReads.status} ${rows(bobReads).length} row(s)`);

      const flip = await rest(env, publicKey, `/sms_settings?landlord_id=eq.${alice.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${bob.jwt}`, Prefer: 'return=representation' },
        body: JSON.stringify({ enabled: true }),
      });
      const aliceSms = await rest(env, publicKey, '/sms_settings?select=enabled', asUser(alice.jwt));
      if (rows(flip).length === 0 && rows(aliceSms)[0]?.enabled === false) {
        pass("Bob cannot switch on Alice's SMS");
      } else {
        fail_(`${RED}Bob changed Alice's SMS settings (${flip.status}); hers now read ${JSON.stringify(aliceSms.body).slice(0, 80)}${RESET}`);
      }

      for (const who of [alice, bob]) {
        await rest(env, publicKey, '/rpc/reset_my_data', asUser(who.jwt, { method: 'POST', body: '{}' }));
      }
      const leftover = await rest(env, publicKey, '/houses?select=id', asUser(alice.jwt));
      if (rows(leftover).length === 0) pass('reset_my_data() removed what Alice created');
      else fail_(`Alice still has ${rows(leftover).length} property(ies) after clean-up`);

      info(`(test accounts ${alice.email} and ${bob.email} remain)`);
    }
  } catch (e) {
    fail_(`isolation check errored — ${e.message}`);
  }

  // -------------------------------------------------------------------------
  head('7. Server functions refuse strangers');
  // -------------------------------------------------------------------------
  // None of these probes can reach a gateway or text anyone, even if a door
  // were open: the dispatcher is asked for one message that does not exist,
  // the checkouts name a network AzamPay does not have, and the callback
  // names an order that was never created.
  const dispatchBody = { message_id: randomUUID() };
  const noKey = await callFunction('sms-dispatch', { body: dispatchBody });
  if (noKey.status === 401) {
    pass('sms-dispatch without a key — 401');
    const anonKey = await callFunction('sms-dispatch', {
      headers: { Authorization: `Bearer ${publicKey}` }, body: dispatchBody,
    });
    if (anonKey.status === 401) pass('sms-dispatch with the public key — 401');
    else fail_(`sms-dispatch accepted the public key — HTTP ${anonKey.status}`);
  } else if (noKey.status === 404) {
    fail_('sms-dispatch is not deployed (404) — run node tools/deploy_functions.mjs');
  } else {
    fail_(`${RED}sms-dispatch answered ${noKey.status} to a caller with no key${RESET}`);
  }

  const callback = await callFunction('azampay-callback', {
    body: {
      utilityref: `TV-PROBE-${Date.now()}`, reference: 'probe', transactionstatus: 'success',
      amount: '50000', operator: 'Azampesa', msisdn: '0700000000',
    },
  });
  if (callback.status === 401) {
    pass('azampay-callback without its secret — 401, before anything was read or logged');
  } else if (callback.status === 503) {
    pass('azampay-callback without its secret — 503: not configured (no secret, or an invalid AZAMPAY_ENV), so it refuses every callback (fails closed)');
    warn('set AZAMPAY_CALLBACK_SECRET and run tools/deploy_functions.mjs before payments are switched on');
  } else {
    fail_(`${RED}azampay-callback answered ${callback.status} to an unauthenticated callback${RESET}`);
  }

  for (const slug of ['azampay-checkout', 'pesapal-checkout']) {
    const r = await callFunction(slug, {
      headers: { apikey: publicKey },
      body: { plan_type: 'basic', billing_period: 'monthly', provider: 'NotANetwork', phone: '12345' },
    });
    if (r.status === 401) pass(`${slug} without a session — 401`);
    else fail_(`${slug} answered ${r.status} to a caller with no session`);
  }

  // -------------------------------------------------------------------------
  head('Result');
  // -------------------------------------------------------------------------
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${BOLD}${failed === 0 ? 'PASS' : 'FAIL'}${RESET}${colour}  ` +
              `${passed} passed, ${failed} failed, ${skipped} skipped${RESET}`);
  for (const why of skippedWhy) console.log(`  ${DIM}  skipped: ${why}${RESET}`);
  console.log();
  if (failed > 0) {
    console.log(`${DIM}If tables answered 200 with rows, run: node tools/apply_migrations.mjs${RESET}\n`);
  }
  // exitCode, not process.exit(): exiting with fetch sockets still open trips a
  // libuv assertion on Windows (Node 24) and turns a pass into exit code 127.
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
