// Applies supabase/migrations/*.sql to the live project, in filename order,
// through the Supabase Management API, and records each one in a ledger table
// (supabase_migrations.applied: name, checksum, applied_at).
//
//   node tools/apply_migrations.mjs --check          READ-ONLY: every file as applied / changed / missing
//   node tools/apply_migrations.mjs --dry-run        READ-ONLY: what the command would do (combine with
//                                                    --reapply / --force to preview those)
//   node tools/apply_migrations.mjs                  apply MISSING files only; changed ones are skipped
//   node tools/apply_migrations.mjs --reapply=0023   also re-run one already-applied file (full name or
//                                                    unique prefix; repeat or comma-separate for more)
//   node tools/apply_migrations.mjs --force          re-run EVERY file -- read DANGER below first
//   ... --yes                                        skip the 10-second countdown before a dangerous run
//
// Requires SUPABASE_ACCESS_TOKEN in .env (SUPABASE_SETUP.md, Task A).
//
// "Changed" is decided by checksum. A file counts as unchanged when its raw
// bytes, its LF-normalised text or its CRLF form matches the ledger, so a
// checkout that only flips line endings (core.autocrlf, .gitattributes) no
// longer looks like two dozen edited migrations. New entries are recorded
// with the LF form's checksum. The ledger format is unchanged.
//
// DANGER -- not every migration is safe to run twice. Re-running
//   0001  re-adds the 1-28 rent_due_day check, which FAILS once any tenancy is
//         due on the 29th-31st (0023 widened it to 1-31)
//   0014  switches online purchasing back ON for every paid plan
//   0015  puts every paid plan without a completed order back on Free
//   0023  switches online purchasing OFF again
// which is why a changed file is never re-applied unless you name it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  loadEnv, runSql, head, ok, bad, info, warn, fail,
  BOLD, RESET, DIM, RED, YELLOW, GREEN,
} from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../supabase/migrations');

const USAGE = `
  node tools/apply_migrations.mjs --check            read-only status of every file
  node tools/apply_migrations.mjs --dry-run          read-only preview of a run
  node tools/apply_migrations.mjs                    apply missing files only
  node tools/apply_migrations.mjs --reapply=<file>   also re-run <file> (name or prefix)
  node tools/apply_migrations.mjs --force            re-run every file (dangerous)
  add --yes to skip the countdown before a dangerous run`;

const args = process.argv.slice(2);
const reapplyArgs = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('--reapply=')) reapplyArgs.push(...a.slice('--reapply='.length).split(','));
  else if (a === '--reapply' && args[i + 1] && !args[i + 1].startsWith('--')) reapplyArgs.push(...args[++i].split(','));
  else if (a === '--help' || a === '-h') {
    console.log(USAGE);
    process.exit(0);
  } else if (!['--check', '--dry-run', '--force', '--yes'].includes(a)) {
    // A typo such as --chek must not quietly become a real run.
    fail(`Unknown option "${a}".${USAGE}`);
  }
}
const CHECK = args.includes('--check');
const DRY_RUN = args.includes('--dry-run');
const FORCE = args.includes('--force');
const YES = args.includes('--yes');
const READ_ONLY = CHECK || DRY_RUN;

const DANGEROUS = new Map([
  ['0001', 're-adds the 1-28 rent_due_day check, which FAILS once any tenancy is due on the 29th-31st (0023 widened it to 1-31)'],
  ['0014', 'switches online purchasing back ON for every paid plan'],
  ['0015', 'puts every paid plan without a completed order back on Free'],
  ['0023', 'switches online purchasing OFF again (is_purchasable = false on every paid plan)'],
]);
const dangerOf = (file) => DANGEROUS.get(file.slice(0, 4));

const env = loadEnv();

// A ledger so re-runs are cheap and drift is visible. Created with plain SQL
// because it has to exist before any migration does. Never run by --check.
const LEDGER = `
  create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.applied (
    name       text primary key,
    checksum   text not null,
    applied_at timestamptz not null default now()
  );
`;

// Once a request has been made, end with an exception and process.exitCode,
// never process.exit(): on Windows, exiting while fetch's sockets are still
// closing trips a libuv assertion and the exit code becomes 127.
class Stop extends Error {}
const stop = (msg) => {
  throw new Stop(msg);
};

