// Applies every .sql file in supabase/migrations/ to the live project, in
// filename order, through the Supabase Management API.
//
//   node tools/apply_migrations.mjs            apply anything not yet applied
//   node tools/apply_migrations.mjs --force    re-apply everything
//   node tools/apply_migrations.mjs --dry-run  list what would run
//
// Requires SUPABASE_ACCESS_TOKEN in .env (SUPABASE_SETUP.md, Task A).
// The migrations are written to be idempotent, so re-applying is safe.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadEnv, runSql, head, ok, bad, info, warn, fail, BOLD, RESET, DIM } from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../supabase/migrations');

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const DRY_RUN = args.includes('--dry-run');

const env = loadEnv();

console.log(`${BOLD}Tenant Vision — apply migrations${RESET}`);
info(`project ${env.SUPABASE_PROJECT_REF}`);
info(`source  ${MIGRATIONS_DIR}`);

if (!fs.existsSync(MIGRATIONS_DIR)) fail(`No migrations directory at ${MIGRATIONS_DIR}`);

const files = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

if (files.length === 0) fail('No .sql files found.');

// A ledger so re-runs are cheap and drift is visible. Created with plain SQL
// because it has to exist before any migration does.
const LEDGER = `
  create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.applied (
    name       text primary key,
    checksum   text not null,
    applied_at timestamptz not null default now()
  );
`;

async function main() {
  if (DRY_RUN) {
    head('Would apply');
    files.forEach((f) => info(f));
    return;
  }

  await runSql(env, LEDGER);

  const rows = await runSql(env, 'select name, checksum from supabase_migrations.applied;');
  const applied = new Map((Array.isArray(rows) ? rows : []).map((r) => [r.name, r.checksum]));

  head('Applying');
  let ran = 0;
  let skipped = 0;

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex').slice(0, 16);
    const previous = applied.get(file);

    if (previous && previous === checksum && !FORCE) {
      info(`${file} — already applied`);
      skipped++;
      continue;
    }
    if (previous && previous !== checksum && !FORCE) {
      warn(`${file} — changed since it was applied, re-running`);
    }

    try {
      await runSql(env, sql);
      await runSql(
        env,
        `insert into supabase_migrations.applied (name, checksum)
         values ('${file}', '${checksum}')
         on conflict (name) do update
           set checksum = excluded.checksum, applied_at = now();`
      );
      ok(`${file}`);
      ran++;
    } catch (err) {
      bad(`${file}`);
      console.error(`\n${DIM}${err.body || err.message}${RESET}\n`);
      fail(`Stopped at ${file}. Nothing after it was applied.`);
    }
  }

  head('Done');
  info(`${ran} applied, ${skipped} already up to date`);
  console.log(
    `\nNext: ${BOLD}node tools/configure_auth.mjs${RESET} then ` +
      `${BOLD}node tools/verify_supabase_link.mjs${RESET}\n`
  );
}

main().catch((e) => fail(e.body || e.message));
