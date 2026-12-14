// Configures the project's Auth settings through the Supabase Management API,
// so none of it has to be clicked through the dashboard.
//
//   node tools/configure_auth.mjs                       production settings (SITE_URL must be https)
//   node tools/configure_auth.mjs --recovery-template   ...and the password-reset email
//   node tools/configure_auth.mjs --confirm-email on    ...and require email confirmation
//   node tools/configure_auth.mjs --confirm-email off   ...or sign new users straight in
//   node tools/configure_auth.mjs --dev                 allow http://localhost too (development)
//   node tools/configure_auth.mjs --show                only print the current settings
//
// What it sets:
//   site_url            SITE_URL from .env -- refused unless https://, except with --dev
//   redirect allow-list SITE_URL/**, PREVIEW_URL/** if set, the Flutter deep link,
//                       and the localhost entries only with --dev
//   password_min_length 8, sign-ups enabled, Google when both credentials are in .env
//
// --confirm-email follows the dashboard's "Confirm email" switch:
//   on  -> mailer_autoconfirm = false: a new account must click the emailed link
//   off -> mailer_autoconfirm = true:  sign-up signs the user straight in
// Without the flag the current setting is left exactly as it is.
//
// --recovery-template replaces the reset-password email with a link straight
// to the app -- {{ .SiteURL }}/reset-password.html?token_hash=...&type=recovery
// -- which reset-password.html redeems with verifyOtp(). Unlike the default
// link it works when the email is opened on a different phone or browser from
// the one that asked for it. It refuses to run if landing/ does not handle
// token_hash, since that would send users links that cannot work.
//
// Requires SUPABASE_ACCESS_TOKEN in .env (SUPABASE_SETUP.md, Task A).
// Secrets (Google client secret, SMTP password) are never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadEnv, requireAccessToken, requirePublicKey,
  head, ok, info, warn, bad, fail, BOLD, RESET, DIM, RED,
} from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LANDING = path.resolve(__dirname, '../landing');

const USAGE = `
  node tools/configure_auth.mjs [--recovery-template] [--confirm-email on|off] [--dev]
  node tools/configure_auth.mjs --show`;

const args = process.argv.slice(2);
let confirmEmail = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--confirm-email' || a.startsWith('--confirm-email=')) {
    const v = (a.includes('=') ? a.split('=')[1] : args[++i] || '').toLowerCase();
    if (v !== 'on' && v !== 'off') fail(`--confirm-email takes "on" or "off".${USAGE}`);
    confirmEmail = v;
  } else if (a === '--help' || a === '-h') {
    console.log(USAGE);
    process.exit(0);
  } else if (!['--show', '--dev', '--recovery-template', '--skip-page-check'].includes(a)) {
    fail(`Unknown option "${a}".${USAGE}`);
  }
}
const SHOW_ONLY = args.includes('--show');
const DEV = args.includes('--dev');
const RECOVERY = args.includes('--recovery-template');
const SKIP_PAGE_CHECK = args.includes('--skip-page-check');

const env = loadEnv();
const token = requireAccessToken(env);

const API = `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/config/auth`;

// Where the Flutter app's OAuth / recovery redirects land
// (lib/src/services/supabase_config.dart, AndroidManifest.xml).
const DEEP_LINK = 'io.supabase.tenantvision://login-callback/**';

// 8085 is the port tools/serve_web.mjs listens on; 8080 is Flutter web's.
const DEV_URLS = [
  'http://localhost:8085/**',
  'http://127.0.0.1:8085/**',
  'http://localhost:8080/**',
  'http://127.0.0.1:8080/**',
];

/** A bare https origin from .env, or a reason it is not one. */
function origin(name, value, { allowHttp }) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return { error: `${name} is not a URL: "${value}"` };
  }
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) {
    return { error: `${name} must start with https:// (it is ${value}).` };
  }
  return { value: value.replace(/\/+$/, '') };
}

function siteSettings() {
  const raw = env.SITE_URL || (DEV ? 'http://localhost:8085' : '');
  if (!raw) {
    fail(
      'SITE_URL is not set in .env. Set it to the production address, e.g.\n' +
        '  SITE_URL=https://your-domain.co.tz\n' +
        'or run with --dev for local development.'
    );
  }
  const site = origin('SITE_URL', raw, { allowHttp: DEV });
  if (site.error) {
    fail(
      `${site.error}\n` +
        '  Auth emails and Google sign-in send people to SITE_URL, so production needs the real\n' +
        `  https address${env.PRODUCTION_SITE_URL ? ` (PRODUCTION_SITE_URL is ${env.PRODUCTION_SITE_URL})` : ''}.\n` +
        '  For local development only: node tools/configure_auth.mjs --dev'
    );
  }
  const urls = [`${site.value}/**`];
  if (env.PREVIEW_URL) {
    const preview = origin('PREVIEW_URL', env.PREVIEW_URL, { allowHttp: DEV });
    if (preview.error) fail(preview.error);
    urls.push(`${preview.value}/**`);
  }
  urls.push(DEEP_LINK);
  if (DEV) urls.push(...DEV_URLS.filter((u) => !urls.includes(u)));
  return { site: site.value, urls };
}

