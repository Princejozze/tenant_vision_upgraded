# Layer 3 — deterministic tools

Zero-dependency Node ESM scripts. No `npm install`; they need Node 22+ (for the
global `WebSocket` and `fetch`) and the values in `../.env` (`.env.example`
lists every key).

Run them from the project root:

```
node tools/<script>.mjs
```

`apply_migrations.mjs`, `configure_auth.mjs` and `backup_data.mjs` reject an
unknown flag rather than guessing (a typo such as `--chek` must not become a
real run). The scripts that handle secrets print their names and lengths, never
their values.

## Database and backend

| Script | What it does | Needs |
|---|---|---|
| `apply_migrations.mjs` | Applies `supabase/migrations/*.sql` in filename order through the Management API, recorded in a ledger (`supabase_migrations.applied`: name, checksum). **By default it applies only files that have never run; a file changed since it was applied is reported and skipped.** Flags below | `SUPABASE_ACCESS_TOKEN` |
| `deploy_functions.mjs` | Deploys every folder in `supabase/functions/` and syncs their secrets from `.env`. `--secrets` only syncs the secrets; `--list` shows what is deployed and each function's `verify_jwt` | `SUPABASE_ACCESS_TOKEN`; gateway and Mmoja keys |
| `_sms_vault.mjs` | Stores the service role key and the `sms-dispatch` URL in Vault (`sms_dispatch_key`, `sms_dispatch_url`) for the 5-minute cron's `kick_sms_dispatch()`. Re-run after rotating the service role key | `SUPABASE_ACCESS_TOKEN` |
| `configure_auth.mjs` | Sets the Auth config: `site_url`, the redirect allow-list, password length 8, sign-ups on, and Google when both credentials are in `.env`. Flags below | `SUPABASE_ACCESS_TOKEN`, `SITE_URL` |
| `backup_data.mjs` | **Read-only** export of every public table to `backups/<YYYY-MM-DD>/<table>.json` plus `_manifest.json`. `--tables=houses,payments` for a subset | `SUPABASE_SECRET_KEY` |
| `watch_payments.mjs` | Read-only view of recent subscription orders and who is on which plan. `--follow` keeps watching; `--limit N` | `SUPABASE_ACCESS_TOKEN` |

### `apply_migrations.mjs`

```
node tools/apply_migrations.mjs --check          read-only: every file as applied / CHANGED / missing
node tools/apply_migrations.mjs --dry-run        read-only: what a run would do (add --reapply / --force to preview those)
node tools/apply_migrations.mjs                  apply missing files only
node tools/apply_migrations.mjs --reapply=0023   also re-run one applied file (name or unique prefix; repeat or comma-separate)
node tools/apply_migrations.mjs --force          re-run EVERY file (dangerous)
                                ... --yes        skip the 10-second countdown before a dangerous run
```

- It used to re-run any file whose checksum had changed. Not every migration is
  safe to run twice, so now a changed file is only re-run when you name it.
  Re-running **0001** re-adds the 1–28 due-day check and fails once a tenancy is
  due on the 29th–31st; **0014** switches online purchasing back **on**; **0015**
  puts every paid plan without a completed order back on Free; **0023**
  switches online purchasing **off** again. Naming one of these, or `--force`,
  prints a DANGER box and counts down 10 seconds (`--yes` skips it, and is
  required when the terminal is not interactive).
- A file whose only difference is its line endings (CRLF vs LF) counts as
  applied, not changed.
- It stops at the first failure; nothing after it is applied. 0024 refuses to
  run before 0023.
- After 0023 goes in it reminds you to run, once, in the SQL editor:
  `select public.billing_housekeeping();` (`architecture/sop_payment_procedures.md` §6.13).

### `configure_auth.mjs`

```
node tools/configure_auth.mjs                      production settings (SITE_URL must be https)
node tools/configure_auth.mjs --recovery-template  ...and the password-reset email (token_hash link)
node tools/configure_auth.mjs --confirm-email on   ...and require email confirmation (off = sign straight in)
node tools/configure_auth.mjs --dev                allow http://localhost:8085 / :8080 too
node tools/configure_auth.mjs --show               read only
```

The allow-list is `SITE_URL/**`, `PREVIEW_URL/**` when set, the Flutter deep
link `io.supabase.tenantvision://login-callback/**`, and the localhost entries
only with `--dev` (a production run removes them). Without `--confirm-email` the
current setting is left as it is; turning it on without custom SMTP warns,
because the built-in mailer reaches project members only, two emails an hour.
`--recovery-template` refuses unless `landing/` redeems `?token_hash=` links
(`--skip-page-check` overrides).

### `deploy_functions.mjs`

Seven functions. Six are deployed with the gateway's JWT check **off** and
authenticate in their own code: `pesapal-checkout` and `azampay-checkout` (the
check breaks the CORS preflight; they still require a user token),
`pesapal-ipn` (asks Pesapal), `azampay-callback` (`?k=` secret), `sms-dlr`
(`?k=` secret) and `sms-dispatch` (bearer key, because the gateway would let any
valid JWT through). `sms-send` keeps the check on.

