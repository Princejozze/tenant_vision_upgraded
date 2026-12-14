# Deploying Tenant Vision — free hosting, you pay only for the domain

This is the step-by-step runbook for putting Tenant Vision on the internet:

| Piece | Service | Cost |
|---|---|---|
| Website (`landing/`, built into `dist/`) | Cloudflare Pages, Free plan | free |
| Database, sign-in, edge functions | Supabase, the existing project (Free plan) | free |
| Password-reset / confirmation email | Resend or Brevo, free tier | free |
| `support@your-domain` inbox | Cloudflare Email Routing → your Gmail | free |
| Domain name | a Tanzanian registrar (`.co.tz`) or Cloudflare Registrar (`.com`) | **yearly fee** |
| SMS | Mmoja (sender ID TENANCY) | prepaid credit you top up |

Facts about third-party services were checked on **2026-11-14**. Each one cites a source from the numbered list at the end, e.g. [S3]. Anything marked **UNVERIFIED** could not be confirmed. Check it yourself before relying on it. Prices and free-tier limits change, so look again before you depend on a number.

Throughout, replace `your-domain.co.tz` with your real domain. The Supabase project is `egilvyktiymceducwfzl`.

---

## 0. Before you start

- **Node.js 22.12 or newer.** Run `node --version`. The tools in `tools/` need Node 22+. The latest Wrangler on npm also declares `node >= 22.12.0` [S6].
- Run every command from the project folder (`upgraded tenant app`) in PowerShell or Git Bash.
- `.env` filled in from `.env.example`. Never commit `.env`; it is gitignored.
- Accounts you need:
  - Cloudflare (free)
  - Supabase (you have one)
  - Resend *or* Brevo (free)
  - Google Cloud (you have one, for Google sign-in)
  - GitHub
  - Mmoja (live)

**PowerShell note:** in Windows PowerShell 5.1, `curl` is an alias for `Invoke-WebRequest`. Wherever this guide says `curl.exe`, type exactly that.

---

## (a) Buy the domain

You have two options.

**Option 1 — `.co.tz` (recommended for a Tanzanian business).**

1. Buy it from a TCRA-accredited `.tz` registrar. The list is at <https://karibu.tz/domains/registrars/>. The old tznic.or.tz registrar page now redirects there [S1]. Domain registration "shall be performed by the accredited registrars" (GN 940/2020, reg 3(3)) [S2].
2. Cloudflare Registrar does **not** sell `.tz` or `.co.tz` (nor `.africa`) [S3]. Buy the domain from the Tanzanian registrar, then point its nameservers to Cloudflare (step 3 below).
3. **Legal note.** The Domain Name Management Regulations, as amended by GN 422/2023, reg 3(1), require a business in Tanzania "which has an internet presence" to "register and use domain names with .tz". Reg 25 sets the penalty [S2].
   - This was read from an archived copy of the regulations, because the live tznic/karibu sites refused automated access. Confirm it with your registrar or TCRA.
   - You can own both a `.co.tz` and a `.com` and redirect one to the other.

**Option 2 — `.com`, `.net`, `.org` or `.co` from Cloudflare Registrar.**
- Cloudflare sells these at cost: "you pay the registry and ICANN list price with no markup" [S3][S4].
- Domains registered there always use Cloudflare's nameservers, so step 3 below happens automatically [S4].

**Put the domain on Cloudflare's free plan (Option 1 only).**
1. <https://dash.cloudflare.com> → **Add a domain** → type `your-domain.co.tz` → choose the **Free** plan.
2. Cloudflare shows two nameservers, like `xxx.ns.cloudflare.com`.
3. At your registrar, replace the domain's nameservers with those two. The `.tz` rules only require "at least two name servers" (maximum 9). There is no official tznic guidance on third-party DNS (**UNVERIFIED** whether every registrar's panel allows it — ask them).
4. Wait until Cloudflare shows the domain as **Active**. This usually takes minutes but can take up to 24 hours.

**Two Cloudflare settings that would break the site's security policy.**
- Leave **Rocket Loader** off (Speed → Optimization), and do not add Zaraz. Both inject or rewrite scripts.
- **Web Analytics** for Pages is opt-in [S7]. If you switch it on, Cloudflare injects `https://static.cloudflareinsights.com/beacon.min.js` into every page. The Content-Security-Policy will block it and fill the console with errors unless you first add that host to `script-src` and `https://cloudflareinsights.com` to `connect-src` in `deploy/_headers.template`, then rebuild.

---

## (b) Build the site and upload it to Cloudflare Pages

### Build

```
node tools/build_site.mjs --site=https://your-domain.co.tz
```

(Or put `PRODUCTION_SITE_URL=https://your-domain.co.tz` in `.env` and run `node tools/build_site.mjs`.)