/* ---------------------------------------------------------------------------
   The reset-password email.

   {{ .SiteURL }} is site_url above and {{ .TokenHash }} the one-time token;
   reset-password.html calls verifyOtp({ token_hash, type: 'recovery' }).
   Inline styles and a table layout, because that is what mail clients render.
   --------------------------------------------------------------------------- */
const RECOVERY_LINK = '{{ .SiteURL }}/reset-password.html?token_hash={{ .TokenHash }}&type=recovery';
const RECOVERY_SUBJECT = 'Reset your Tenant Vision password';
const RECOVERY_HTML = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:#F6F8F7;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F8F7;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid #E3E9E6;border-radius:14px;">
        <tr><td style="padding:28px 32px 0;font-family:Arial,Helvetica,sans-serif;">
          <div style="font-size:18px;font-weight:bold;color:#0F766E;letter-spacing:-0.2px;">Tenant Vision</div>
        </td></tr>
        <tr><td style="padding:20px 32px 8px;font-family:Arial,Helvetica,sans-serif;color:#0E1F1D;">
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">Reset your password</h1>
          <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#47605C;">
            Someone, hopefully you, asked to reset the password for this Tenant Vision account.
            Choose a new one with the button below.
          </p>
          <p style="margin:0 0 24px;">
            <a href="${RECOVERY_LINK}" style="display:inline-block;background:#0F766E;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 22px;border-radius:8px;">Choose a new password</a>
          </p>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#5F7470;">
            The link works once and expires after an hour. If you did not ask for this,
            ignore this email &mdash; your password stays as it is.
          </p>
          <p style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#5F7470;">
            Kama hukuomba kubadilisha nenosiri, puuza barua pepe hii; nenosiri lako halitabadilika.
          </p>
        </td></tr>
        <tr><td style="padding:16px 32px 24px;border-top:1px solid #E3E9E6;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#5F7470;">
          Button not working? Paste this address into your browser:<br>
          <span style="word-break:break-all;color:#0F766E;">${RECOVERY_LINK}</span>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