`PESAPAL_ENV` and `AZAMPAY_ENV` must be exactly `live` or `sandbox`; anything
else stops the run before a secret is written. It shouts when
`ALLOW_SANDBOX_GRANTS=true` (staging only: sandbox payments would grant real
plans), when `AZAMPAY_CALLBACK_SECRET` is unset (every AzamPay callback is
refused), and when a Mmoja setting is blank (messages queue, then expire after
24 hours). `MMOJA_DLR_SECRET` shorter than 16 characters and
`SMS_DISPATCH_SECRET` shorter than 20 are not pushed.

## Web build and preview

| Script | What it does | Needs |
|---|---|---|
| `build_site.mjs` | Builds the static site Cloudflare Pages serves into **`dist/`**. `--site=https://your-domain` (or `PRODUCTION_SITE_URL` in `.env`); `--keep` keeps `dist/` when a check fails | nothing secret |
| `serve_web.mjs` | Local static server. `landing/` on **:8085** by default; `--dist` serves `dist/` the way Pages does; `--port=N`; `--lan` also answers other devices on the network (by default it listens on 127.0.0.1 only) | — |

`build_site.mjs`, in order: empties `dist/`; copies `landing/*.html` and
`landing/assets/**` (never `landing/_react-reference/`, `landing/components/`,
`*.ts`, `*.tsx` or `*.md`); builds `404.html` from `error.html` with
`<base href="/">`; replaces `__SITE_URL__`; writes `robots.txt` and
`sitemap.xml` (index, signup, login, privacy, terms, refund are public; every
other page is disallowed and sent `X-Robots-Tag: noindex`); writes `_headers`
from `deploy/_headers.template` with a Content-Security-Policy that allows each
inline `<script>` by its **sha256 hash** and nothing else inline, plus HSTS,
framing, referrer, permissions and nosniff headers and a week's caching for
`/assets/*`; then checks every local link. It fails (exit 1, `dist/` removed)
on a broken link, an inline `on…=` handler, a `javascript:` URL, a script from a
host the CSP does not allow, or a `_headers` file over Pages' limits (100 rules,
2,000 characters a line).

supabase-js 2.116.0 is vendored at `landing/assets/vendor/supabase-js-2.116.0.js`
and every page loads it from there, so the policy allows no CDN. (The template's
`{{SCRIPT_CDN}}` would add jsDelivr back only if a page loaded supabase-js from
it again.) Upload `dist/` with
`npx wrangler pages deploy dist --project-name tenant-vision --branch main` or by
dragging the folder into the Pages dashboard; `DEPLOY.md` §(b) walks through both.

`serve_web.mjs --dist` behaves like Pages: `/dashboard` serves `dashboard.html`,
`/dashboard.html` answers 308 to `/dashboard` with the query string kept, an
unknown path gets `404.html` with status 404, and `dist/_headers` is applied,
CSP included, minus HSTS and `upgrade-insecure-requests`, which would break plain
http. Nothing is cached in either mode.

## Verification