**The build refuses to finish while the legal pages still contain `[[…]]` blanks** (`[[LEGAL NAME]]`, `[[REGISTERED ADDRESS]]`, `[[TIN]]`, `[[CONTACT EMAIL]]`, `[[EFFECTIVE DATE]]`, `[[PDPC REGISTRATION NUMBER]]` in `landing/privacy.html`, `terms.html`, `refund.html`). Fill them in first. For a test upload to `*.pages.dev` before they are ready, add `--allow-placeholders`; never upload that build to your real domain.

It empties `dist/` and then does the following:
- **Copies** the pages and `assets/`. It never copies `landing/_react-reference/`, `landing/components/`, `*.tsx` or `DESIGN_SYSTEM.md`, which used to be publicly downloadable.
- **Builds `404.html`** from `error.html`, adding `<base href="/">` so it keeps its styles at any depth.
- **Fills in `__SITE_URL__`** with your domain.
- **Writes `robots.txt` and `sitemap.xml`.** The sitemap lists home, signup, login, privacy, terms and refund. App pages are disallowed.
- **Writes `dist/_headers`** from `deploy/_headers.template`:
  - a Content-Security-Policy that allows each inline script by its SHA-256 hash and nothing else inline;
  - HSTS, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy and nosniff;
  - `X-Robots-Tag: noindex` on app and auth pages and on `*.pages.dev`;
  - one week of browser caching for `/assets/*`.
- **Checks every local link** and fails on a broken one.

If anything fails, it prints `file:line` and the reason, then deletes `dist/` so a broken build can't be uploaded by mistake (`--keep` keeps it for inspection).

Edit `deploy/_headers.template`, never `dist/_headers`.

### Preview exactly what Pages will serve

```
node tools/serve_web.mjs --dist --port=8090
```

Open <http://localhost:8090>. This mimics Pages:
- `/dashboard` serves `dashboard.html`, and `/dashboard.html` redirects there (308) with the query string kept.
- Unknown paths get `404.html` with status 404.
- The headers from `dist/_headers` are applied, so a CSP problem shows up as a red line in the browser console here first.
- HSTS and `upgrade-insecure-requests` are skipped, because they would break plain `http://localhost`.

Press Ctrl+C to stop.

### Upload — pick ONE way and stick to it

**Way 1 — drag and drop (Direct Upload).**
1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.
2. Project name: `tenant-vision`.
3. Drag the **`dist` folder** (not `landing`) onto the page → **Deploy**.

Drag and drop accepts up to **1,000 files, 25 MiB each** [S5]. The build is about 85 files, the largest about 330 KB. To update later, open the project → **Create deployment** → drag `dist` again.

**Way 2 — command line (Wrangler).**
```
npx wrangler login
npx wrangler pages project create tenant-vision --production-branch main
npx wrangler pages deploy dist --project-name tenant-vision --branch main
```
- `wrangler login` opens your browser once.
- `project create` is run once only.
- Run `pages deploy` every time you update the site.

Wrangler's flags are documented in [S6]. Keep `--branch` equal to the `--production-branch`. A different branch name produces a *preview* deployment, not the live site. The command should print `https://tenant-vision.pages.dev` (or a deployment URL that the dashboard lists under **Production**).

**Free-plan limits** [S5][S8]:
- 25 MiB per file
- 20,000 files per site
- 500 builds a month (Git builds; these uploads are not builds)
- 100 custom domains per project
- `_headers`: at most 100 rules and 2,000 characters per line (the build checks both)

**Important:** "If you choose Direct Upload, you cannot switch to Git integration later" [S5]. Both ways above are Direct Upload. If you ever want automatic deploys from GitHub, create a new Pages project for that.

Pages keeps every deployment. If an update goes wrong: project → **Deployments** → pick the previous one → **Rollback**.

---

## (c) Custom domain and HTTPS

1. Pages project `tenant-vision` → **Custom domains** → **Set up a custom domain** → `your-domain.co.tz` → **Continue**. The domain is on Cloudflare, so the DNS record and the HTTPS certificate are created for you. Allow a few minutes.
2. **`www`:** decide on ONE address. The canonical tags, the sitemap and Supabase's `SITE_URL` all use the bare domain. Redirect `www` to it rather than serving the site twice.
   - Why it matters: a Google sign-in started on `www` cannot finish on the bare domain.
   - How: add a proxied DNS record for `www`, then **Rules → Redirect Rules** → use the "redirect from WWW to root" template (301).
   - **UNVERIFIED:** exact menu names change; Cloudflare's docs cover "redirect www to apex".
3. SSL/TLS → Edge Certificates → **Always Use HTTPS**: on. The site itself sends HSTS.
4. Update `.env`:
   ```
   SITE_URL=https://your-domain.co.tz
   PRODUCTION_SITE_URL=https://your-domain.co.tz
   PREVIEW_URL=https://tenant-vision.pages.dev
   ```
