// Shared .env loader + Supabase helpers for the scripts in tools/.
// Zero dependencies on purpose — these run with plain `node`, no npm install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ENV_PATH = path.resolve(__dirname, '../.env');

export function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    fail(`.env not found at ${ENV_PATH}\nCopy .env.example to .env and fill it in.`);
  }
  const env = {};
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const i = trimmed.indexOf('=');
    if (i === -1) continue;
    env[trimmed.slice(0, i).trim()] = trimmed.slice(i + 1).trim();
  }

  if (!env.SUPABASE_URL) fail('SUPABASE_URL missing from .env');
  env.SUPABASE_PROJECT_REF ||= new URL(env.SUPABASE_URL).hostname.split('.')[0];
  env.PUBLIC_KEY = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;

  return env;
}

/** The public key that ships to clients. Safe to print a prefix of. */
export function requirePublicKey(env) {
  if (!env.PUBLIC_KEY) {
    fail('Neither SUPABASE_PUBLISHABLE_KEY nor SUPABASE_ANON_KEY is set in .env');
  }
  return env.PUBLIC_KEY;
}

/** Personal Access Token — see SUPABASE_SETUP.md, Task A. */
export function requireAccessToken(env) {
  if (!env.SUPABASE_ACCESS_TOKEN) {
    fail(
      'SUPABASE_ACCESS_TOKEN missing from .env.\n\n' +
        '  1. Open https://supabase.com/dashboard/account/tokens\n' +
        '  2. Generate new token, name it "claude-code-tenant-vision"\n' +
        '  3. Put it in .env as SUPABASE_ACCESS_TOKEN=sbp_...\n\n' +
        'Full walkthrough: SUPABASE_SETUP.md'
    );
  }
  return env.SUPABASE_ACCESS_TOKEN;
}

/** service_role / sb_secret_ key. Bypasses RLS — never ship to a client. */
export function requireSecretKey(env) {
  if (!env.SUPABASE_SECRET_KEY) {
    fail(
      'SUPABASE_SECRET_KEY missing from .env.\n' +
        'Dashboard -> Project Settings -> API Keys -> service_role (or create a secret key).\n' +
        'Full walkthrough: SUPABASE_SETUP.md'
    );
  }
  return env.SUPABASE_SECRET_KEY;
}

/**
 * Run SQL against the project through the Supabase Management API.
 * This is what lets these scripts apply DDL without a Postgres client.
 */
export async function runSql(env, sql) {
  const token = requireAccessToken(env);
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/database/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: sql }),
    }
  );

  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`SQL failed (HTTP ${res.status}): ${text}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** A PostgREST request using whichever key you pass. */
export async function rest(env, key, pathAndQuery, init = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1${pathAndQuery}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.text();
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    json = body;
  }
  return { status: res.status, ok: res.ok, body: json, headers: res.headers };
}

export function fail(msg) {
  console.error(`\n${RED}✗${RESET} ${msg}\n`);
  process.exit(1);
}

export const GREEN = '\x1b[32m';
export const RED = '\x1b[31m';
export const YELLOW = '\x1b[33m';
export const DIM = '\x1b[2m';
export const BOLD = '\x1b[1m';
export const RESET = '\x1b[0m';

export const ok = (m) => console.log(`  ${GREEN}✓${RESET} ${m}`);
export const bad = (m) => console.log(`  ${RED}✗${RESET} ${m}`);
export const warn = (m) => console.log(`  ${YELLOW}!${RESET} ${m}`);
export const info = (m) => console.log(`  ${DIM}${m}${RESET}`);
export const head = (m) => console.log(`\n${BOLD}${m}${RESET}`);
