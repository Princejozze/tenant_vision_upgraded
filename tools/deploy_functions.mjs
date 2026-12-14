// Deploys every folder in supabase/functions/ to the live project, and sets the
// secrets they need, through the Supabase Management API.
//
//   node tools/deploy_functions.mjs              deploy + sync secrets
//   node tools/deploy_functions.mjs --secrets    only set the secrets
//   node tools/deploy_functions.mjs --list       show what is deployed
//
// The Supabase CLI is not installed here and is not required: the Management
// API takes the source directly. Requires SUPABASE_ACCESS_TOKEN in .env, the
// same token tools/apply_migrations.mjs uses.
//
// BOTH FUNCTIONS ARE DEPLOYED WITH THE GATEWAY'S JWT CHECK OFF. That is not the
// same as unauthenticated, and the reason differs per function:
//
//   pesapal-checkout  A browser sends an OPTIONS preflight before any
//                     cross-origin POST, and a preflight carries no
//                     Authorization header. With the gateway check on, Supabase
//                     answers that preflight with a 401 that has no CORS
//                     headers on it, so the browser reports only "Failed to
//                     send a request to the Edge Function" and the real request
//                     is never made. The function therefore does the check
//                     itself, in code: no Bearer token, or a token that does
//                     not resolve to a user, is 401 before anything else
//                     happens. tools/verify_payments.mjs asserts exactly that.
//
//   pesapal-ipn       Pesapal's servers have no Supabase session at all. Safety
//                     there comes from re-asking Pesapal whether the order was
//                     really paid, never from trusting the notification.
//
//   sms-dispatch      Called by pg_cron (kick_sms_dispatch) and by sms-send with
//                     `Authorization: Bearer <service role key>` (or
//                     SMS_DISPATCH_SECRET). The function compares that itself,
//                     in constant time, and refuses everything when no key is
//                     configured.
//
//   sms-dlr           Mmoja posts delivery reports with no token of ours; a
//                     secret in the callback URL (MMOJA_DLR_SECRET) stands in,
//                     and without it every report is ignored.
//
// Secret VALUES are never printed: only their names and lengths. The gateway
// environments must say exactly "live" or "sandbox"; anything else stops the
// run before a single secret is written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadEnv, requireAccessToken, head, ok, bad, info, warn, fail, BOLD, RESET, DIM,
} from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FUNCTIONS_DIR = path.resolve(__dirname, '../supabase/functions');

const args = process.argv.slice(2);
const SECRETS_ONLY = args.includes('--secrets');
const LIST_ONLY = args.includes('--list');

const env = loadEnv();
const token = requireAccessToken(env);
const ref = env.SUPABASE_PROJECT_REF;
const API = `https://api.supabase.com/v1/projects/${ref}`;

/** See the header: the gateway check is off for both, and enforced in code. */
// Gateway functions verify the caller in code rather than at the edge.
//
// The IPN/callback ones have no choice: Pesapal's and AzamPay's servers cannot
// hold a Supabase user JWT, and with verify_jwt on, Supabase answers the
// preflight with a 401 that carries no CORS headers — which surfaces in the
// browser as "Failed to send a request to the Edge Function", a long way from
// the cause. The checkout ones are off for that CORS reason alone; they still
// require a bearer token, checked in their own code.
const GATEWAY_JWT_OFF = new Set([
  'pesapal-ipn', 'pesapal-checkout',
  'azampay-callback', 'azampay-checkout',
  // The carrier posts delivery reports here with no token of ours, so the
  // JWT gate would reject every one. A shared secret in the query string
  // stands in for it — see sms-dlr.
  'sms-dlr',
  // The JWT gate would let ANY valid JWT through — a signed-in landlord's, or
  // the public anon key — so it is no lock here. sms-dispatch checks the
  // bearer against the service role key / SMS_DISPATCH_SECRET in code.
  'sms-dispatch',
  // Called from the browser like the checkout functions, so its CORS preflight
  // must not meet the gateway's JWT gate. It verifies the caller itself
  // (auth.getUser on the forwarded token, sms-send/index.ts) and refuses 401.
  'sms-send',
]);

async function call(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const msg = typeof body === 'string' ? body : JSON.stringify(body);
    throw new Error(`${res.status} ${msg}`);
  }
  return body;
}

async function listDeployed() {
  return await call(`${API}/functions`);
}