const short = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Checksums of the forms the same migration can take on disk. */
function fingerprint(raw) {
  const lf = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  return {
    raw: short(raw),
    lf: short(lf),
    crlf: short(lf.replace(/\n/g, '\r\n')),
    // Sent without a byte-order mark: Postgres reads one as a syntax error.
    sql: lf,
  };
}

function resolveReapply(files) {
  const picked = new Set();
  for (const want of reapplyArgs.map((s) => s.trim()).filter(Boolean)) {
    const exact = files.find((f) => f === want || f === `${want}.sql`);
    const matches = exact ? [exact] : files.filter((f) => f.startsWith(want));
    if (matches.length === 0) fail(`--reapply=${want}: no migration file matches.`);
    if (matches.length > 1) fail(`--reapply=${want} is ambiguous: ${matches.join(', ')}`);
    picked.add(matches[0]);
  }
  return picked;
}

/** Read-only. null when the ledger table does not exist yet. */
async function readLedger() {
  const probe = await runSql(env, `select to_regclass('supabase_migrations.applied') is not null as present;`);
  if (!Array.isArray(probe) || !probe[0] || probe[0].present !== true) return null;
  const rows = await runSql(env, 'select name, checksum, applied_at from supabase_migrations.applied order by name;');
  return new Map((Array.isArray(rows) ? rows : []).map((r) => [r.name, r]));
}