5. In `landing/assets/tv-config.js`, set `SUPPORT_EMAIL: 'support@your-domain.co.tz'` once section (f) works, and use a WhatsApp Business number for `SUPPORT_WHATSAPP`. Then rebuild and redeploy (see "Updating the site later" for the `?v=` rule).

The `tenant-vision.pages.dev` address keeps working. `_headers` marks it `noindex` so search engines only list your domain. Preview deployments are `noindex` by default [S9].

---

## (d) Supabase: migrations, edge functions, auth

### d1. A new access token

The token in `.env` no longer works (HTTP 401).
1. Open <https://supabase.com/dashboard/account/tokens> → **Generate new token** → name it `tenant-vision-tools` → copy it. It is shown once.
2. Put it in `.env` as `SUPABASE_ACCESS_TOKEN=sbp_…`.
3. Revoke the old token on the same page.

### d2. Back up first

```
node tools/backup_data.mjs
```
This is read-only and needs `SUPABASE_SECRET_KEY`. See section (i).

### d3. Check, then apply 0023 → 0024 → 0025 → 0026

```
node tools/apply_migrations.mjs --check
```
`--check` is read-only. It lists every migration as applied, CHANGED or missing.

Expected:
- 0001–0022 show as **applied**. Some may say "line endings differ, same content" — that is fine.
- 0023, 0024, 0025 and 0026 show as **missing**.

If anything shows **CHANGED**, stop and find out why before going on. The script will not re-apply it unless you name it with `--reapply=<file>`, and some files are dangerous to run twice:
- **0001** re-adds the old 1–28 rent-day check, which fails once a tenancy is due on the 29th–31st.
- **0014** switches online purchasing back on.
- **0015** puts manually granted paid plans back on Free.
- **0023** switches purchasing off again.

`--force` re-runs everything, with a loud warning and a 10-second countdown. You should never need it.

```
node tools/apply_migrations.mjs
```
This applies only the missing files, in order: 0023 first, because 0024 refuses to run without it, then 0025, then 0026 (payments can only be voided, and rent is locked once rent has been paid).

### d4. Once, in the SQL editor

Supabase dashboard → **SQL Editor** → New query:

```sql
select public.billing_housekeeping();
```

It returns `plans_downgraded` and `orders_closed`.
- It moves every paid plan with no end date, or a past one, back to Free. Re-grant every genuine paying customer with `admin_grant_plan` (section (j)).
- From now on the same job runs every night at 00:05 Dar es Salaam time (`tv_billing_daily`).
- Accounts already above their plan's limits (Free: 1 property, 5 rooms) keep all their data but cannot add more until upgraded.

### d5. Edge functions and SMS secrets

In `.env`:
```
SITE_URL=https://your-domain.co.tz
MMOJA_API_URL=...            (host only, https if Mmoja offers it)
MMOJA_API_ID=...
MMOJA_API_PASSWORD=...
MMOJA_SENDER_ID=TENANCY
MMOJA_DLR_SECRET=...         (16+ random characters, required)
AZAMPAY_ENV=sandbox          (payments stay off at launch)
```
Generate random secrets with `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`.

```
node tools/deploy_functions.mjs
node tools/_sms_vault.mjs
```
- `deploy_functions.mjs` deploys every function in `supabase/functions/` and pushes the secrets. It never prints them in full.
- `_sms_vault.mjs` is run **once**. It stores the dispatcher URL and key in Supabase Vault for the SMS job that runs every 5 minutes. Re-run it if the `sms-dispatch` logs (Edge Functions → sms-dispatch → Logs) say *refused a call (unknown key)*.

### d6. Auth settings and the password-reset email

With `SITE_URL` set to the https address:
```
node tools/configure_auth.mjs --recovery-template
```

It sets:
- `site_url = SITE_URL`. It refuses anything that is not https unless you pass `--dev`, which is for local development only and also re-allows localhost.
- The redirect allow-list: `SITE_URL/**`, `PREVIEW_URL/**`, and the Android deep link `io.supabase.tenantvision://login-callback/**`.
- The reset email, subject "Reset your Tenant Vision password", linking to `{{ .SiteURL }}/reset-password.html?token_hash={{ .TokenHash }}&type=recovery`.
  - Pages redirects that link to `/reset-password` and keeps the query string [S8].
  - Unlike the default link, it works even when the email is opened on another phone or browser.
  - The script refuses to install it unless the reset page handles `token_hash` (it does now).

It leaves email confirmation exactly as it is. `node tools/configure_auth.mjs --show` prints the current settings and changes nothing.

### d7. Prove it works