async function deploy(slug) {
  const dir = path.join(FUNCTIONS_DIR, slug);
  const entry = path.join(dir, 'index.ts');
  if (!fs.existsSync(entry)) throw new Error(`${slug} has no index.ts`);

  const verifyJwt = !GATEWAY_JWT_OFF.has(slug);
  const source = fs.readFileSync(entry, 'utf8');

  const form = new FormData();
  form.append('metadata', JSON.stringify({
    name: slug,
    entrypoint_path: 'index.ts',
    verify_jwt: verifyJwt,
  }));
  form.append('file', new Blob([source], { type: 'text/typescript' }), 'index.ts');

  await call(`${API}/functions/deploy?slug=${encodeURIComponent(slug)}`, {
    method: 'POST',
    body: form,
  });
  return verifyJwt;
}

/** Loud, for the settings that leave something switched off in production. */
const loud = (m) => console.log(`  ${BOLD}\x1b[31m!! ${m}${RESET}`);

/**
 * "live" or "sandbox", nothing else. Mapping anything unrecognised to sandbox
 * meant PESAPAL_ENV=production deployed sandbox credentials to a live site
 * without a word; it now stops the run instead.
 */
function gatewayEnv(name) {
  const raw = env[name];
  if (raw == null || String(raw).trim() === '') return 'sandbox';
  const value = String(raw).trim().toLowerCase();
  if (value !== 'live' && value !== 'sandbox') {
    fail(`${name} must be "live" or "sandbox" — it is "${raw}". Nothing was deployed.`);
  }
  return value;
}

/**
 * The public site, from SITE_URL. `production` only for a real https address:
 * a localhost or plain-http SITE_URL is fine for a local run and wrong for
 * anything a gateway or a phone will be sent back to.
 */
function siteUrl() {
  const raw = String(env.SITE_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw) return { url: '', production: false };
  let host = '';
  let https = false;
  try {
    const u = new URL(raw);
    host = u.hostname;
    https = u.protocol === 'https:';
  } catch {
    warn(`SITE_URL "${raw}" is not a URL.`);
    return { url: '', production: false };
  }
  const local = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|\[?::1\]?$)/.test(host);
  return { url: raw, production: https && !local };
}

/**
 * The secrets the functions read at runtime.
 *
 * SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected by
 * the platform and cannot be set here — only the gateway settings are ours.
 */
function gatewaySecrets() {
  const pesapalEnv = gatewayEnv('PESAPAL_ENV');
  const sandbox = pesapalEnv !== 'live';

  // Pesapal publishes these for cybqa; they move no real money.
  const DEMO_KEY = 'qkio1BGGYAXTu2JOfm7XSXNruoZsrqEW';
  const DEMO_SECRET = 'osGQ364R49cXKeOYSpaOnT++rHs=';

  const key = env.PESAPAL_CONSUMER_KEY || env.PAYMENT_CONSUMER_KEY ||
    (sandbox ? DEMO_KEY : '');
  const secret = env.PESAPAL_CONSUMER_SECRET || env.PAYMENT_CONSUMER_SECRET ||
    (sandbox ? DEMO_SECRET : '');

  if (!key || !secret) {
    fail('No Pesapal credentials. Set PESAPAL_CONSUMER_KEY and PESAPAL_CONSUMER_SECRET in .env.');
  }

  const site = siteUrl();
  const out = [
    { name: 'PESAPAL_ENV', value: pesapalEnv },
    { name: 'PESAPAL_CONSUMER_KEY', value: key },
    { name: 'PESAPAL_CONSUMER_SECRET', value: secret },
  ];

  // The functions build links back to the site from this.
  if (site.url) {
    out.push({ name: 'SITE_URL', value: site.url });
    if (!site.production) {
      warn(`SITE_URL is ${site.url} — not a public https address. Fine for a local run, ` +
        'wrong for production.');
    }
  } else {
    warn('SITE_URL is not set in .env. Set it to the https address of the live site.');
  }

  // Where Pesapal sends the payer back. Never localhost by default: an
  // explicit PESAPAL_RETURN_URL wins, else it follows an https SITE_URL, else
  // it is left alone and the checkout uses the return_url the browser sends.
  if (env.PESAPAL_RETURN_URL) {
    out.push({ name: 'PESAPAL_RETURN_URL', value: String(env.PESAPAL_RETURN_URL).trim() });
    if (!/^https:\/\//i.test(String(env.PESAPAL_RETURN_URL).trim())) {
      warn('PESAPAL_RETURN_URL is not an https address.');
    }
  } else if (site.production) {
    out.push({ name: 'PESAPAL_RETURN_URL', value: `${site.url}/payment-return.html` });
  } else {
    warn('PESAPAL_RETURN_URL not set (needs an https SITE_URL). Any value pushed by an ' +
      'earlier run stays as it was; remove it in the dashboard if it points at localhost.');
  }

  // Off unless .env says exactly "true" — and only pushed when .env says
  // anything at all, so the function's own default (off) is what applies.
  if (env.ALLOW_SANDBOX_GRANTS != null && String(env.ALLOW_SANDBOX_GRANTS).trim() !== '') {
    out.push({ name: 'ALLOW_SANDBOX_GRANTS', value: String(env.ALLOW_SANDBOX_GRANTS).trim() });
    if (String(env.ALLOW_SANDBOX_GRANTS).trim() === 'true') {
      loud('ALLOW_SANDBOX_GRANTS=true — sandbox payments will grant real plans.');
    }
  }

  return [...out, ...azampaySecrets(), ...smsSecrets()];
}

