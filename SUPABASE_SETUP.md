# Supabase setup — what you do, once

Your project: **`egilvyktiymceducwfzl`** → `https://egilvyktiymceducwfzl.supabase.co`

There are three tasks. **Task A is the important one** — it is what lets me run
migrations, close the security hole, and verify everything myself instead of
handing you SQL to paste. Tasks B and C are optional extras.

Everything goes into `upgraded tenant app/.env`, which is now gitignored.

---

## Task A — Personal Access Token (required)

This is a token for *your Supabase account*, not for the project. It lets a
script run SQL and change project settings through the Supabase Management API.

1. Open <https://supabase.com/dashboard/account/tokens>
2. Click **Generate new token**
3. Name it `claude-code-tenant-vision`
4. Copy the value — it starts with `sbp_` and **is shown only once**
5. Open `upgraded tenant app/.env` and set:

   ```
   SUPABASE_ACCESS_TOKEN=sbp_your_token_here
   SUPABASE_PROJECT_REF=egilvyktiymceducwfzl
   ```

That's it. With this I can then do, without any further dashboard work from you:

- apply the SQL migrations in `supabase/migrations/` (schema, RLS policies, the
  `profiles` table and its sign-up trigger)
- turn **off** email confirmation, so sign-up signs the user straight in
- set the Site URL and redirect allow-list for local development
- enable Google as a provider once Task C is done
- verify afterwards that the anon key can no longer read anybody's data

### Also grab the secret key (recommended)

Lets me seed demo data and *prove* the lockdown worked — the anon key should see
nothing while the secret key still sees the rows.

1. Dashboard → **Project Settings → API Keys**
2. Either copy the existing `service_role` key, or click **Create new secret key**
   and copy the `sb_secret_…` value
3. Set in `.env`:

   ```
   SUPABASE_SECRET_KEY=your_secret_key_here
   ```

> ### Why this matters right now
> I checked your project directly. **All five tables answer HTTP 200 to the
> public anon key** — the key that is printed in the web page source and packed
> into the APK. Right now anyone who opens the page can read, edit and delete
> every landlord's properties, tenants and payment records. Adding a login
> screen on top of that changes nothing until Row Level Security is switched on.
> Task A is what lets me fix it.

> ### Keep these two secret
> The access token and the secret key both grant full access. They live only in
> `.env`, are used only by scripts in `tools/`, and never appear in `landing/`
> or in the Android build. Only `SUPABASE_PUBLISHABLE_KEY` reaches a client.
> If either ever leaks, revoke it on the same dashboard page and issue a new one.

---

## Task B — Email confirmation

Nothing for you to do. You chose "sign-up signs the user straight in", and I can
set that myself via the Management API once Task A is done (it flips
`mailer_autoconfirm` to `true`).

If you would rather click it yourself: Dashboard → **Authentication → Sign In /
Providers → Email** → untick **Confirm email** → Save.

Either way the sign-up page also handles the confirmation case, so if you switch
it back on later the app shows a "check your inbox" screen instead of breaking.

---

## Task C — Google sign-in (optional)

The login page has a "Continue with Google" button. Google is **not currently
enabled** on your project, so the button cannot work until you create OAuth
credentials. This part genuinely needs you — it happens in Google Cloud, not
Supabase.

### C1. Create the Google OAuth consent screen

1. Go to <https://console.cloud.google.com> and create a project (or pick one)
2. **APIs & Services → OAuth consent screen**
3. User type: **External** → Create
4. Fill in:
   - App name: `Tenant Vision`
   - User support email: `giftj964@gmail.com`
   - Developer contact email: `giftj964@gmail.com`
5. Save and continue through Scopes (defaults are fine) and Test users
6. While the app is in **Testing** mode only accounts you add under **Test
   users** can sign in. Click **Publish app** when you want it open to everyone.

### C2. Create the Web client

1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**
2. Application type: **Web application**
3. Name: `Tenant Vision Web`
4. Under **Authorised redirect URIs**, add exactly:

   ```
   https://egilvyktiymceducwfzl.supabase.co/auth/v1/callback
   ```

5. Create, then copy the **Client ID** and **Client secret** into `.env`:

   ```
   GOOGLE_OAUTH_CLIENT_ID=xxxxx.apps.googleusercontent.com
   GOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-xxxxx
   ```

I then enable the provider in Supabase for you using the access token from
Task A. (Manual equivalent, if you prefer: Dashboard → **Authentication → Sign
In / Providers → Google** → enable, paste both values, Save.)

### C3. Android client (only needed for Google sign-in inside the APK)

The web button works with C2 alone. For the Android app as well:

1. Get your signing fingerprint:

   ```
   cd android && ./gradlew signingReport
   ```

   Copy the **SHA1** from the `debug` variant (and later, the release one).
2. **Credentials → Create Credentials → OAuth client ID → Android**
3. Package name: the `applicationId` from `android/app/build.gradle.kts`
4. Paste the SHA-1 → Create

No secret is issued for Android clients; the web client secret above is the one
Supabase needs.

---

## When you're done

Tell me, and I'll run:

```
node tools/apply_migrations.mjs     # schema + RLS + profiles trigger
node tools/configure_auth.mjs       # autoconfirm, site URL, Google
node tools/verify_supabase_link.mjs # proves the anon key is now locked out
```

If you only finish Task A, everything still works — you just won't have the
Google button, and I'll leave it wired but showing a clear message.

---

## One thing I am deliberately not carrying over

The old app's subscription flow hard-codes a **live Pesapal consumer key** in
`lib/src/screens/subscription_screen.dart`, and its payment-notification handler
(`functions/index.js` → `pesapalIpn`) activates a paid subscription straight from
an unauthenticated POST body, without ever asking Pesapal whether the payment
really happened. Anyone who knew the URL could grant themselves a paid plan.

I have not ported that. Doing it safely needs a Supabase Edge Function that holds
the key server-side and re-checks each notification with Pesapal's
`GetTransactionStatus`. The plan fields are already in the database schema so it
can be added cleanly later. **Separately: that key is live and is in your git
history — you should rotate it in the Pesapal dashboard.**
