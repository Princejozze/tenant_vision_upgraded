// Creates a throwaway landlord for a UI review, with a password made for this
// run alone. Both go to stdout once — email on the first line, password on the
// second — and are stored nowhere else.
//
//   node tools/_mkuser.mjs
//   node tools/_seed_demo_ui.mjs <email> <password>     then give it some data
import { randomBytes } from 'node:crypto';
import { loadEnv, GREEN, RED, RESET, DIM } from './_env.mjs';

const env = loadEnv();
const email = `uidemo-${Date.now()}@tenantvision.test`;
// 18 random bytes, plus one of each character class so any password rule is met.
const password = `${randomBytes(18).toString('base64url')}-Aa9`;

const r = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json',
             apikey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY },
  body: JSON.stringify({ email, password }),
});
const j = await r.json().catch(() => ({}));
if (!j.access_token) {
  console.error(`${RED}FAIL${RESET} sign-up returned no session (${r.status}): ` +
                `${String(j.msg || j.error_description || j.message || '').slice(0, 200)}`);
  console.error(`${DIM}If email confirmation is on, the account needs confirming first.${RESET}`);
  process.exitCode = 1;   // not process.exit(): it can trip a libuv assertion on Windows
} else {
  console.log(email);
  console.log(password);
  console.error(`${GREEN}PASS${RESET} throwaway landlord created; the password above is not saved anywhere.`);
  console.error(`${DIM}next: node tools/_seed_demo_ui.mjs <email> <password>${RESET}`);
}