Run these *before* turning email confirmation on (d8). They sign up throwaway `…@tenantvision.test` accounts, and with confirmation on those accounts get no session.

| Command | What a pass proves |
|---|---|
| `node tools/verify_supabase_link.mjs` | The public key can read nothing. A signed-in landlord sees only their own rows (row-level security). |
| `node tools/verify_rpc_contract.mjs` | Every database function accepts exactly the parameters the Android app sends. |
| `node tools/verify_seed_guard.mjs` | "Load sample data" cannot run twice, even when two calls arrive together. |
| `node tools/verify_payments.mjs`, `node tools/verify_azampay.mjs` | A forged payment callback grants nothing, the price comes from the database, and strangers cannot start a checkout. With payments off at launch, checkouts are refused with PAYMENTS_OFF and the purchase sections are reported as **SKIPPED**, not failed. Full purchase flows only with `--staging` on a staging project (the scripts refuse the production project in that mode). |
| `node tools/smoke_web.mjs` (reads `SITE_URL`) | A real Chrome signs up on the **live site**, loads demo data, opens every page, and fails on any console error, which includes CSP violations. Then it deletes its data. See the note below. |

- **smoke_web.mjs on the live site** accepts both `/dashboard` (how Cloudflare Pages serves pages) and `/dashboard.html`, and expects the friendly plan-limit message after loading sample data.
- **`node tools/verify_sms.mjs`** is a dry run and safe on production: its test tenants are all ones the SMS gates must skip, and anything that needs a textable number runs inside a database block that is rolled back. To prove a real message arrives, put your own number in `.env` as `TEST_PHONE=2557XXXXXXXX` and run `node tools/verify_sms.mjs --live-send` — it sends exactly one SMS, to that number, after every other check passes.
- **Clean up afterwards:** Authentication → Users → search `tenantvision.test` → delete them.

### d8. Email confirmation (after section (e) works)

```
node tools/configure_auth.mjs --confirm-email on
```
This is the dashboard's "Confirm email" switch. New accounts must click a link before they can sign in. That is recommended for a public launch: it stops throwaway accounts, each of which would otherwise get a Free SMS quota.

- Turn it on only once custom SMTP works: the built-in mailer cannot reach real users [S10].
- `--confirm-email off` signs people straight in again.
- Test it with a brand-new address.

---

## (e) Free SMTP for auth email

Supabase's built-in mailer refuses "addresses that are not part of the project's team" and sends at most **2 messages per hour** [S10]. Without custom SMTP, real users never receive reset or confirmation emails.

### Resend (recommended)

The free tier is **3,000 emails a month, 100 a day**, 3 domains [S11].

1. Sign up at resend.com → **Domains** → **Add domain** → `your-domain.co.tz`.
2. Resend shows DNS records. Add **exactly** what it shows in Cloudflare → your domain → **DNS** → **Records** [S12]. Typically:
   - **DKIM:** TXT `resend._domainkey` → (long value)
   - **SPF (return path):** MX `send` → `feedback-smtp.<region>.amazonses.com` (priority 10), and TXT `send` → `v=spf1 include:amazonses.com ~all`
   - Domains added after August 2026 may get CNAME records instead [S12]. Set any CNAME to **DNS only** (grey cloud), not proxied.
3. **DMARC** (add once Resend says Verified): TXT `_dmarc` → `v=DMARC1; p=none; rua=mailto:support@your-domain.co.tz`. Keep exactly **one** `_dmarc` record for the domain. After a few clean weeks you can tighten `p=none` to `p=quarantine`.
4. Resend → **API Keys** → create a key with *Sending access* for this domain only.
5. Supabase → **Authentication → Emails → SMTP Settings** → enable custom SMTP:
   - **Sender email:** `no-reply@your-domain.co.tz`
   - **Sender name:** `Tenant Vision`
   - **Host:** `smtp.resend.com`
   - **Port:** `465` (implicit TLS; 587 uses STARTTLS) [S13]
   - **Username:** `resend`
   - **Password:** the API key [S13]

   **UNVERIFIED:** exact dashboard labels.
6. **Rate limit:** once custom SMTP is on, Supabase allows **30 emails per hour** by default. Change it under **Authentication → Rate Limits** (`rate_limit_email_sent`) [S10]. 30/hour is fine for launch, and Resend's free tier caps you at 100/day anyway.

### Brevo (alternative)

- The free tier is **300 emails a day** [S14].
- SMTP host: `smtp-relay.brevo.com`, port **587**. Login is the SMTP login shown on Brevo's *SMTP & API* page (your account email, or a generated `…@smtp-brevo.com` login on newer accounts — **UNVERIFIED**). Password is an SMTP key [S15].
- Authenticate your domain under Senders & Domains and add the DKIM and verification records Brevo gives you, plus the single `_dmarc` record above.

