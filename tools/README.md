# Layer 3 — deterministic tools

Zero-dependency Node ESM scripts. No `npm install`; they need Node 22+ (for the
global `WebSocket` and `fetch`) and the values in `../.env`.

Run them from the project root:

```
node tools/<script>.mjs
```

| Script | What it does | Needs |
|---|---|---|
| `apply_migrations.mjs` | Applies every `supabase/migrations/*.sql` in order, tracked in a ledger table so re-runs are cheap. `--dry-run`, `--force` | `SUPABASE_ACCESS_TOKEN` |
| `configure_auth.mjs` | Sets site URL, redirect allow-list, email auto-confirm, password length, and enables Google when credentials are present. `--show` reads without writing | `SUPABASE_ACCESS_TOKEN` |
| `verify_supabase_link.mjs` | **The security check.** Asserts the public key can reach nothing, and that a signed-in landlord can | public key |
| `verify_rpc_contract.mjs` | Calls every database function with exactly the parameters the Flutter code sends. Catches a renamed parameter before it reaches a device | public key |
| `smoke_web.mjs` | Drives a real browser over the DevTools Protocol: signs up, seeds, walks all 11 pages, fails on any console error. `--head`, `--keep` | dev server running |
| `serve_web.mjs` | Static dev server for `landing/` on **:8085** | — |

## Usual order

```
node tools/apply_migrations.mjs      # schema, RLS, triggers, functions
node tools/configure_auth.mjs        # auth settings
node tools/verify_supabase_link.mjs  # prove the lockdown works
node tools/verify_rpc_contract.mjs   # prove Flutter's calls still fit

node tools/serve_web.mjs &           # then, for the web app
node tools/smoke_web.mjs
```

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
