// Read-only export of every public table to backups/<YYYY-MM-DD>/<table>.json.
//
//   node tools/backup_data.mjs                         every table
//   node tools/backup_data.mjs --tables=houses,payments
//
// The Supabase Free plan takes no backups at all, so run this weekly (DEPLOY.md)
// and keep the folder somewhere safe.
//
// How: PostgREST with SUPABASE_SECRET_KEY (service role, which bypasses RLS, so
// every landlord's rows are included), GET requests only, 1000 rows per request
// via Range headers, ordered by primary key so that a write landing mid-backup
// cannot shift a row from one page to the next. The table list comes from
// supabase/migrations/*.sql (every `create table public.x`, minus tables
// dropped or renamed later), so new migrations are picked up automatically.
// The date is Dar es Salaam's.
//
// NOT included: sign-in accounts (auth.users), Storage files (house photos,
// avatars) and the schema itself (that is the migrations). DEPLOY.md explains
// a full pg_dump for when you need everything.
//
// The output holds every landlord's and tenant's personal data. backups/ is
// gitignored; keep it off shared drives and delete old copies.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadEnv, requireSecretKey, rest, head, ok, bad, warn, info, fail, BOLD, RESET, DIM, RED,
} from './_env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const PAGE = 1000;

const args = process.argv.slice(2);
for (const a of args) {
  if (!a.startsWith('--tables=') && a !== '--help') fail(`Unknown option "${a}".\n  node tools/backup_data.mjs [--tables=a,b]`);
}
if (args.includes('--help')) {
  console.log('  node tools/backup_data.mjs [--tables=a,b]');
  process.exit(0);
}
const only = (args.find((a) => a.startsWith('--tables=')) || '')
  .slice('--tables='.length).split(',').map((s) => s.trim()).filter(Boolean);

const env = loadEnv();
const key = requireSecretKey(env);

// After the first request, end with process.exitCode rather than
// process.exit(): on Windows, exiting while fetch sockets close trips a libuv
// assertion.
class Stop extends Error {}

/** Tables in schema public, in the order the migrations create them. */
function tablesFromMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) fail(`No migrations directory at ${MIGRATIONS_DIR}`);
  const unquote = (s) => s.replace(/"/g, '').toLowerCase();
  const publicName = (qualified) => {
    const parts = unquote(qualified).split('.');
    if (parts.length === 1) return parts[0];
    return parts[0] === 'public' ? parts[1] : null;
  };
  const tables = [];
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\n]*/g, ' ');
    const events = [];
    const ident = '((?:"?[A-Za-z_][\\w$]*"?\\.)?"?[A-Za-z_][\\w$]*"?)';
    const scan = (re, kind) => {
      let m;
      while ((m = re.exec(sql))) events.push({ at: m.index, kind, m });
    };
    scan(new RegExp(`\\bcreate\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${ident}`, 'gi'), 'create');
    scan(/\bdrop\s+table\s+(?:if\s+exists\s+)?([\w$".]+(?:\s*,\s*[\w$".]+)*)/gi, 'drop');
    scan(new RegExp(`\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${ident}\\s+rename\\s+to\\s+("?[A-Za-z_][\\w$]*"?)`, 'gi'), 'rename');
    events.sort((a, b) => a.at - b.at);
    for (const { kind, m } of events) {
      if (kind === 'create') {
        const t = publicName(m[1]);
        if (t && !tables.includes(t)) tables.push(t);
      } else if (kind === 'drop') {
        for (const part of m[1].split(',')) {
          const t = publicName(part.trim());
          if (t && tables.includes(t)) tables.splice(tables.indexOf(t), 1);
        }
      } else {
        const from = publicName(m[1]);
        const to = unquote(m[2]);
        if (from && tables.includes(from)) tables[tables.indexOf(from)] = to;
      }
    }
  }
  return tables;
}

/** Primary-key columns per table, from PostgREST's OpenAPI description
    (a PK column's description carries "<pk/>"). Empty map if unavailable. */
async function primaryKeys() {
  const r = await rest(env, key, '/', { headers: { Accept: 'application/openapi+json' } });
  const out = new Map();
  if (!r.ok || !r.body || typeof r.body !== 'object' || !r.body.definitions) {
    warn(`Could not read the API description (HTTP ${r.status}); ordering by "id" where possible.`);
    return { pks: out, exposed: null };
  }
  for (const [table, def] of Object.entries(r.body.definitions)) {
    const cols = Object.entries(def.properties || {})
      .filter(([, p]) => String(p.description || '').includes('<pk/>'))
      .map(([c]) => c);
    out.set(table, cols);
  }
  return { pks: out, exposed: new Set(Object.keys(r.body.definitions)) };
}

