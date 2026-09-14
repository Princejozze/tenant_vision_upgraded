/* =========================================================================
   TENANT VISION — Supabase client
   =========================================================================
   Creates the one shared client, `window.TVDB`.

   Must load AFTER the supabase-js UMD bundle and after tv-config.js. Because
   every page loads all three with `defer`, execution order is guaranteed.

   "Remember me" is handled by the storage adapter below rather than by any
   Supabase option: when the box is unticked we keep the session in
   sessionStorage, so closing the tab signs the landlord out. Ticked (the
   default) uses localStorage and the session survives a browser restart.
   ========================================================================= */
(function () {
  'use strict';

  var REMEMBER_FLAG = 'tv.remember';

  function remembering() {
    try {
      return window.localStorage.getItem(REMEMBER_FLAG) !== '0';
    } catch (e) {
      return true;
    }
  }

  /* Picks the store at call time, so a sign-in can change the decision without
     the client having to be rebuilt. Every access is guarded: private windows
     and "block site data" settings make these throw rather than return null. */
  var storage = {
    getItem: function (key) {
      try {
        return window.sessionStorage.getItem(key) || window.localStorage.getItem(key);
      } catch (e) {
        return null;
      }
    },
    setItem: function (key, value) {
      try {
        if (remembering()) {
          window.localStorage.setItem(key, value);
          window.sessionStorage.removeItem(key);
        } else {
          window.sessionStorage.setItem(key, value);
          window.localStorage.removeItem(key);
        }
      } catch (e) {
        /* Session simply won't persist. Sign-in still works for this page. */
      }
    },
    removeItem: function (key) {
      try {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
      } catch (e) {}
    },
  };

  if (typeof window.supabase === 'undefined' || !window.supabase.createClient) {
    console.error(
      '[Tenant Vision] supabase-js did not load. Check the CDN <script> tag ' +
        'sits before this file and that you are online.'
    );
    window.TVDB = null;
    window.TV_DB_ERROR =
      'Could not load the database library. Check your internet connection and reload.';
    return;
  }

  window.TVDB = window.supabase.createClient(
    window.TV_CONFIG.SUPABASE_URL,
    window.TV_CONFIG.SUPABASE_KEY,
    {
      auth: {
        storage: storage,
        storageKey: 'tv.auth',
        persistSession: true,
        autoRefreshToken: true,
        /* Needed so the OAuth return and the password-recovery link can hand
           their tokens to the client from the URL fragment. */
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
      global: {
        headers: { 'x-tv-client': 'web/' + window.TV_CONFIG.APP_VERSION },
      },
    }
  );

  window.TVDB.setRemember = function (yes) {
    try {
      window.localStorage.setItem(REMEMBER_FLAG, yes ? '1' : '0');
    } catch (e) {}
  };
})();
