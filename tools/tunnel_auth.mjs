// Lets Supabase Auth send people back to this run's tunnel link -- and only that link.
// run-online.bat calls it; you normally never run it by hand.
//
//   node tools/tunnel_auth.mjs --watch tools/tunnel.log    wait for cloudflared's link, then allow it
//   node tools/tunnel_auth.mjs --add https://name.trycloudflare.com
//   node tools/tunnel_auth.mjs --remove                    take every trycloudflare link off the list
//
// Why it matters: Google sign-in and the emailed links come back to the
// redirect address the page asks for ONLY if that address is on the project's
// redirect allow-list. Otherwise Supabase falls back to site_url, which is
// http://localhost:8085 -- and a visitor on another computer lands on
// "localhost refused to connect".
//
// Why exactly one link, never https://*.trycloudflare.com/**: anyone can open a
// trycloudflare tunnel. With the wildcard listed, a stranger could start Google
// sign-in against this project with redirect_to set to THEIR tunnel, send that
// link to a landlord, and receive the landlord's one-time code -- and since the
// stranger's browser started the flow, it holds the PKCE verifier that turns
// the code into a session. An exact host belongs to this laptop while the
// tunnel runs, and quick-tunnel names are random, so nobody can ask for it.
//
// --add first drops any trycloudflare entry an earlier run left behind (its
// window was closed before --remove could run), so at most one is ever listed.
// Only uri_allow_list is changed; site_url and everything else stay as they are.
//
// Requires SUPABASE_ACCESS_TOKEN in .env (SUPABASE_SETUP.md, Task A).
import fs from 'node:fs';
import { loadEnv, ok, warn, info } from './_env.mjs';

const args = process.argv.slice(2);
const mode = args[0];
const USAGE =
  '  node tools/tunnel_auth.mjs --watch <cloudflared log>\n' +
  '  node tools/tunnel_auth.mjs --add https://name.trycloudflare.com\n' +
  '  node tools/tunnel_auth.mjs --remove';

/** A quick-tunnel origin: one random label under trycloudflare.com, nothing else. */
const TUNNEL = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/;
const isTunnelEntry = (entry) => {
  const m = /^(https:\/\/[^/]+)(?:\/.*)?$/.exec(entry);
  return !!m && /\.trycloudflare\.com$/i.test(m[1]);
};

const WATCH_SECONDS = 90;

// After the first request, end with an exception and process.exitCode, never
// process.exit(): on Windows, exiting while fetch's sockets are still closing
// trips a libuv assertion (same rule as configure_auth.mjs).
class Stop extends Error {}
class TokenProblem extends Stop {}

const NO_TOKEN =
  'Google sign-in and emailed links through the link will land on localhost:\n' +
  '    SUPABASE_ACCESS_TOKEN in .env is %WHY%.\n' +
  '    Make a new one at https://supabase.com/dashboard/account/tokens, put it in .env\n' +
  '    as SUPABASE_ACCESS_TOKEN=sbp_..., then start run-online.bat again.\n' +
  '    Email + password sign-in works through the link meanwhile.';

function context() {
  const env = loadEnv();
  if (!env.SUPABASE_ACCESS_TOKEN) throw new TokenProblem(NO_TOKEN.replace('%WHY%', 'empty'));
  return {
    api: `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/config/auth`,
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` },
  };
}

async function readAllowList(ctx) {
  const res = await fetch(ctx.api, { headers: ctx.headers });
  if (res.status === 401 || res.status === 403) {
    throw new TokenProblem(NO_TOKEN.replace('%WHY%', `refused by Supabase (HTTP ${res.status}: expired or revoked)`));
  }
  if (!res.ok) throw new Stop(`Could not read the Supabase auth settings (HTTP ${res.status}).`);
  const cfg = await res.json();
  return String(cfg.uri_allow_list || '').split(',').map((s) => s.trim()).filter(Boolean);
}

async function writeAllowList(ctx, list) {
  const res = await fetch(ctx.api, {
    method: 'PATCH',
    headers: { ...ctx.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ uri_allow_list: list.join(',') }),
  });
  if (!res.ok) throw new Stop(`Could not update the Supabase redirect allow-list (HTTP ${res.status}).`);
}

async function add(origin) {
  if (!TUNNEL.test(origin)) throw new Stop(`Not a quick-tunnel address: "${origin}"`);
  const ctx = context();
  const entry = `${origin}/**`;
  const before = await readAllowList(ctx);
  const after = [...before.filter((e) => !isTunnelEntry(e)), entry];
  if (after.join(',') !== before.join(',')) await writeAllowList(ctx, after);
  ok(`Google sign-in and emailed links will come back to ${origin}`);
}

async function remove() {
  let ctx, before;
  try {
    ctx = context();
    before = await readAllowList(ctx);
  } catch (e) {
    // Already explained when the link opened: with no working token nothing was added.
    if (e instanceof TokenProblem) return;
    throw e;
  }
  const after = before.filter((e) => !isTunnelEntry(e));
  if (after.length === before.length) return;
  await writeAllowList(ctx, after);
  ok('Took the tunnel link off the Supabase redirect allow-list.');
}

/** Wait for the link cloudflared prints, reading only what is written after we start. */
async function watch(logFile) {
  let offset = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
  let carry = '';
  const deadline = Date.now() + WATCH_SECONDS * 1000;
  while (Date.now() < deadline) {
    if (fs.existsSync(logFile)) {
      const size = fs.statSync(logFile).size;
      if (size < offset) offset = 0; // replaced by a new file
      if (size > offset) {
        const fd = fs.openSync(logFile, 'r');
        const buf = Buffer.alloc(size - offset);
        fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        offset = size;
        carry += buf.toString('utf8');
        for (const m of carry.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g)) {
          if (TUNNEL.test(m[0]) && !m[0].startsWith('https://api.')) return add(m[0]);
        }
        carry = carry.slice(-200);
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Stop(`No tunnel link appeared in ${logFile} within ${WATCH_SECONDS}s; Supabase was not updated.`);
}

async function main() {
  if (mode === '--watch' && args[1]) return watch(args[1]);
  if (mode === '--add' && args[1]) return add(args[1].replace(/\/+$/, ''));
  if (mode === '--remove') return remove();
  throw new Stop(`Usage:\n${USAGE}`);
}

main().catch((e) => {
  if (e instanceof Stop) {
    console.log('');
    warn(e.message);
    console.log('');
  } else {
    warn(`tunnel_auth: ${e.message}`);
    info('The link still works; only Google sign-in and emailed links are affected.');
  }
  process.exitCode = 1;
});