/**
 * AzamPay settings.
 *
 * AZAMPAY_APP_NAME must match the App Name registered in the AzamPay portal
 * exactly — the token endpoint checks it alongside the client id and secret,
 * and a mismatch fails as an authentication error rather than saying which of
 * the three was wrong.
 *
 * AZAMPAY_CALLBACK_SECRET is REQUIRED: azampay-callback refuses every call
 * (503) without it. The callback URL is public and appears in a third-party
 * portal, so set the secret here and register the callback URL in the portal
 * with `?k=<the same value>` on the end.
 */
function azampaySecrets() {
  const azEnv = gatewayEnv('AZAMPAY_ENV');

  const appName = env.AZAMPAY_APP_NAME;
  const clientId = env.AZAMPAY_CLIENT_ID;
  const clientSecret = env.AZAMPAY_CLIENT_SECRET;

  if (!env.AZAMPAY_CALLBACK_SECRET) {
    loud('AZAMPAY_CALLBACK_SECRET is not set — azampay-callback answers every ' +
      'callback with 503, so no AzamPay payment can complete until it is.');
  }

  // Not fatal: online payments are off at launch. Deploying the functions
  // without these leaves AzamPay unable to authenticate, which its own error
  // message says clearly.
  if (!appName || !clientId || !clientSecret) {
    warn('AzamPay credentials incomplete — set AZAMPAY_APP_NAME, ' +
      'AZAMPAY_CLIENT_ID and AZAMPAY_CLIENT_SECRET in .env.');
    return [];
  }

  const out = [
    { name: 'AZAMPAY_ENV', value: azEnv },
    { name: 'AZAMPAY_APP_NAME', value: appName },
    { name: 'AZAMPAY_CLIENT_ID', value: clientId },
    { name: 'AZAMPAY_CLIENT_SECRET', value: clientSecret },
    { name: 'AZAMPAY_API_KEY', value: env.AZAMPAY_API_KEY || '' },
  ];
  if (env.AZAMPAY_CALLBACK_SECRET) {
    out.push({ name: 'AZAMPAY_CALLBACK_SECRET', value: env.AZAMPAY_CALLBACK_SECRET });
  }
  return out;
}

/**
 * Mmoja Africa SMS gateway.
 *
 * MMOJA_API_URL is the host from your account — the documentation writes it as
 * http://YOUR_API_URL/api/SendSMS, so set the part before /api. MMOJA_API_ID
 * and MMOJA_API_PASSWORD arrive by email when the account is created;
 * MMOJA_SENDER_ID is the registered sender ID (TENANCY), which must already be
 * approved or every message is rejected.
 *
 * MMOJA_DLR_SECRET (16+ characters) goes into the delivery-report URL that
 * sms-dispatch hands Mmoja with each message. sms-dlr ignores every report
 * without it, so messages stay "Sent" and never show "Delivered".
 *
 * SMS_DISPATCH_SECRET (20+ characters) is optional. sms-dispatch accepts the
 * service role key — what tools/_sms_vault.mjs stores in the vault for the
 * cron job — and this as well. Use it if you would rather the vault held a
 * key that opens nothing else: put the same value in the vault as
 * sms_dispatch_key.
 */
