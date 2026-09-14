/* =========================================================================
   TENANT VISION — authentication
   =========================================================================
   Real Supabase Auth. This replaces the fake `authenticate()` that used to sit
   inside login.html and ignored the credentials entirely.

     TVAuth.ready              Promise<session|null> — resolves once the stored
                               session has been read. Await this before deciding
                               anything about who is signed in.
     TVAuth.signUp({...})      create an account (+ profile, via a DB trigger)
     TVAuth.signIn(...)        email + password
     TVAuth.signInWithGoogle() OAuth
     TVAuth.signOut()
     TVAuth.sendReset(email)   password-recovery email
     TVAuth.updatePassword(pw) finish recovery, or change from Settings
     TVAuth.requireSession()   route guard for the app pages
     TVAuth.redirectIfAuthed() for login / sign-up pages
     TVAuth.getProfile()       the landlord's row from public.profiles
     TVAuth.updateProfile(p)
     TVAuth.friendly(err)      Supabase error -> a sentence a landlord can act on
   ========================================================================= */
(function () {
  'use strict';

  var db = window.TVDB;
  var cfg = window.TV_CONFIG;

  var _session = null;
  var _profile = null;
  var _listeners = [];

  /* ---------------------------------------------------------------------
     Error translation.
     Ported from _mapAuthError in the legacy lib/src/services/auth_service.dart
     so both clients say the same thing, plus the cases Supabase adds.
     --------------------------------------------------------------------- */
  var MESSAGES = [
    [/invalid login credentials/i, 'That email and password do not match. Check both and try again.'],
    [/email not confirmed/i, 'Your email address has not been confirmed yet. Check your inbox for the confirmation link.'],
    [/user already registered|already been registered/i, 'An account already exists for that email address. Try signing in instead.'],
    [/password should be at least (\d+)/i, 'Your password is too short — use at least $1 characters.'],
    [/weak password/i, 'That password is too easy to guess. Mix in numbers and symbols.'],
    [/unable to validate email|invalid email/i, 'That email address is not valid.'],
    [/for security purposes.*(\d+) seconds/i, 'Too many attempts. Wait $1 seconds and try again.'],
    [/email rate limit|over_email_send_rate_limit/i, 'Too many emails sent just now. Wait a few minutes and try again.'],
    [/signups not allowed|signup is disabled/i, 'New sign-ups are currently disabled for this project.'],
    [/user not found/i, 'No account found for that email address.'],
    [/same password/i, 'That is the password you already have. Choose a different one.'],
    [/provider is not enabled/i, 'Google sign-in is not switched on for this project yet. Use your email and password.'],
    [/network|fetch failed|failed to fetch/i, 'Could not reach the server. Check your internet connection and try again.'],
  ];

  function friendly(err) {
    if (!err) return 'Something went wrong. Please try again.';
    var raw = typeof err === 'string' ? err : err.message || String(err);
    for (var i = 0; i < MESSAGES.length; i++) {
      var m = raw.match(MESSAGES[i][0]);
      if (m) {
        return MESSAGES[i][1].replace(/\$(\d)/g, function (_, n) {
          return m[Number(n)] || '';
        });
      }
    }
    return raw;
  }

  function unavailable() {
    return Promise.reject(
      new Error(window.TV_DB_ERROR || 'The database client is not available.')
    );
  }

  /* ---------------------------------------------------------------------
     Session bootstrap
     --------------------------------------------------------------------- */
  /* Is this page load the return leg of a sign-in redirect?

     Google sends the user back to redirectTo with either `?code=...` (the PKCE
     flow this client uses) or `#access_token=...` (implicit). Either way the
     session does not exist yet at this instant — supabase-js still has to trade
     the code for one over the network. */
  function oauthReturn() {
    try {
      if (new URLSearchParams(window.location.search).get('code')) return 'pkce';
      if (/[#&]access_token=/.test(window.location.hash)) return 'implicit';
    } catch (e) {}
    return null;
  }

  /* Wait for the exchange to land.

     Without this the route guard asks for a session the moment the page loads,
     gets null because the exchange is still in flight, and bounces to
     login.html — throwing away the one-time code. The user is sent back to the
     sign-in screen having just signed in successfully. */
  function waitForSession(timeoutMs) {
    return new Promise(function (resolve) {
      var settled = false;
      var startedAt = Date.now();
      var stop = null;

      function finish(session) {
        if (settled) return;
        settled = true;
        if (stop && stop.data && stop.data.subscription) {
          try { stop.data.subscription.unsubscribe(); } catch (e) {}
        }
        resolve(session || null);
      }

      stop = db.auth.onAuthStateChange(function (_event, session) {
        if (session) finish(session);
      });

      /* Poll as well: the event may have fired before this listener attached. */
      (function poll() {
        if (settled) return;
        db.auth
          .getSession()
          .then(function (res) {
            var session = res && res.data && res.data.session;
            if (session) return finish(session);
            if (Date.now() - startedAt > timeoutMs) return finish(null);
            setTimeout(poll, 250);
          })
          .catch(function () {
            if (Date.now() - startedAt > timeoutMs) return finish(null);
            setTimeout(poll, 250);
          });
      })();
    });
  }

  /* Drop the one-time code from the address bar once it is spent, so a refresh
     does not try to redeem it a second time (which fails). */
  function cleanOAuthUrl() {
    if (!oauthReturn()) return;
    try {
      var url = new URL(window.location.href);
      ['code', 'state', 'error', 'error_code', 'error_description'].forEach(function (k) {
        url.searchParams.delete(k);
      });
      var clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams : '');
      window.history.replaceState(null, '', clean);
    } catch (e) {}
  }

  /* Put a "signing you in" panel up immediately on the return leg, before any
     network work starts. The route guard keeps the body hidden until it knows
     who you are, so without this the tab is blank for the length of the code
     exchange. */
  var signingPanel = null;
  function showSigningIn() {
    if (signingPanel || !document.body) return;
    signingPanel = document.createElement('div');
    signingPanel.className = 'tv-signing';
    signingPanel.setAttribute('role', 'status');
    signingPanel.innerHTML =
      '<img src="assets/logo_wordmark.png" alt="Tenant Vision">' +
      '<span class="ring" aria-hidden="true"></span>' +
      '<p>Signing you in\u2026</p>';
    document.body.appendChild(signingPanel);
  }

  function hideSigningIn() {
    if (!signingPanel) return;
    signingPanel.remove();
    signingPanel = null;
  }

  if (oauthReturn()) {
    if (document.body) showSigningIn();
    else document.addEventListener('DOMContentLoaded', showSigningIn);
  }

  var ready = db
    ? db.auth
        .getSession()
        .then(function (res) {
          return (res && res.data && res.data.session) || null;
        })
        .catch(function () {
          return null;
        })
        .then(function (session) {
          if (session || !oauthReturn()) return session;
          /* Came back from the provider but the exchange has not finished. */
          return waitForSession(15000);
        })
        .then(function (session) {
          _session = session;
          cleanOAuthUrl();
          hideSigningIn();
          return session;
        })
    : Promise.resolve(null);

  if (db) {
    db.auth.onAuthStateChange(function (event, session) {
      _session = session || null;
      if (!session) _profile = null;
      _listeners.forEach(function (fn) {
        try {
          fn(event, session);
        } catch (e) {
          console.error(e);
        }
      });
    });
  }

  function onChange(fn) {
    _listeners.push(fn);
    return function () {
      _listeners = _listeners.filter(function (f) {
        return f !== fn;
      });
    };
  }

  function getSession() {
    return _session;
  }
  function getUser() {
    return _session ? _session.user : null;
  }

  /* ---------------------------------------------------------------------
     Sign up
     The profile row is created by the handle_new_user() trigger in
     supabase/migrations/0002_profiles.sql from this metadata, so there is no
     second client write that could half-fail.

     Returns { session, needsConfirmation }. The project is configured with
     mailer_autoconfirm on, so `session` is normally present and the caller
     goes straight to the dashboard; needsConfirmation covers the case where
     email confirmation gets switched back on.
     --------------------------------------------------------------------- */
  function signUp(opts) {
    if (!db) return unavailable();
    window.TVDB.setRemember(true);

    return db.auth
      .signUp({
        email: String(opts.email || '').trim(),
        password: opts.password,
        options: {
          data: {
            full_name: opts.fullName || '',
            phone: opts.phone || '',
            region: opts.region || '',
            role: opts.role || 'Landlord',
          },
          emailRedirectTo: absolute(cfg.LOGIN_PAGE),
        },
      })
      .then(function (res) {
        if (res.error) throw res.error;
        var session = res.data && res.data.session;
        _session = session || null;
        return { session: session || null, needsConfirmation: !session };
      });
  }

  /* ---------------------------------------------------------------------
     Sign in
     --------------------------------------------------------------------- */
  function signIn(email, password, remember) {
    if (!db) return unavailable();
    window.TVDB.setRemember(remember !== false);

    return db.auth
      .signInWithPassword({ email: String(email || '').trim(), password: password })
      .then(function (res) {
        if (res.error) throw res.error;
        _session = res.data.session;
        return res.data.session;
      });
  }

  /* Which providers this project actually has switched on.
     Cached — it is a small public endpoint, but there is no reason to ask twice. */
  var _settings = null;
  function authSettings() {
    if (_settings) return _settings;
    _settings = fetch(cfg.SUPABASE_URL + '/auth/v1/settings', {
      headers: { apikey: cfg.SUPABASE_KEY },
    })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; });
    return _settings;
  }

  function providerEnabled(name) {
    return authSettings().then(function (s) {
      return !!(s && s.external && s.external[name]);
    });
  }

  /* Sign in with Google.

     The check before the call is the whole point. signInWithOAuth does NOT
     reject when a provider is disabled — it navigates the browser straight to
     Supabase's /authorize endpoint, which answers

         {"code":400,"error_code":"validation_failed",
          "msg":"Unsupported provider: provider is not enabled"}

     as the page body. By then this tab is gone, so the .catch() here can never
     run and the landlord is left staring at raw JSON. Asking /auth/v1/settings
     first means we can fail in the page, where the error belongs. */
  function signInWithGoogle() {
    if (!db) return unavailable();

    return providerEnabled('google').then(function (enabled) {
      if (!enabled) {
        var err = new Error(
          'Google sign-in is not switched on for this project yet. ' +
          'Use your email and password.'
        );
        err.code = 'provider_disabled';
        throw err;
      }
      return db.auth
        .signInWithOAuth({
          provider: 'google',
          options: { redirectTo: absolute(cfg.HOME_PAGE) },
        })
        .then(function (res) {
          if (res.error) throw res.error;
          return res.data;
        });
    });
  }

  function signOut() {
    if (!db) return Promise.resolve();
    return db.auth.signOut().then(function () {
      _session = null;
      _profile = null;
      window.location.href = cfg.LOGIN_PAGE;
    });
  }

  /* ---------------------------------------------------------------------
     Password recovery
     --------------------------------------------------------------------- */
  function sendReset(email) {
    if (!db) return unavailable();
    return db.auth
      .resetPasswordForEmail(String(email || '').trim(), {
        redirectTo: absolute('reset-password.html'),
      })
      .then(function (res) {
        if (res.error) throw res.error;
        return true;
      });
  }

  function updatePassword(newPassword) {
    if (!db) return unavailable();
    return db.auth.updateUser({ password: newPassword }).then(function (res) {
      if (res.error) throw res.error;
      return res.data.user;
    });
  }

  function updateEmail(newEmail) {
    if (!db) return unavailable();
    return db.auth.updateUser({ email: String(newEmail || '').trim() }).then(function (res) {
      if (res.error) throw res.error;
      return res.data.user;
    });
  }

  /* ---------------------------------------------------------------------
     Profile (public.profiles)
     --------------------------------------------------------------------- */
  function getProfile(force) {
    if (!db) return Promise.resolve(null);
    if (_profile && !force) return Promise.resolve(_profile);

    return ready.then(function () {
      if (!_session) return null;
      return db
        .from('profiles')
        .select('*')
        .eq('id', _session.user.id)
        .maybeSingle()
        .then(function (res) {
          if (res.error) throw res.error;
          _profile = res.data;
          return _profile;
        });
    });
  }

  function updateProfile(patch) {
    if (!db || !_session) return unavailable();
    return db
      .from('profiles')
      .update(patch)
      .eq('id', _session.user.id)
      .select()
      .single()
      .then(function (res) {
        if (res.error) throw res.error;
        _profile = res.data;
        return _profile;
      });
  }

  /* ---------------------------------------------------------------------
     Route guards
     --------------------------------------------------------------------- */
  function absolute(page) {
    return new URL(page, window.location.href).href;
  }

  /* Supabase reports OAuth and recovery failures by redirecting BACK to the app
     with error params — in the query string for the PKCE flow, in the hash
     fragment for the implicit one. Read both. */
  function urlError() {
    var found = {};
    function absorb(source) {
      new URLSearchParams(source).forEach(function (v, k) { found[k] = v; });
    }
    absorb(window.location.search.replace(/^\?/, ''));
    absorb(window.location.hash.replace(/^#/, ''));

    if (!found.error && !found.error_code && !found.error_description) return null;
    return found;
  }

  /* Send the visitor to the dedicated error page, carrying enough detail for it
     to explain itself and for support to act on. */
  function toErrorPage(detail) {
    var qs = new URLSearchParams();
    ['error', 'error_code', 'error_description', 'msg', 'code'].forEach(function (k) {
      if (detail && detail[k]) qs.set(k, detail[k]);
    });
    qs.set('from', window.location.pathname.split('/').pop() || 'index.html');
    window.location.replace('error.html?' + qs.toString());
  }

  function reveal() {
    document.documentElement.classList.remove('tv-gate');
  }

  /** App pages call this. No session -> bounce to login, remembering where. */
  function requireSession() {
    return ready.then(function (session) {
      /* An OAuth attempt that FAILED lands back here with error params and no
         session. Bouncing to login would discard the reason, so show it. A
         successful return is already handled: `ready` above waits for the code
         exchange before resolving, so by here `session` is populated. */
      var failed = urlError();
      if (failed && !session) {
        toErrorPage(failed);
        return new Promise(function () {});
      }

      if (session) {
        reveal();
        return session;
      }
      var here = window.location.pathname.split('/').pop() + window.location.search;
      window.location.replace(cfg.LOGIN_PAGE + '?next=' + encodeURIComponent(here));
      /* Never resolves — the page is navigating away. */
      return new Promise(function () {});
    });
  }

  /** login / sign-up pages call this: already signed in -> go to the app. */
  function redirectIfAuthed() {
    return ready.then(function (session) {
      if (!session) return null;
      window.location.replace(nextTarget());
      return session;
    });
  }

  /** Honour ?next=, but only for same-origin relative pages. */
  function nextTarget() {
    var next = new URLSearchParams(window.location.search).get('next');
    if (next && /^[\w.-]+\.html(\?.*)?$/.test(next)) return next;
    return cfg.HOME_PAGE;
  }

  window.TVAuth = {
    ready: ready,
    onChange: onChange,
    getSession: getSession,
    getUser: getUser,
    signUp: signUp,
    signIn: signIn,
    signInWithGoogle: signInWithGoogle,
    signOut: signOut,
    sendReset: sendReset,
    updatePassword: updatePassword,
    updateEmail: updateEmail,
    getProfile: getProfile,
    updateProfile: updateProfile,
    requireSession: requireSession,
    redirectIfAuthed: redirectIfAuthed,
    nextTarget: nextTarget,
    friendly: friendly,
    reveal: reveal,
    authSettings: authSettings,
    providerEnabled: providerEnabled,
    urlError: urlError,
    toErrorPage: toErrorPage,
    oauthReturn: oauthReturn,
  };
})();
