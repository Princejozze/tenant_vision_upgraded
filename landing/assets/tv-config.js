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
  APP_VERSION: '20260914d',

  /* Where an unauthenticated visitor gets sent. */
  LOGIN_PAGE: 'login.html',
  HOME_PAGE: 'dashboard.html',

  CURRENCY: 'TZS',
  SUPPORT_EMAIL: 'giftj964@gmail.com',
  SUPPORT_WHATSAPP: '255658599929',
};