function smsSecrets() {
  const url = String(env.MMOJA_API_URL ?? '').trim().replace(/\/+$/, '');
  const apiId = String(env.MMOJA_API_ID ?? '').trim();
  const apiPassword = String(env.MMOJA_API_PASSWORD ?? '').trim();

  // Push whatever IS set, and nothing that is not: a blank pushed as the
  // string "undefined" looked configured and failed on every send.
  const missing = [];
  if (!url) missing.push('MMOJA_API_URL');
  if (!apiId) missing.push('MMOJA_API_ID');
  if (!apiPassword) missing.push('MMOJA_API_PASSWORD');
  if (missing.length) {
    loud(`Mmoja SMS not ready — ${missing.join(', ')} ` +
      `${missing.length === 1 ? 'is' : 'are'} blank in .env. Messages queue, ` +
      'and are dropped after 24 hours if it is still not set.');
  }
  if (/^http:\/\//i.test(url)) {
    warn('MMOJA_API_URL is plain http: the gateway password crosses the internet ' +
      'unencrypted with every message. Use the https address if Mmoja has one.');
  }

  const out = [];
  if (url) out.push({ name: 'MMOJA_API_URL', value: url });
  if (apiId) out.push({ name: 'MMOJA_API_ID', value: apiId });
  if (apiPassword) out.push({ name: 'MMOJA_API_PASSWORD', value: apiPassword });
  out.push({ name: 'MMOJA_SENDER_ID', value: String(env.MMOJA_SENDER_ID || 'TENANCY').trim() });

  const dlr = String(env.MMOJA_DLR_SECRET ?? '').trim();
  if (!dlr) {
    warn('MMOJA_DLR_SECRET not set — delivery reports are ignored, so messages ' +
      'show "Sent" but never "Delivered".');
  } else if (dlr.length < 16) {
    warn('MMOJA_DLR_SECRET is shorter than 16 characters; sms-dlr refuses it. Not pushed.');
  } else {
    out.push({ name: 'MMOJA_DLR_SECRET', value: dlr });
  }

  const dispatchSecret = String(env.SMS_DISPATCH_SECRET ?? '').trim();
  if (dispatchSecret) {
    if (dispatchSecret.length < 20) {
      warn('SMS_DISPATCH_SECRET is shorter than 20 characters; sms-dispatch refuses it. Not pushed.');
    } else {
      out.push({ name: 'SMS_DISPATCH_SECRET', value: dispatchSecret });
    }
  }
  return out;
}

/** Names whose values are not secret and may be shown in full. */
const SHOWN = new Set([
  'PESAPAL_ENV', 'AZAMPAY_ENV', 'SITE_URL', 'PESAPAL_RETURN_URL', 'ALLOW_SANDBOX_GRANTS',
  'AZAMPAY_APP_NAME', 'MMOJA_API_URL', 'MMOJA_SENDER_ID',
]);

async function syncSecrets() {
  // The Management API refuses an empty value; an unset optional is simply
  // not sent.
  const secrets = gatewaySecrets().filter((s) => s.value != null && String(s.value) !== '');
  await call(`${API}/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(secrets),
  });
  secrets.forEach((s) => {
    const shown = SHOWN.has(s.name) ? s.value : `set (${String(s.value).length} characters)`;
    ok(`${s.name} = ${shown}`);
  });
  return secrets;
}

async function main() {
  console.log(`${BOLD}Tenant Vision — deploy edge functions${RESET}`);
  info(`project ${ref}`);

  if (LIST_ONLY) {
    head('Deployed');
    const list = await listDeployed();
    if (!list.length) info('(none)');
    list.forEach((f) => info(`${f.slug}  v${f.version}  verify_jwt=${f.verify_jwt}  ${f.status}`));
    return;
  }

  head('Secrets');
  const secrets = await syncSecrets();

  if (!SECRETS_ONLY) {
    if (!fs.existsSync(FUNCTIONS_DIR)) fail(`No functions directory at ${FUNCTIONS_DIR}`);
    const slugs = fs.readdirSync(FUNCTIONS_DIR)
      .filter((d) => fs.statSync(path.join(FUNCTIONS_DIR, d)).isDirectory())
      .sort();
    if (!slugs.length) fail('No functions to deploy.');

    head('Deploying');
    for (const slug of slugs) {
      try {
        const verify = await deploy(slug);
        ok(`${slug}${verify ? '' : `  ${DIM}(JWT checked in code)${RESET}`}`);
      } catch (err) {
        bad(slug);
        console.error(`\n${DIM}${err.message}${RESET}\n`);
        fail(`Stopped at ${slug}.`);
      }
    }
  }

  head('Endpoints');
  const base = `${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1`;
  info(`checkout : ${base}/pesapal-checkout`);
  info(`IPN      : ${base}/pesapal-ipn`);
  const ret = secrets.find((s) => s.name === 'PESAPAL_RETURN_URL');
  info(`return   : ${ret ? ret.value : '(unset)'}`);
  const envName = secrets.find((s) => s.name === 'PESAPAL_ENV');
  if (envName?.value === 'live') {
    warn('PESAPAL_ENV is LIVE — payments will move real money.');
  } else {
    info('sandbox — no real money moves');
  }
  info(`sms send : ${base}/sms-send`);
  info(`dispatch : ${base}/sms-dispatch  (cron: node tools/_sms_vault.mjs registers its key and URL)`);
  info(`DLR      : ${base}/sms-dlr?k=…  (sent to Mmoja with each message; nothing to register)`);
  console.log();
}

main().catch((e) => fail(e.message));