function planFor(files, ledger, reapply) {
  return files.map((file) => {
    const fp = fingerprint(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
    const row = ledger?.get(file);
    let status = 'missing';
    if (row) status = [fp.raw, fp.lf, fp.crlf].includes(row.checksum) ? 'applied' : 'changed';
    let action;
    if (status === 'missing') action = 'apply';
    else if (FORCE || reapply.has(file)) action = 'reapply';
    else action = status === 'applied' ? 'skip' : 'skip-changed';
    return { file, fp, row, status, action, eolOnly: status === 'applied' && row.checksum !== fp.raw };
  });
}

function printPlan(plan, ledger) {
  head(READ_ONLY ? 'Status' : 'Plan');
  for (const p of plan) {
    const when = p.row ? String(p.row.applied_at).slice(0, 10) : '';
    if (p.action === 'apply') {
      console.log(`  ${YELLOW}•${RESET} ${p.file}  ${BOLD}missing${RESET}${READ_ONLY && CHECK ? '' : ' -- will be applied'}`);
    } else if (p.action === 'reapply') {
      console.log(`  ${RED}↻${RESET} ${p.file}  ${p.status}${when ? ` ${when}` : ''} -- ${BOLD}will be RE-APPLIED${RESET} (${FORCE ? '--force' : '--reapply'})`);
    } else if (p.action === 'skip-changed') {
      console.log(
        `  ${YELLOW}!${RESET} ${p.file}  ${BOLD}CHANGED${RESET} since it was applied ${when} ` +
          `(ledger ${p.row.checksum}, file ${p.fp.lf}) -- ${READ_ONLY ? 'a plain run skips it' : 'skipped'}`
      );
    } else {
      console.log(`  ${GREEN}✓${RESET} ${p.file}  applied ${when}${p.eolOnly ? `  ${DIM}(line endings differ, same content)${RESET}` : ''}`);
    }
  }
  if (ledger) {
    const names = new Set(plan.map((p) => p.file));
    for (const name of ledger.keys()) {
      if (!names.has(name)) console.log(`  ${DIM}? ${name}  in the ledger, but there is no such file${RESET}`);
    }
  } else {
    info('(no ledger table yet -- this project has never been migrated by this script)');
  }
}

function summarise(plan) {
  const count = (a) => plan.filter((p) => p.action === a).length;
  const missing = plan.filter((p) => p.status === 'missing').map((p) => p.file);
  const allChanged = plan.filter((p) => p.status === 'changed');
  const changed = allChanged.filter((p) => p.action !== 'reapply').map((p) => p.file);
  head('Summary');
  info(
    `${READ_ONLY ? '' : 'before this run: '}${plan.filter((p) => p.status === 'applied').length} applied, ` +
      `${allChanged.length} changed, ${missing.length} missing`
  );
  if (READ_ONLY) {
    const runs = plan.filter((p) => p.action === 'apply' || p.action === 'reapply').map((p) => p.file);
    info(runs.length ? `this command without --check/--dry-run would run: ${runs.join(', ')}` : 'nothing would run');
  } else {
    info(`${count('apply')} applied now, ${count('reapply')} re-applied, ${count('skip')} unchanged`);
  }
  if (changed.length) {
    warn(`Changed files are NOT re-applied. Read the diff first, then if you are sure:`);
    changed.forEach((f) => info(`  node tools/apply_migrations.mjs --reapply=${f}${dangerOf(f) ? `   ${RED}<- ${dangerOf(f)}${RESET}` : ''}`));
  }
}

async function confirmDanger(plan) {
  const risky = plan.filter((p) => p.action === 'reapply' && dangerOf(p.file));
  if (!FORCE && risky.length === 0) return;
  console.log(`\n${RED}${BOLD}  ┌─ DANGER ────────────────────────────────────────────────────────────┐${RESET}`);
  if (FORCE) console.log(`${RED}${BOLD}  │${RESET} --force re-runs EVERY migration against the live database.`);
  for (const p of risky) console.log(`${RED}${BOLD}  │${RESET} ${p.file}: ${dangerOf(p.file)}`);
  if (FORCE) console.log(`${RED}${BOLD}  │${RESET} Grants made with admin_grant_plan() since then may need repeating.`);
  console.log(`${RED}${BOLD}  └─────────────────────────────────────────────────────────────────────┘${RESET}`);
  if (YES) return;
  if (!process.stdin.isTTY) stop('Not an interactive terminal: add --yes to confirm a dangerous run.');
  for (let s = 10; s > 0; s--) {
    process.stdout.write(`\r  Starting in ${s}s -- press Ctrl+C to abort `);
    await sleep(1000);
  }
  process.stdout.write('\n');
}

async function main() {
  console.log(`${BOLD}Tenant Vision — apply migrations${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}`);
  info(`source  ${MIGRATIONS_DIR}`);
  info(`mode    ${CHECK ? 'check (read-only)' : DRY_RUN ? 'dry run (read-only)' : FORCE ? 'FORCE -- re-apply everything' : 'apply missing'}`);

  if (!fs.existsSync(MIGRATIONS_DIR)) fail(`No migrations directory at ${MIGRATIONS_DIR}`);
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  if (files.length === 0) fail('No .sql files found.');
  const reapply = resolveReapply(files);

  const ledger = await readLedger();
  const plan = planFor(files, ledger, reapply);
  printPlan(plan, ledger);

  if (READ_ONLY) {
    summarise(plan);
    console.log();
    return;
  }

  const todo = plan.filter((p) => p.action === 'apply' || p.action === 'reapply');
  if (todo.length === 0) {
    summarise(plan);
    console.log(`\n${DIM}Nothing to apply.${RESET}\n`);
    return;
  }
  await confirmDanger(plan);

  await runSql(env, LEDGER);
  head('Applying');
  for (const p of todo) {
    try {
      await runSql(env, p.fp.sql);
      await runSql(
        env,
        `insert into supabase_migrations.applied (name, checksum)
         values (${lit(p.file)}, ${lit(p.fp.lf)})
         on conflict (name) do update
           set checksum = excluded.checksum, applied_at = now();`
      );
      ok(`${p.file}${p.action === 'reapply' ? '  (re-applied)' : ''}`);
    } catch (err) {
      bad(p.file);
      console.error(`\n${DIM}${err.body || err.message}${RESET}\n`);
      stop(`Stopped at ${p.file}. Nothing after it was applied.`);
    }
  }

  summarise(plan);
  if (todo.some((p) => p.file.startsWith('0023'))) {
    console.log(
      `\n${BOLD}0023 is in.${RESET} Once, in the SQL editor: ${BOLD}select public.billing_housekeeping();${RESET}\n` +
        `${DIM}It moves paid plans with no or a past end date to Free -- re-grant any genuine ones\n` +
        `with admin_grant_plan(). See DEPLOY.md.${RESET}`
    );
  }
  console.log(
    `\nNext: ${BOLD}node tools/configure_auth.mjs${RESET} then ` +
      `${BOLD}node tools/verify_supabase_link.mjs${RESET}\n`
  );
}

main().catch((e) => {
  let msg = e instanceof Stop ? e.message : e.body || e.message;
  if (e.status === 401 || e.status === 403) {
    msg =
      `The Management API refused SUPABASE_ACCESS_TOKEN (HTTP ${e.status}): it is wrong, expired or revoked.\n` +
      '  Generate a new one at https://supabase.com/dashboard/account/tokens and put it in .env.';
  }
  console.error(`\n${RED}✗${RESET} ${msg}\n`);
  process.exitCode = 1;
});