`;

/** Does the web app redeem ?token_hash= links? (assets/vendor/ is the library.) */
function pageHandlesTokenHash() {
  const hits = { token_hash: false, verifyOtp: false };
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!['vendor', '_react-reference', 'components'].includes(ent.name)) walk(p);
      } else if (/\.(html|js)$/.test(ent.name)) {
        const text = fs.readFileSync(p, 'utf8');
        if (text.includes('token_hash')) hits.token_hash = true;
        if (text.includes('verifyOtp')) hits.verifyOtp = true;
      }
    }
  };
  if (fs.existsSync(LANDING)) walk(LANDING);
  return hits.token_hash && hits.verifyOtp;
}

// Once a request has been made, end with an exception and process.exitCode,
// never process.exit(): on Windows, exiting while fetch's sockets are still
// closing trips a libuv assertion and the exit code becomes 127.
class Stop extends Error {}
const stop = (msg) => {
  throw new Stop(msg);
};

async function getConfig() {
  const res = await fetch(API, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) stop(`Could not read auth config (HTTP ${res.status}): ${await res.text()}${hint(res.status)}`);
  return res.json();
}

async function patchConfig(patch) {
  const res = await fetch(API, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) stop(`Could not update auth config (HTTP ${res.status}): ${await res.text()}${hint(res.status)}`);
  return res.json();
}

function hint(status) {
  return status === 401 || status === 403
    ? '\n  SUPABASE_ACCESS_TOKEN is wrong, expired or revoked: generate a new one at\n' +
        '  https://supabase.com/dashboard/account/tokens and put it in .env.'
    : '';
}

const allowList = (cfg) => String(cfg.uri_allow_list || '').split(',').map((s) => s.trim()).filter(Boolean);

function show(cfg) {
  head('Current auth settings');
  info(`site_url                  ${cfg.site_url}`);
  info(`uri_allow_list            ${allowList(cfg).join('\n                            ') || '(empty)'}`);
  info(`mailer_autoconfirm        ${cfg.mailer_autoconfirm}   ${
    cfg.mailer_autoconfirm ? '(sign-up signs the user straight in)' : '(email confirmation required)'
  }`);
  info(`disable_signup            ${cfg.disable_signup}`);
  info(`password_min_length       ${cfg.password_min_length}`);
  info(`external_google_enabled   ${cfg.external_google_enabled}`);
  info(`jwt_exp                   ${cfg.jwt_exp}s`);
  info(`custom SMTP               ${cfg.smtp_host ? `${cfg.smtp_host}:${cfg.smtp_port} as ${cfg.smtp_admin_email || '?'}` : 'not set (built-in mailer: team addresses only)'}`);
  info(`emails per hour           ${cfg.rate_limit_email_sent ?? '?'}`);
  info(`recovery email subject    ${cfg.mailer_subjects_recovery || '(default)'}`);
  info(`recovery email link       ${
    String(cfg.mailer_templates_recovery_content || '').includes('token_hash') ? 'token_hash link (this script\'s template)'
      : cfg.mailer_templates_recovery_content ? 'custom template without token_hash' : '(default {{ .ConfirmationURL }})'
  }`);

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

  // Validate everything local before the first request.
  const settings = SHOW_ONLY ? null : siteSettings();
  if (RECOVERY && !SKIP_PAGE_CHECK && !pageHandlesTokenHash()) {
    fail(
      'landing/ does not handle ?token_hash= links yet (no token_hash + verifyOtp found).\n' +
        '  Installing the template now would email links that cannot work.\n' +
        '  Ship the reset-password page first, or override with --skip-page-check.'
    );
  }

  const before = await getConfig();
  show(before);

  if (SHOW_ONLY) return;

  const patch = {
    site_url: settings.site,
    uri_allow_list: settings.urls.join(','),
    disable_signup: false,
    password_min_length: 8,
  };
  if (confirmEmail) patch.mailer_autoconfirm = confirmEmail === 'off';
  if (RECOVERY) {
    patch.mailer_subjects_recovery = RECOVERY_SUBJECT;
    patch.mailer_templates_recovery_content = RECOVERY_HTML;
  }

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
  const was = allowList(before);
  const now = allowList(after);
  ok(`redirect allow-list -> ${now.length} entries`);
  now.filter((u) => !was.includes(u)).forEach((u) => info(`  + ${u}`));
  was.filter((u) => !now.includes(u)).forEach((u) => info(`  - ${u}  (removed${DEV ? '' : '; re-run with --dev to allow localhost again'})`));
  ok(`mailer_autoconfirm  -> ${after.mailer_autoconfirm}  ${
    after.mailer_autoconfirm ? '(no confirmation email)' : '(new accounts must confirm their email)'
  }${confirmEmail ? '' : `  ${DIM}unchanged; --confirm-email on|off to change${RESET}`}`);
  ok(`password_min_length -> ${after.password_min_length}`);
  if (RECOVERY) {
    const stuck = String(after.mailer_templates_recovery_content || '').includes('token_hash={{ .TokenHash }}');
    if (stuck) ok(`recovery email      -> "${after.mailer_subjects_recovery}", token_hash link to ${after.site_url}/reset-password.html`);
    else bad('recovery email      -> the template did not stick; check Authentication -> Emails in the dashboard');
  }
  if (confirmEmail && after.mailer_autoconfirm !== (confirmEmail === 'off')) {
    bad('mailer_autoconfirm did not take the requested value.');
    info('Set it manually: Authentication -> Sign In / Providers -> Email -> "Confirm email".');
  }
  if (confirmEmail === 'on' && !after.smtp_host) {
    warn('Email confirmation is on but no custom SMTP is set: the built-in mailer only reaches');
    warn('project team members and sends 2 emails an hour. Set up SMTP first (DEPLOY.md).');
  }

  if (patch.external_google_enabled) {
    ok(`google              -> enabled`);
    info(`redirect URI registered in Google Cloud must be:`);
    info(`  ${env.SUPABASE_URL}/auth/v1/callback`);
  } else {
    warn('google — left as-is (no GOOGLE_OAUTH_CLIENT_ID / _SECRET in .env)');
    info('The "Continue with Google" button stays wired but shows a clear');
    info('message until you finish Task C in SUPABASE_SETUP.md.');
  }

  console.log(`\n${DIM}Next: node tools/verify_supabase_link.mjs${RESET}\n`);
}

main().catch((e) => {
  console.error(`\n${RED}✗${RESET} ${e.message}\n`);
  process.exitCode = 1;
});