async function exportTable(table, order) {
  const rows = [];
  let total = null;
  let from = 0;
  for (;;) {
    const q = `/${encodeURIComponent(table)}?select=*${order ? `&order=${order}` : ''}`;
    const headers = { 'Range-Unit': 'items', Range: `${from}-${from + PAGE - 1}` };
    if (from === 0) headers.Prefer = 'count=exact';
    const r = await rest(env, key, q, { headers });
    if (r.status === 416) break; // asked past the end
    if (!r.ok) {
      const err = new Error(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
      err.status = r.status;
      err.code = r.body && r.body.code;
      throw err;
    }
    const page = Array.isArray(r.body) ? r.body : [];
    rows.push(...page);
    const range = /\/(\d+|\*)\s*$/.exec(r.headers.get('content-range') || '');
    if (range && range[1] !== '*' && total === null) total = Number(range[1]);
    if (page.length === 0) break;
    from += page.length;
    if (total !== null ? from >= total : page.length < PAGE) break;
  }
  return { rows, total };
}

function today() {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Dar_es_Salaam', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

async function main() {
  console.log(`${BOLD}Tenant Vision — backup public tables${RESET}`);
  info(`project ${env.SUPABASE_PROJECT_REF}  (read-only: GET requests with the service key)`);

  let tables = tablesFromMigrations();
  if (only.length) {
    const unknown = only.filter((t) => !tables.includes(t));
    if (unknown.length) warn(`not created by any migration, trying anyway: ${unknown.join(', ')}`);
    tables = only;
  }
  info(`${tables.length} tables: ${tables.join(', ')}`);

  const { pks, exposed } = await primaryKeys();
  const dir = path.join(ROOT, 'backups', today());
  fs.mkdirSync(dir, { recursive: true });

  head(`Exporting to ${path.relative(ROOT, dir).split(path.sep).join('/')}/`);
  const manifest = {
    project: env.SUPABASE_PROJECT_REF,
    started_at: new Date().toISOString(),
    tables: {},
    skipped: {},
  };
  let failures = 0;
  for (const table of tables) {
    if (exposed && !exposed.has(table)) {
      warn(`${table} — not exposed by the API (dropped, or outside public); skipped`);
      manifest.skipped[table] = 'not exposed by the API';
      continue;
    }
    let order = (pks.get(table) || []).map((c) => `${c}.asc`).join(',');
    if (!order) order = 'id.asc';
    try {
      let result;
      try {
        result = await exportTable(table, order);
      } catch (e) {
        // No such column (no "id"): one more go without an order, and say so.
        if (e.status === 400 && !pks.get(table)?.length) {
          order = '';
          result = await exportTable(table, '');
          warn(`${table} — no primary key known; exported unordered (a write during the backup could skew pages)`);
        } else throw e;
      }
      const { rows, total } = result;
      fs.writeFileSync(path.join(dir, `${table}.json`), JSON.stringify(rows, null, 2) + '\n');
      manifest.tables[table] = { rows: rows.length, total_reported: total, order: order || null };
      if (total !== null && total !== rows.length) {
        warn(`${table} — ${rows.length} rows written but the server counted ${total} (rows changed during the backup?)`);
      } else {
        ok(`${table}  ${rows.length} rows`);
      }
    } catch (e) {
      failures++;
      bad(`${table} — HTTP ${e.status || '?'} ${String(e.message).slice(0, 160)}`);
      manifest.skipped[table] = `HTTP ${e.status || '?'}`;
      if (e.status === 401 || e.status === 403) {
        throw new Stop('The API refused SUPABASE_SECRET_KEY. Copy the service_role (or sb_secret_) key from Project Settings -> API Keys into .env.');
      }
    }
  }

  manifest.finished_at = new Date().toISOString();
  fs.writeFileSync(path.join(dir, '_manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  head('Done');
  const count = Object.keys(manifest.tables).length;
  info(`${count} tables written, ${Object.keys(manifest.skipped).length} skipped -> ${dir}`);
  info('Not included: auth.users, Storage files (photos), the schema (= supabase/migrations).');
  console.log(`${DIM}This folder contains personal data. Keep it private; delete old copies.${RESET}\n`);
  if (failures) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`\n${RED}✗${RESET} ${e.message}\n`);
  process.exitCode = 1;
});