**Test:** send a password reset to an address that is **not** a member of the Supabase project team, e.g. a second Gmail.

---

## (f) support@your-domain → your Gmail (Cloudflare Email Routing)

Email Routing is free [S16].

1. Cloudflare → your domain → **Email** → **Email Routing** → **Get started**.
2. **Destination address:** your Gmail. Cloudflare emails it a verification link; click it.
3. **Custom address:** `support` → action **Send to an email** → your Gmail.
4. Let Cloudflare add its DNS records [S17]:
   - MX `route1/2/3.mx.cloudflare.net`
   - TXT `v=spf1 include:_spf.mx.cloudflare.net ~all`
   - DKIM `cf2024-1._domainkey`

   These sit on the root domain. Resend's sit on `send.`, so they don't conflict [S12]. Keep only one `_dmarc` record.
5. Send a test email to `support@your-domain.co.tz` from another account.

Then put `support@your-domain.co.tz` in `tv-config.js` (section (c), step 5).

---

## (g) Google sign-in for everyone

Google Cloud Console → **Google Auth Platform** (formerly "OAuth consent screen") [S18].

1. **Branding:**
   - App name: Tenant Vision, plus a support email.
   - **App home page:** `https://your-domain.co.tz/`
   - **Privacy policy:** `https://your-domain.co.tz/privacy`
   - **Terms of service:** `https://your-domain.co.tz/terms`
   - **Authorized domains:** `your-domain.co.tz`. Also add `egilvyktiymceducwfzl.supabase.co` if Google asks for the redirect domain (**UNVERIFIED** whether it is required for your setup).
2. **Clients** → your Web client:
   - **Authorized JavaScript origins:** add `https://your-domain.co.tz`.
   - **Authorized redirect URIs:** leave it as `https://egilvyktiymceducwfzl.supabase.co/auth/v1/callback`, character for character. `node tools/configure_auth.mjs --show` prints it.
3. **Data access (scopes):** only `openid`, `…/auth/userinfo.email` and `…/auth/userinfo.profile`.
4. **Audience → Publish app → In production** [S19].
   - With only those basic scopes, no Google verification is needed, there is no test-user list and no 7-day expiry [S19].
   - Verification is needed before Google shows your app's name and logo on the consent screen [S18].
   - Without a Supabase custom domain (a paid add-on), the consent screen names `egilvyktiymceducwfzl.supabase.co`.
5. **Test** with a Google account that was never a test user.

---

## Optional: Cloudflare Turnstile (bot protection on sign-in)

It is off at launch. To switch it on, enable **both halves together**:

1. Cloudflare → **Turnstile** → **Add widget**, with hostname `your-domain.co.tz`. You get a site key and a secret key.
2. **Web:** set `TURNSTILE_SITE_KEY: '<site key>'` in `landing/assets/tv-config.js`. Rebuild and redeploy, bumping `?v=` (see "Updating the site later").
3. **Supabase:** Authentication → Attack Protection → enable CAPTCHA → provider Turnstile → paste the **secret** key. **UNVERIFIED:** the exact menu labels.

What happens if only one half is on:
- Site key without the secret: the widget shows but protects nothing.
- Secret without the site key: every web sign-in and sign-up fails.

**Android warning:** Supabase's captcha applies to every client, so the Android app's sign-in, sign-up and password reset would also need a captcha token. Do not enable it until the Android app supports it.

The CSP already allows `challenges.cloudflare.com`.

---

## (h) Launch-day checklist

Tick each one on the live domain.

**Build and preview**
- [ ] `node tools/build_site.mjs` ends with **Ready**: 0 broken links, no errors.
- [ ] `node tools/serve_web.mjs --dist`: the preview console is clean.

**HTTPS and headers**
- [ ] `https://your-domain.co.tz` shows the padlock, and `http://` redirects to `https://`.
- [ ] `curl.exe -I https://your-domain.co.tz/` shows `content-security-policy`, `strict-transport-security`, `x-frame-options: DENY`, `referrer-policy`, `permissions-policy` and `x-content-type-options: nosniff`.
- [ ] `curl.exe -I https://your-domain.co.tz/dashboard` shows `x-robots-tag: noindex`.
- [ ] `curl.exe -I https://tenant-vision.pages.dev/` shows `x-robots-tag: noindex`.
- [ ] `curl.exe -I "https://your-domain.co.tz/assets/tv.css?v=<APP_VERSION>"` shows `cache-control: public, max-age=604800`.

**Pages and URLs**
- [ ] `https://your-domain.co.tz/a/b/c` shows the styled "We can't find that page" with the logo and styles intact, and `curl.exe -I` reports **404**. The console shows exactly one "Failed to load resource: 404" line, for the page itself. That is expected.
- [ ] `/dashboard.html` redirects to `/dashboard`.
- [ ] `/robots.txt` and `/sitemap.xml` show your domain.