| Script | What it does | Needs |
|---|---|---|
| `verify_supabase_link.mjs` | **The security check.** Asserts the public key can reach nothing, including the SMS and payment tables and functions, that `app_settings` is unreadable to signed-in landlords too, and that a signed-in landlord sees only their own rows | public key; 0023–0026 applied |
| `verify_rpc_contract.mjs` | Calls every database function with exactly the parameters the Flutter code sends, then the launch rules: `effective_plan`, the room and property limits (`PLAN_LIMIT`), the size ceiling, no tenancy at zero rent, a due day of 31, receipts dated in Dar es Salaam, utility bills that add up, `HAS_HISTORY` and archiving, linked rows, and the functions no signed-in user may call. Cleans up with `reset_my_data()` | public key; 0023–0026 applied |
| `verify_seed_guard.mjs` | "Load sample data" cannot run twice, sequentially or concurrently; the sample is loaded past the plan limits and nothing more can be added until it is cleared; its receipts are numbered from each payment's date; no SMS is queued for its tenants | public key; 0023–0026 applied |
| `smoke_web.mjs` | Drives a real browser over the DevTools Protocol: signs up, seeds, walks every app page, fails on any console error. Targets `SITE_URL`, else `http://localhost:8085`. `--head`, `--keep` | a running site |
| `capture_screens.mjs` | Screenshots of every page into `tools/screenshots/`. `--mobile`, `--keep` | dev server running |
| `verify_sms.mjs` | The SMS gates against a throwaway landlord: templates, quotas, Free-plan wording, `sms-dispatch` refusing callers without its key, delivery reports without the secret ignored. **Dry run by default and safe on production:** every test tenant is one the gates must skip, and the paths that need a textable number run inside a database block that is always rolled back. `--live-send` sends exactly one SMS, to `TEST_PHONE` (your own number, in `.env`), after every check passes | `SUPABASE_ACCESS_TOKEN`; 0023–0026 applied |
| `verify_payments.mjs` | Pesapal checks that are safe anywhere (no session → 401, Free/unknown plan → 400, clients can't create or confirm orders, a made-up IPN grants nothing). While plans aren't purchasable the purchase sections report **SKIPPED (PAYMENTS_OFF)**. `--staging` runs the full sandbox purchase flow and refuses the production project | `SUPABASE_ACCESS_TOKEN` |
| `verify_azampay.mjs` | The same for AzamPay, plus forged callbacks (no secret / wrong secret refused; with the real secret an unknown order is still refused, which proves the deployed secret matches `.env`). `--staging` for the full flow, including the 429 rate limit | `SUPABASE_ACCESS_TOKEN` |

`_mkuser.mjs` and `_seed_demo_ui.mjs` are throwaway helpers for UI review.

### Which checks know about 0023–0026

Every `verify_*.mjs` script, `smoke_web.mjs`, `capture_screens.mjs`,
`_seed_demo_ui.mjs` and `watch_payments.mjs` was updated for the launch
migrations and asserts them, so run them **after 0023–0026 are applied** (step 4
below). They clean up their own data with `reset_my_data()`, print
`PASS/FAIL n passed, n failed, n skipped`, and set the exit code instead of
calling `process.exit()` (which crashes Node 24 on Windows).

- `smoke_web.mjs` §5 now expects the friendly `PLAN_LIMIT` sentence after
  sample data, clears the sample, then checks the round trip. It accepts both
  `/dashboard` (Cloudflare Pages) and `/dashboard.html`.
- `verify_payments.mjs` / `verify_azampay.mjs`: safe on production, purchase
  sections SKIPPED while payments are off. Use `--staging` on a staging project
  with `is_purchasable = true` (and `ALLOW_SANDBOX_GRANTS=true` there only) for
  the full flows.
- `verify_sms.mjs`: dry run unless `--live-send` and `TEST_PHONE` are both set.

Test accounts (`verify-*`, `smoke-*`, `rpc-*` `@tenantvision.test`) keep their
login after the data is cleared; delete them in **Authentication → Users**.

## Safe pre-launch order

`DEPLOY.md` is the full runbook (domain, Pages, email, Google, legal). These are
its tool steps, in the order that is safe for the live project:

```
                                                 0. a new SUPABASE_ACCESS_TOKEN in .env: the old one answers 401 (DEPLOY.md §d1)
node tools/backup_data.mjs                       1. a copy of every table first (the Free plan keeps none)
node tools/apply_migrations.mjs --check          2. expect 0023, 0024, 0025, 0026 missing; read any CHANGED diff
node tools/apply_migrations.mjs --dry-run        3. confirm only those three will run
node tools/apply_migrations.mjs                  4. 0023 -> 0024 -> 0025, stops at the first failure
                                                    then, once, in the SQL editor:
                                                      select public.billing_housekeeping();
                                                    and re-grant any genuine paid plan:
                                                      select public.admin_grant_plan('email', 'pro', 1, 'note');
node tools/deploy_functions.mjs                  5. straight after 4: the new functions call 0024/0025
node tools/deploy_functions.mjs --list           6. six verify_jwt=false, sms-send true
node tools/_sms_vault.mjs                        7. the cron's key and URL in Vault
node tools/configure_auth.mjs --recovery-template   8. with SITE_URL set to the https domain
node tools/verify_supabase_link.mjs              9. the lockdown, including the new tables
node tools/verify_rpc_contract.mjs              10. the parameters both apps send, and the launch rules
node tools/verify_seed_guard.mjs                11. sample data: once only, past the limits, no SMS
node tools/build_site.mjs --site=https://your-domain   12. dist/
node tools/serve_web.mjs --dist --port=8090     13. click through it with the CSP on
npx wrangler pages deploy dist --project-name tenant-vision --branch main   14. or drag dist/ into Pages
```

Run 9–11 before switching email confirmation on (`--confirm-email on`, once
SMTP works): with confirmation on, their throwaway sign-ups get no session.
Watch step 4's output for the NOTICE that `utility_bills_type_month_uniq` was not
created because duplicate bills already exist: merge or delete them, then
`--reapply=0023`. Do not re-run 0014 afterwards: it switches online purchasing
back on. The owner's steps outside these tools are in `DEPLOY.md` and
`progress.md` §29.

## A note on `verify_supabase_link.mjs`

Its meaning is now inverted from the original version. That one passed when it
could SELECT, INSERT and DELETE in the production `houses` table using the
public anon key — which was never a connectivity test, it was a demonstration
that row level security was switched off and anyone on the internet could write
to the database.

Since `supabase/migrations/0004_rls.sql` the assertion is the opposite: the
public key must reach **nothing**. A `401 — refused` on every table is the pass
condition.

## Test accounts

The verification scripts create throwaway accounts (`verify-*`, `smoke-*`,
`rpc-*` `@tenantvision.test`). They delete the data they create, but closing the
account itself needs a service-role key, which these scripts deliberately do not
hold. Clear them out occasionally in **Authentication → Users**.

`backup_data.mjs` writes every landlord's and tenant's personal data to
`backups/`, which is gitignored. Keep it off shared drives and delete old copies.
