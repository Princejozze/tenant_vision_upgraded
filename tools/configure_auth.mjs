// Configures the project's Auth settings through the Supabase Management API,
// so none of it has to be clicked through the dashboard.
//
//   node tools/configure_auth.mjs           apply the settings below
//   node tools/configure_auth.mjs --show    just print current settings
//
// Requires SUPABASE_ACCESS_TOKEN in .env (SUPABASE_SETUP.md, Task A).
import {
  loadEnv, requireAccessToken, requirePublicKey,
  head, ok, info, warn, bad, fail, BOLD, RESET, DIM,
} from './_env.mjs';

const env = loadEnv();
const token = requireAccessToken(env);
const SHOW_ONLY = process.argv.includes('--show');

const API = `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/config/auth`;

const SITE_URL = env.SITE_URL || 'http://localhost:8085';

// Where a magic link / password-recovery / OAuth redirect is allowed to land.
// 8085 is the port tools/serve_web.mjs listens on.
const REDIRECT_URLS = [
  `${SITE_URL}/**`,
  'http://localhost:8085/**',
  'http://127.0.0.1:8085/**',
  'http://localhost:8080/**',
  'http://127.0.0.1:8080/**',
  'io.supabase.tenantvision://login-callback/**', // Flutter deep link
];

async function getConfig() {
  const res = await fetch(API, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) fail(`Could not read auth config (HTTP ${res.status}): ${await res.text()}`);
  return res.json();
}

async function patchConfig(patch) {
  const res = await fetch(API, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) fail(`Could not update auth config (HTTP ${res.status}): ${await res.text()}`);
  return res.json();
}

function show(cfg) {
  head('Current auth settings');
  info(`site_url                  ${cfg.site_url}`);
  info(`uri_allow_list            ${cfg.uri_allow_list || '(empty)'}`);
  info(`mailer_autoconfirm        ${cfg.mailer_autoconfirm}   ${
    cfg.mailer_autoconfirm ? '(sign-up signs the user straight in)' : '(email confirmation required)'
  }`);
  info(`disable_signup            ${cfg.disable_signup}`);
  info(`password_min_length       ${cfg.password_min_length}`);
  info(`external_google_enabled   ${cfg.external_google_enabled}`);
  info(`jwt_exp                   ${cfg.jwt_exp}s`);

  /* The single most common Google failure is redirect_uri_mismatch: the URI
     Supabase sends is not registered on the Google OAuth client. Google blocks
     it on their own page, so the app never sees the error and cannot explain
     it. Print the exact string here so it can be copied rather than retyped. */
  if (cfg.external_google_enabled) {
    head('Google OAuth client must have this redirect URI');
    info(`${env.SUPABASE_URL}/auth/v1/callback`);
    info('Google Cloud Console -> Credentials -> your OAuth client ->');
    info('Authorised redirect URIs. It must match character for character.');
    if (cfg.external_google_client_id) {
      info(`client_id: ${cfg.external_google_client_id}`);
    }
  }
}

async function main() {
  console.log(`${BOLD}Tenant Vision — configure auth${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);
  requirePublicKey(env);

  const before = await getConfig();
  show(before);

  if (SHOW_ONLY) return;

  const patch = {
    site_url: SITE_URL,
    uri_allow_list: REDIRECT_URLS.join(','),

    // You chose "sign-up signs the user in immediately", which needs this on.
    // The sign-up page still handles the confirmation flow if it's ever
    // switched back off.
    mailer_autoconfirm: true,

    disable_signup: false,
    password_min_length: 8,
  };

  // Google is only touched if both credentials are present, so running this
  // script without them never disables an already-working provider.
  if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET) {
    patch.external_google_enabled = true;
    patch.external_google_client_id = env.GOOGLE_OAUTH_CLIENT_ID;
    patch.external_google_secret = env.GOOGLE_OAUTH_CLIENT_SECRET;
  }

  head('Applying');
  const after = await patchConfig(patch);

  ok(`site_url            -> ${after.site_url}`);
  ok(`redirect allow-list -> ${REDIRECT_URLS.length} entries`);
  ok(`mailer_autoconfirm  -> ${after.mailer_autoconfirm}`);
  ok(`password_min_length -> ${after.password_min_length}`);

  if (patch.external_google_enabled) {
    ok(`google              -> enabled`);
    info(`redirect URI registered in Google Cloud must be:`);
    info(`  ${env.SUPABASE_URL}/auth/v1/callback`);
  } else {
    warn('google — left as-is (no GOOGLE_OAUTH_CLIENT_ID / _SECRET in .env)');
    info('The "Continue with Google" button stays wired but shows a clear');
    info('message until you finish Task C in SUPABASE_SETUP.md.');
  }

  if (!after.mailer_autoconfirm) {
    bad('mailer_autoconfirm did not stick — sign-up will require an email click.');
    info('Set it manually: Authentication -> Sign In / Providers -> Email -> untick "Confirm email".');
  }

  console.log(`\n${DIM}Next: node tools/verify_supabase_link.mjs${RESET}\n`);
}

main().catch((e) => fail(e.message));