**Accounts and email**
- [ ] Sign up with a brand-new address. If confirmation is on, the email arrives (check spam) and its link works.
- [ ] Password reset to a **non-team** address: the email comes from `no-reply@your-domain.co.tz`, the link opens `/reset-password?token_hash=…`, and the new password works. Also open a second reset link on your phone; it should work there too.
- [ ] Google sign-in with an account that is **not** a test user and not on the Supabase team.

**The app**
- [ ] DevTools console has no red lines on home, login, signup, dashboard, properties, rooms, tenants, payments, settings, plans and sms.
- [ ] Every upgrade button says **Contact us to upgrade** and opens WhatsApp or email. Nothing starts a checkout.
- [ ] One test SMS to your own number arrives. It shows *Delivered* only if `MMOJA_DLR_SECRET` is set.
- [ ] Email to `support@your-domain.co.tz` reaches your Gmail.
- [ ] The Android app still signs in.

**Housekeeping**
- [ ] A fresh backup exists (`node tools/backup_data.mjs`).

---

## (i) Backups — your job on the Free plan

- The Supabase Free plan includes **no backups**. Daily backups start on Pro (kept 7 days) [S20][S21].
- Free projects are **paused after 1 week of inactivity** [S21]. A live app with users stays active, but look at the dashboard weekly.

**Every week:**
```
node tools/backup_data.mjs
```
- It writes `backups/<YYYY-MM-DD>/<table>.json` for every public table, plus `_manifest.json` with row counts.
- It is read-only (GET requests only), with the service key from `SUPABASE_SECRET_KEY`.
- It pages 1,000 rows at a time, ordered by primary key. The table list comes from the migrations.

**Not included:**
- Sign-in accounts (`auth.users`)
- Storage files (house photos, avatars)
- The schema (that is `supabase/migrations/`)

For a full dump, Supabase points Free projects at `supabase db dump` [S20]. Alternatively, run `pg_dump` with the connection string from Project Settings → Database. Both need extra tools, and neither has been set up here.

**Handling the files:**
- `backups/` is gitignored and holds personal data (PDPA, section (m)). Copy it somewhere private, for example a private Google Drive folder.
- Keep roughly the last 8 weeks and delete older ones.
- There is no one-click restore. The JSON can be re-inserted table by table if ever needed.

To automate it: Windows **Task Scheduler** → Create Basic Task → weekly → *Start a program* `node` with arguments `tools/backup_data.mjs`, *Start in* the project folder.

---

## (j) Upgrading a landlord by hand (payments are offline at launch)

After the landlord pays you by M-Pesa, Tigo Pesa, Airtel Money or bank transfer, open Supabase → **SQL Editor**:

```sql
select public.admin_grant_plan('landlord@email', 'pro', 1, 'Paid by M-Pesa ref XYZ');
```

- **Plans:** `basic`, `pro` or `enterprise`.
- **Months:** 1 or more. 12, or a multiple of 12, is filed as yearly.
- It extends from whichever is later: now, or the end of a plan that has not run out yet. Paying early never loses days.
- It files a completed `manual` order at the list price, as your record.
- It works from the SQL editor only. No app or key can call it.

Check a landlord:
```sql
select u.email, p.plan_type, p.subscription_end_date, public.effective_plan(p.id) as using_now
  from public.profiles p join auth.users u on u.id = p.id
 where u.email = 'landlord@email';
```

End a plan early:
```sql
update public.profiles set subscription_end_date = now()
 where id = (select id from auth.users where email = 'landlord@email');
select public.billing_housekeeping();
```

Lapsed plans drop to Free automatically every night at 00:05. Their data stays, but they cannot add beyond the Free limits.

---

## (k) SMS operations (Mmoja, sender ID TENANCY)

- **Credit.** Mmoja is prepaid. Check the balance in the Mmoja portal at least weekly, and set a reminder to top up before it runs out. When credit runs out, messages fail at Mmoja; a queued message is dropped after 24 hours. **UNVERIFIED:** whether Mmoja offers low-balance alerts.
- **Emergency stop** (everything, at once):
  ```sql
  update public.app_settings set value = 'false', updated_at = now() where key = 'sms_enabled';
  ```
  Switch it back with `'true'`.
- **Per-plan quotas.** Defaults per month / per day: Free 30/15, Basic 150/50, Pro 600/200, Enterprise 3000/1000. To change one:
  ```sql
  update public.plans set sms_monthly_quota = 30, sms_daily_cap = 15 where key = 'free';
  ```
  - The monthly count resets on the 1st, Dar es Salaam time.
  - The daily cap is any rolling 24 hours.
  - `-1` means unlimited and `0` means none.
  - A multi-part message counts as one message.
  - Failed and skipped messages don't count.
