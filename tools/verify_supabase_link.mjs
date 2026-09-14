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
import {
  loadEnv, requirePublicKey, rest,
  head, ok, bad, warn, info, GREEN, RED, RESET, BOLD, DIM,
} from './_env.mjs';

const env = loadEnv();
const publicKey = requirePublicKey(env);

const TABLES = [
  'houses', 'rooms', 'tenants', 'payments',
  'profiles', 'utility_types', 'utility_bills',
  'expenses', 'reminders', 'support_inquiries',
];

let passed = 0;
let failed = 0;
const pass = (m) => { ok(m); passed++; };
const fail_ = (m) => { bad(m); failed++; };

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
      pass(`${table.padEnd(18)} ${r.status} — refused`);
    } else if (r.status === 404) {
      fail_(`${table.padEnd(18)} 404 — table does not exist (migrations not applied?)`);
    } else if (r.status === 200 && Array.isArray(r.body) && r.body.length === 0) {
      pass(`${table.padEnd(18)} 200 but 0 rows — RLS is filtering`);
    } else if (r.status === 200) {
      fail_(
        `${table.padEnd(18)} 200 AND RETURNED ${r.body.length} ROW(S) — ` +
          `${RED}anyone can read this table${RESET}`
      );
    } else {
      warn(`${table.padEnd(18)} unexpected ${r.status}`);
    }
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

  // -------------------------------------------------------------------------
  head('5. A signed-in landlord CAN use the app');
  // -------------------------------------------------------------------------
  // Proves the policies do not over-block: sign up a throwaway account, seed it,
  // read it back, then delete everything it created.
  const email = `verify-${Date.now()}@tenantvision.test`;
  const password = `Tv-${Math.random().toString(36).slice(2)}-9A!`;

  try {
    const signUp = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: publicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        data: { full_name: 'Verification Robot', region: 'Dar es Salaam', role: 'Landlord' },
      }),
    });
    const session = await signUp.json();

    if (!signUp.ok) {
      fail_(`sign-up failed (${signUp.status}): ${session.msg || session.error_description || ''}`);
    } else if (!session.access_token) {
      warn('sign-up succeeded but returned no session (email confirmation is on)');
      info('Skipping the signed-in checks. Run tools/configure_auth.mjs to change that.');
    } else {
      pass('sign-up returned a session');
      const jwt = session.access_token;

      const prof = await rest(env, publicKey, '/profiles?select=*', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
      if (prof.status === 200 && prof.body.length === 1) {
        pass(`profile row was auto-created for ${prof.body[0].email}`);
      } else {
        fail_(`expected exactly 1 profile row, got ${prof.status} / ${JSON.stringify(prof.body).slice(0, 120)}`);
      }

      const seed = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/seed_demo_data`, {
        method: 'POST',
        headers: {
          apikey: publicKey,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      const seedBody = await seed.text();
      if (seed.ok) pass(`seed_demo_data() -> ${seedBody.replace(/"/g, '')}`);
      else fail_(`seed_demo_data() failed (${seed.status}): ${seedBody.slice(0, 200)}`);

      const houses = await rest(env, publicKey, '/houses?select=id,name', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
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

      // Tidy up.
      await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/reset_my_data`, {
        method: 'POST',
        headers: {
          apikey: publicKey,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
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
      const pw = `Iso-${Math.random().toString(36).slice(2)}-9A!`;
      const res = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
        method: 'POST',
        headers: { apikey: publicKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: mail, password: pw, data: { full_name: tag } }),
      });
      const body = await res.json();
      return { email: mail, jwt: body.access_token, id: body.user?.id };
    };

    const alice = await mkUser('iso-alice');
    const bob = await mkUser('iso-bob');

    if (!alice.jwt || !bob.jwt) {
      warn('could not create two test accounts; skipping the isolation check');
    } else {
      const asUser = (jwt) => ({ headers: { Authorization: `Bearer ${jwt}` } });

      // Alice creates a property with a recognisable name.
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
        fail_(`Alice could not create a property (${made.status})`);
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

        await rest(env, publicKey, `/houses?id=eq.${houseId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${alice.jwt}` },
        });
      }

      info(`(test accounts ${alice.email} and ${bob.email} remain)`);
    }
  } catch (e) {
    fail_(`isolation check errored — ${e.message}`);
  }

  // -------------------------------------------------------------------------
  head('Result');
  // -------------------------------------------------------------------------
  const colour = failed === 0 ? GREEN : RED;
  console.log(`  ${colour}${passed} passed, ${failed} failed${RESET}\n`);
  if (failed > 0) {
    console.log(`${DIM}If tables answered 200 with rows, run: node tools/apply_migrations.mjs${RESET}\n`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main();
