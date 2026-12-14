/* =========================================================================
   TENANT VISION — client configuration
   =========================================================================
   The key below is the PUBLISHABLE key. It is meant to be public: it
   identifies the project, it does not grant access. Every table is protected
   by Row Level Security (supabase/migrations/0004_rls.sql), so on its own this
   key can read and write exactly nothing — `node tools/verify_supabase_link.mjs`
   asserts that.

   Never put SUPABASE_SECRET_KEY or SUPABASE_ACCESS_TOKEN in this file, or in
   anything else under landing/. Those live in .env and are used only by the
   scripts in tools/.
   ========================================================================= */
window.TV_CONFIG = {
  SUPABASE_URL: 'https://egilvyktiymceducwfzl.supabase.co',
  SUPABASE_KEY: 'sb_publishable_MPwIWmkX2JWX1dMd-hwP1g_SaA46zEs',

  /* Bump alongside the ?v= cache-buster on the asset links. */
  APP_VERSION: '20261114a',

  /* Where an unauthenticated visitor gets sent. */
  LOGIN_PAGE: 'login.html',
  HOME_PAGE: 'dashboard.html',

  CURRENCY: 'TZS',

  /* The ONLY place contact details live — the marketing page's #contact
     section, the error page and every "Contact us to upgrade" button read
     these two values.
     Before launch: SUPPORT_EMAIL should become a mailbox on the product's own
     domain (e.g. support@<your-domain>) and SUPPORT_WHATSAPP a WhatsApp
     Business number, international format, digits only (255…). */
  SUPPORT_EMAIL: 'giftj964@gmail.com',
  SUPPORT_WHATSAPP: '255658599929',

  /* Online payments. While false nothing in the web app starts a checkout:
     paid plans are granted by hand after an offline payment, and every
     upgrade button becomes "Contact us to upgrade" (WhatsApp, with a mailto:
     fallback). The checkout code stays in place for the day this flips. */
  PAYMENTS_ENABLED: false,

  /* Optional Cloudflare Turnstile site key (public). Empty = no captcha.
     When set, sign-in, sign-up and the password-reset request load the widget
     and pass its token to Supabase Auth — switch on "Captcha protection" with
     the matching SECRET key in the Supabase dashboard at the same time. */
  TURNSTILE_SITE_KEY: '',
};

/* =========================================================================
   PLANS — one definition, used everywhere.

   These limits used to live as a `var PLANS` inside pages/settings.js while the
   same prices were typed by hand into the marketing page. Two copies of a price
   list is one copy too many: the plans page, the settings card and the pricing
   section on index.html now all read this.

   `properties: -1` and `rooms: -1` mean unlimited.

   `sms_monthly` is DISPLAY ONLY. The allowance that is actually enforced lives
   in public.plans.sms_monthly_quota (migration 0024), next to a daily cap.

   `features` lists only what a plan really includes beyond its limits — the
   property / room / SMS figures are rendered from the numbers above, so they
   are not repeated here. Every plan has the same core tools (rent ledger,
   receipts, overdue list, utilities, reports); the paid plans add room to grow
   and your own SMS wording.

   ORDER MATTERS — the plans page prints them in this order, cheapest first,
   and compares a landlord's current plan by index to decide what counts as an
   upgrade.
   ========================================================================= */
window.TV_PLANS = [
  {
    key: 'free',
    name: 'Free',
    price: 0,
    price_yearly: 0,
    properties: 1,
    rooms: 5,
    sms_monthly: 30,
    tagline: 'One property, to see if it fits',
    features: [
      'Rent ledger with numbered receipts',
      'Overdue list, utilities and reports',
      'SMS reminders in the standard wording',
    ],
  },
  {
    key: 'basic',
    name: 'Basic',
    price: 10000,
    price_yearly: 100000,
    properties: 3,
    rooms: 15,
    sms_monthly: 150,
    tagline: 'A handful of houses',
    features: [
      'Everything in Free',
      'Your own SMS wording',
      'SMS announcements to tenants',
    ],
  },
  {
    key: 'pro',
    name: 'Pro',
    price: 25000,
    price_yearly: 250000,
    properties: 10,
    rooms: 60,
    sms_monthly: 600,
    tagline: 'A portfolio you manage full time',
    features: ['Everything in Basic'],
    featured: true,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    price: 50000,
    price_yearly: 500000,
    properties: -1,
    rooms: -1,
    sms_monthly: 3000,
    tagline: 'No ceiling',
    features: ['Everything in Pro'],
  },
];