- **Service-wide cap** (all landlords together, rolling 24 hours, default 3000). Set it to what your Mmoja credit can absorb in a day:
  ```sql
  update public.app_settings set value = '1000', updated_at = now() where key = 'sms_global_daily_cap';
  ```
- **What happened today:**
  ```sql
  select status, count(*) from public.sms_messages
   where queued_at > now() - interval '24 hours' group by status order by 2 desc;
  ```
- **Rules the database enforces:**
  - Tanzanian mobile numbers only (255 6x / 7x).
  - Free plan: standard wording only, no announcements.
  - Blocked messages are recorded as *skipped*, with the reason.
- **`tools/verify_sms.mjs`** is a dry run by default; `--live-send` texts only `TEST_PHONE` (your own number).

---

## (l) Turning online payments on later (when AzamPay live access arrives)

1. **`.env`:**
   - `AZAMPAY_ENV=live`
   - The **live** `AZAMPAY_APP_NAME` (exactly as in the AzamPay portal), `AZAMPAY_CLIENT_ID`, `AZAMPAY_CLIENT_SECRET` and `AZAMPAY_API_KEY`.
   - A **new** random `AZAMPAY_CALLBACK_SECRET` (see d5 for how to generate one).
   - Leave `ALLOW_SANDBOX_GRANTS` empty. Sandbox payments never grant real plans.
2. Run `node tools/deploy_functions.mjs`. It pushes the secrets and redeploys.
3. In the AzamPay portal, register the callback URL **with** the secret:
   `https://egilvyktiymceducwfzl.supabase.co/functions/v1/azampay-callback?k=<AZAMPAY_CALLBACK_SECRET>`
4. In the SQL editor:
   ```sql
   update public.plans set is_purchasable = true where key <> 'free';
   ```
5. In `landing/assets/tv-config.js`, set `PAYMENTS_ENABLED: true`. Bump `APP_VERSION` and every `?v=`, then rebuild and redeploy (see below). Without the bump, browsers keep the old config for up to a week.
6. Make one small real payment yourself. Watch it land with `node tools/watch_payments.mjs --follow`.

Remember that re-running migration 0023 switches purchasing off again; `apply_migrations.mjs` warns you before it does that.

---

## (m) Tanzania Personal Data Protection Act, 2022

Tenant Vision stores names, phone numbers, emails and payment records of landlords and their tenants.

- **The Act** is No. 11 of 2022, in force since 1 May 2023. Section 14(1): "A person shall not collect or process personal data without being registered" with the Personal Data Protection Commission (PDPC) [S22].
- **Registration:**
  - Apply on the portal: <https://dataprotection.pdpc.go.tz/auth/login>. Information is at <https://pdpc.go.tz/services/registration/>.
  - Private firms upload their BRELA and TIN certificates and a data-protection officer letter, among other documents [S23].
  - Registration is valid **5 years**. Renew within the 3 months before it expires [S24].
- **Fees** under the 2023 Collection and Processing Regulations, GN 449C [S24]:

  | Category | Registration (TZS) | Renewal (TZS) |
  |---|---|---|
  | Small (1–49 staff, turnover under TZS 100m) | 100,000 | 50,000 |
  | Medium | 200,000 | 150,000 |
  | Large | 1,000,000 | 500,000 |

- **Cross-border transfer:** the data lives with Supabase, Cloudflare and Resend, outside Tanzania. PDPC's public notice of 28 Aug 2026 says compliance audits check both registration and "permits for cross border personal data transfer" [S25]. Ask PDPC about a transfer permit when you register.
- **Penalties** include fines of TZS 100,000–5,000,000 and/or imprisonment (s.63), and administrative fines of up to TZS 100 million (s.47) [S22].
- **Privacy policy:** once you are registered, add your PDPC registration number and contact details to the privacy page.
- This is not legal advice. Whether you register as controller, processor or both is worth confirming with PDPC or a lawyer.

---

## (n) GitHub: make the repository private, then commit the backend

1. GitHub → the repository → **Settings → General → Danger zone → Change visibility → Private**.
   - Making it private does not erase history. A live Pesapal key was committed in the past (see SUPABASE_SETUP.md). **Rotate it** in the Pesapal dashboard.
2. Most of the backend has never been committed:
   - migrations 0011–0026
   - every edge function in `supabase/functions/`
   - `tools/deploy_functions.mjs` and `tools/_sms_vault.mjs`
   - the verify scripts
   - the new pages and `landing/assets/vendor/`
   - `deploy/`, this file, and `.gitattributes`

   Commit it:
   ```
   git status                      # .env, dist/, backups/ and *.log must NOT appear
   git check-ignore -v .env        # must print a .gitignore rule
   git add .gitattributes .gitignore .env.example DEPLOY.md deploy tools supabase landing lib android test
   git status                      # review the list once more
   git commit -m "Launch: Pages build, migrations 0011-0026, edge functions"
   git push
   ```

`.gitattributes` stores SQL, JS, HTML and CSS with LF line endings on every machine. That keeps migration checksums and CSP hashes identical wherever the repository is checked out.

---

## Updating the site later

1. Edit files in `landing/`.
2. **Changed any CSS or JS?** Bump `APP_VERSION` in `landing/assets/tv-config.js` **and** the matching `?v=` on every `<script>`/`<link>` in the HTML pages. Browsers cache `/assets/*` for a week, and the new `?v=` is what makes them fetch the new file.
3. Rebuild and preview:
   ```
   node tools/build_site.mjs
   node tools/serve_web.mjs --dist --port=8090
   ```
4. Deploy, the same way you did the first time:
   - `npx wrangler pages deploy dist --project-name tenant-vision --branch main`, or
   - drag `dist` into **Create deployment**.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Console: "Refused to execute inline script… Content Security Policy" | `dist/` is stale or was edited by hand. Rebuild — the hashes are computed at build time. |
| Console: blocked `static.cloudflareinsights.com` | Web Analytics got switched on. Turn it off, or allow it in `deploy/_headers.template` (section (a)). |
| The 404 page has no styles | `landing/` was uploaded instead of `dist/`. |
| Google: `redirect_uri_mismatch` | The Google client's redirect URI must be exactly `https://egilvyktiymceducwfzl.supabase.co/auth/v1/callback`. |
| Reset email never arrives | SMTP is not set (built-in mailer: team only, 2/hour), or the rate limit was hit. Check Resend's logs and Authentication → Rate Limits. |
| Sign-in bounces between two addresses | `www` and the bare domain are both serving. Redirect `www` (section (c)). |
| `apply_migrations.mjs` says CHANGED | Someone edited an applied migration. Don't re-apply it. Write a new migration instead. |

---

## Sources (checked 2026-11-14)

- [S1] tznic registrar page → <https://karibu.tz/domains/registrars/> (TCRA; read via the Wayback Machine copy of 2026-09-09, because the live site refused automated access)
- [S2] Electronic and Postal Communications (Domain Name Management) Regulations, GN 940/2020, amended by GN 422/2023 (archived copy; regs 3(1), 3(3), 9(1), 25)
- [S3] <https://www.cloudflare.com/tld-policies/> — supported TLDs (.com/.net/.org/.co listed; .africa/.tz/.co.tz not)
- [S4] <https://developers.cloudflare.com/registrar/faq/>
- [S5] <https://developers.cloudflare.com/pages/get-started/direct-upload/>
- [S6] <https://developers.cloudflare.com/workers/wrangler/commands/pages/>; Wrangler `engines.node` on npm
- [S7] <https://developers.cloudflare.com/pages/how-to/web-analytics/> (opt-in; auto-injected once enabled)
- [S8] <https://developers.cloudflare.com/pages/platform/limits/>, <https://developers.cloudflare.com/pages/configuration/headers/>, <https://developers.cloudflare.com/pages/configuration/serving-pages/> (the `.html` → clean-URL 308 keeps the query string: confirmed by a live test and Cloudflare's asset-server code)
- [S9] <https://developers.cloudflare.com/pages/configuration/preview-deployments/>
- [S10] <https://supabase.com/docs/guides/auth/auth-smtp>
- [S11] <https://resend.com/pricing>
- [S12] <https://resend.com/docs/api-reference/domains/create-domain>
- [S13] <https://resend.com/docs/send-with-smtp>
- [S14] <https://www.brevo.com/pricing/>
- [S15] <https://developers.brevo.com/docs/supabase-smtp-integration>
- [S16] <https://developers.cloudflare.com/email-service/platform/pricing/>
- [S17] <https://developers.cloudflare.com/email-service/configuration/domains/>
- [S18] <https://support.google.com/cloud/answer/15549049>
- [S19] <https://support.google.com/cloud/answer/15549945>
- [S20] <https://supabase.com/docs/guides/platform/backups>
- [S21] <https://supabase.com/pricing>
- [S22] <https://pdpc.go.tz/documents/3/PERSONAL_DATA_PROTECTION_ACT_2022.pdf>
- [S23] <https://pdpc.go.tz/services/registration/>
- [S24] <https://pdpc.go.tz/documents/4/THE_PERSONAL_DATA_PROTECTION_PERSONAL_DATA_COLLECTION_AND_PROCESSING_REGULATIONS_2023.pdf>
- [S25] <https://pdpc.go.tz/documents/35/PUBLIC_NOTICE_-_28082026.pdf>
