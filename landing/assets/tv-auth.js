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
     TVAuth.urlErrorMessage(e) error params from a redirect -> a FIXED sentence
                               (never echoes text taken from the URL)
     TVAuth.urlAuthError()     why a token_hash / ?code= link failed, or null
     TVAuth.passwordProblem(p) the one password rule, shared by sign-up + reset
     TVAuth.normalisePhone(p)  Tanzanian mobile -> '+255XXXXXXXXX' ('' / null)
     TVAuth.captcha.mount(el)  optional Cloudflare Turnstile (TURNSTILE_SITE_KEY)
   ========================================================================= */
(function () {
  'use strict';

  var db = window.TVDB;
  var cfg = window.TV_CONFIG || {};

  var _session = null;
  var _profile = null;
  var _listeners = [];
  /* Set when a link in the address bar (a recovery token_hash, or a PKCE
     ?code= that could not be exchanged) failed to produce a session. */
  var _urlAuthError = null;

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
    [/weak password|known to be weak|pwned/i, 'That password is too easy to guess. Choose a longer or less common one.'],
    [/unable to validate email|invalid email|email address .* is invalid/i, 'That email address is not valid.'],
    [/for security purposes.*?(\d+) seconds/i, 'Too many attempts. Wait $1 seconds and try again.'],
    [/email rate limit|over_email_send_rate_limit/i, 'Too many emails sent just now. Wait a few minutes and try again.'],
    [/rate limit|too many requests/i, 'Too many attempts just now. Wait a few minutes and try again.'],
    [/signups not allowed|signup is disabled/i, 'New sign-ups are currently closed. Contact us if you need an account.'],
    [/user not found/i, 'No account found for that email address.'],
    [/same password|different from the old password/i, 'That is the password you already have. Choose a different one.'],
    [/captcha/i, 'The security check did not pass. Wait a moment, then try again.'],
    [/(link|token).*(invalid|expired)|(invalid|expired).*(link|token)|otp_expired/i, 'This link is invalid or has expired. Request a new one.'],
    [/provider is not enabled|unsupported provider/i, 'Google sign-in is not available yet. Use your email and password.'],
    [/network|fetch failed|failed to fetch|load failed/i, 'Could not reach the server. Check your internet connection and try again.'],
  ];

  function friendly(err) {
    if (!err) return 'Something went wrong. Please try again.';
    var raw = typeof err === 'string' ? err : err.message || String(err);
    /* New SQL / edge-function errors read '<CODE>: <sentence>'. The sentence
       is written for people; the code is for the program. */
    raw = raw.replace(/^[A-Z][A-Z_]+:\s+/, '');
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

  /* Error params that arrive IN THE ADDRESS BAR (an OAuth or email-link
     redirect) are attacker-controllable: anyone can send a landlord a link to
     login.html?error_description=Your+account+is+locked,+call+… . So they are
     only ever mapped onto sentences written here — never shown as-is. */
  var URL_CODES = {
    access_denied: 'Sign-in was cancelled before it finished. Nothing changed — try again when you are ready.',
    otp_expired: 'That link has expired or has already been used. Request a new one.',
    flow_state_expired: 'That sign-in took too long and expired. Please start again.',
    flow_state_not_found: 'That sign-in could not be finished in this browser. Please start again.',
    bad_code_verifier: 'That link has to be opened in the browser where you asked for it. Request a new one.',
    provider_disabled: 'Google sign-in is not available yet. Use your email and password.',
    email_not_confirmed: 'Your email address has not been confirmed yet. Check your inbox for the confirmation link.',
    user_banned: 'This account cannot sign in right now. Contact us if you think that is a mistake.',
    signup_disabled: 'New sign-ups are currently closed. Contact us if you need an account.',
    over_request_rate_limit: 'Too many attempts just now. Wait a few minutes and try again.',
    server_error: 'The sign-in service had a problem. Wait a minute and try again.',
    temporarily_unavailable: 'The sign-in service had a problem. Wait a minute and try again.',
  };

  function urlErrorMessage(found) {
    found = found || {};
    var keys = [found.error_code, found.error];
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] && Object.prototype.hasOwnProperty.call(URL_CODES, keys[i])) {
        return URL_CODES[keys[i]];
      }
    }
    /* The description is only MATCHED against known phrases, never echoed. */
    var desc = String(found.error_description || found.msg || '');
    if (/provider is not enabled|unsupported provider/i.test(desc)) return URL_CODES.provider_disabled;
    if (/expired|invalid/i.test(desc)) return URL_CODES.otp_expired;
    return 'Sign-in did not complete. Please try again.';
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

  /* Is this page load an email link in the token-hash form?

       reset-password.html?token_hash=…&type=recovery

     The default recovery link uses PKCE: the code in it can only be redeemed
     by the browser that ASKED for the reset, because only that browser holds
     the code verifier. Open the email on your phone after asking on a laptop
     and it fails. The token-hash form is verified by the server alone
     (verifyOtp), so it works on any device. It is also only spent by the
     POST that verifyOtp makes, not by an email scanner prefetching the link.
     The Supabase "Reset password" email template must point here:
       {{ .SiteURL }}/reset-password.html?token_hash={{ .TokenHash }}&type=recovery */
  var OTP_TYPES = ['recovery', 'signup', 'invite', 'magiclink', 'email', 'email_change'];

  function otpReturn() {
    try {
      var q = new URLSearchParams(window.location.search);
      var tokenHash = q.get('token_hash');
      var type = q.get('type');
      if (tokenHash && OTP_TYPES.indexOf(type) !== -1) {
        return { token_hash: tokenHash, type: type };
      }
    } catch (e) {}
    return null;
  }

  /* Drop the one-time code / token from the address bar once it is spent, so
     a refresh does not try to redeem it a second time (which fails), and so
     it never ends up in a bookmark or a screenshot. */
  function cleanOAuthUrl() {
    var otp = otpReturn();
    if (!oauthReturn() && !otp) return;
    try {
      var url = new URL(window.location.href);
      ['code', 'state', 'error', 'error_code', 'error_description'].forEach(function (k) {
        url.searchParams.delete(k);
      });
      if (otp) {
        url.searchParams.delete('token_hash');
        url.searchParams.delete('type');
      }
      var clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams : '');
      window.history.replaceState(null, '', clean);
    } catch (e) {}
  }

  /* supabase-js reads the stored session — and redeems any ?code= in the URL —
     in initialize(), which runs on its own when the client is created and is
     safe to call again: it hands back the same result, including the error if
     the code could not be exchanged. */
  function initialised() {
    try {
      if (typeof db.auth.initialize === 'function') {
        return Promise.resolve(db.auth.initialize()).then(
          function (res) { return (res && res.error) || null; },
          function (err) { return err || null; }
        );
      }
    } catch (e) {}
    return Promise.resolve(null);
  }

  /* supabase-js keeps the PKCE verifier under '<storageKey>-code-verifier' in
     whichever store tv-supabase.js picked (local or session storage). */
  function hasCodeVerifier() {
    var key = ((db.auth && db.auth.storageKey) || 'tv.auth') + '-code-verifier';
    try { if (window.localStorage.getItem(key)) return true; } catch (e) {}
    try { if (window.sessionStorage.getItem(key)) return true; } catch (e) {}
    return false;
  }

  function currentSession() {
    return db.auth
      .getSession()
      .then(function (res) {
        return (res && res.data && res.data.session) || null;
      })
      .catch(function () {
        return null;
      });
  }

  /* Trade a token_hash for a session. Any session already stored is left
     alone when this fails, but the page is told no session came from the
     link — a reset page must not offer to change the password of whoever
     happened to be signed in on this browser. */
  function verifyFromUrl(otp) {
    return db.auth
      .verifyOtp({ token_hash: otp.token_hash, type: otp.type })
      .then(function (res) {
        if (res && res.error) throw res.error;
        var session = res && res.data && res.data.session;
        if (!session) throw new Error('This link is invalid or has expired.');
        return session;
      })
      .catch(function (err) {
        _urlAuthError = err || new Error('This link is invalid or has expired.');
        return null;
      });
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
      '<img src="assets/img/logo_wordmark-64.png" alt="Tenant Vision">' +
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
    ? initialised()
        .then(function (initError) {
          var otp = otpReturn();
          /* Wait for initialize() first even here: it may still be loading
             (or refreshing) a stored session, and finishing that after
             verifyOtp had saved the new one could overwrite it. */
          if (otp) return verifyFromUrl(otp);

          return currentSession().then(function (session) {
            if (session || !oauthReturn()) return session;
            /* The ?code= could not be exchanged (expired, already used, or
               opened in a different browser from the one that asked for it).
               No session is coming, so say so now instead of polling. */
            if (initError) {
              _urlAuthError = initError;
              return null;
            }
            /* A ?code= with no code verifier in this browser can never be
               exchanged — the classic "opened the reset email on my phone". */
            if (oauthReturn() === 'pkce' && !hasCodeVerifier()) {
              _urlAuthError = { code: 'bad_code_verifier',
                message: 'This link has to be opened in the browser where it was requested.' };
              return null;
            }
            /* Came back from the provider but the exchange has not finished. */
            return waitForSession(15000);
          });
        })
        .catch(function () {
          return null;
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

    var options = {
      data: {
        full_name: opts.fullName || '',
        phone: opts.phone || '',
        region: opts.region || '',
        role: opts.role || 'Landlord',
        /* Evidence of the tick-box: when the Terms and Privacy Policy were
           accepted. Stored in auth.users.raw_user_meta_data only. */
        terms_accepted_at: opts.termsAccepted ? new Date().toISOString() : null,
      },
      emailRedirectTo: absolute(cfg.LOGIN_PAGE),
    };
    if (opts.captchaToken) options.captchaToken = opts.captchaToken;

    return db.auth
      .signUp({
        email: String(opts.email || '').trim(),
        password: opts.password,
        options: options,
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
  function signIn(email, password, remember, captchaToken) {
    if (!db) return unavailable();
    window.TVDB.setRemember(remember !== false);

    var creds = { email: String(email || '').trim(), password: password };
    if (captchaToken) creds.options = { captchaToken: captchaToken };

    return db.auth
      .signInWithPassword(creds)
      .then(function (res) {
        if (res.error) throw res.error;
        _session = res.data.session;
        return res.data.session;
      });
  }

  /* ---------------------------------------------------------------------
     The password rule — one definition for sign-up and reset, and the hint
     under the field says exactly this, nothing more:
       at least 8 characters (Supabase enforces 8 too: tools/configure_auth.mjs),
       not only digits (a phone number or a date is the first thing tried),
       not one character repeated, not on the short list of the most common.
     The strength meter is guidance on top; it never blocks a password this
     rule accepts.
     --------------------------------------------------------------------- */
  var PASSWORD_HINT = 'Use at least 8 characters, and not only numbers.';
  var COMMON_PASSWORDS = [
    'password', 'password1', 'password123', 'passw0rd', 'qwertyui', 'qwerty123',
    'qwertyuiop', 'abcdefgh', 'abcd1234', 'abc12345', 'iloveyou', 'sunshine',
    'football', 'welcome1', 'letmein1', 'admin123', 'tanzania', 'tanzania1',
    'tenantvision', 'baraka123', 'mungu123',
  ];

  function passwordProblem(pw, email) {
    pw = String(pw || '');
    if (!pw) return 'Choose a password.';
    if (pw.length < 8) return 'Use at least 8 characters.';
    if (/^\d+$/.test(pw)) return 'Use letters as well as numbers — a number-only password is easy to guess.';
    if (/^(.)\1+$/.test(pw)) return 'That password is too easy to guess. Choose another.';
    if (COMMON_PASSWORDS.indexOf(pw.toLowerCase()) !== -1) {
      return 'That password is one of the most common. Choose another.';
    }
    var local = String(email || '').split('@')[0].toLowerCase();
    if (local.length >= 4 && pw.toLowerCase() === local) {
      return 'Do not use your email address as your password.';
    }
    return null;
  }

  /* 0 weak · 1 fair · 2 good · 3 strong — anything passwordProblem() accepts
     is at least "fair", so the meter and the rule never disagree. */
  function passwordScore(pw) {
    pw = String(pw || '');
    if (!pw) return -1;
    if (passwordProblem(pw)) return 0;
    var score = 0;
    if (pw.length >= 12) score++;
    if (pw.length >= 16) score++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
    if (/\d/.test(pw) && /\D/.test(pw)) score++;
    if (/[^\w\s]/.test(pw)) score++;
    return Math.max(1, Math.min(3, score));
  }

  /* ---------------------------------------------------------------------
     Tanzanian mobile numbers.
     Accepts 0712 345 678, 712345678, 255712345678, +255 712 345 678,
     00255…, and the common slip +255 0712… — and stores one form:
     '+255712345678'. Mobile numbers are 9 digits after 255, starting 6 or 7.
     Returns '' for an empty input and null for something that is not one.
     --------------------------------------------------------------------- */
  function normalisePhone(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (/[^\d\s+().-]/.test(s)) return null;
    var d = s.replace(/\D/g, '');
    if (/^00255/.test(d)) d = d.slice(2);
    if (/^2550\d{9}$/.test(d)) d = '255' + d.slice(4);
    if (/^255\d{9}$/.test(d)) d = d.slice(3);
    else if (/^0\d{9}$/.test(d)) d = d.slice(1);
    return /^[67]\d{8}$/.test(d) ? '+255' + d : null;
  }

  /* ---------------------------------------------------------------------
     Optional captcha — Cloudflare Turnstile.
     Off unless TV_CONFIG.TURNSTILE_SITE_KEY is set; then sign-in, sign-up and
     the reset request render a widget and send its token to Supabase Auth.

       var cap = TVAuth.captcha.mount(document.getElementById('captchaBox'), 'login');
       cap.token().then(function (t) { … signIn(email, pw, remember, t) … })
       cap.reset();   // after every attempt — a token is good for one use

     If the Turnstile script cannot load at all (offline, blocked), token()
     resolves null and the request goes ahead: Supabase is the one that
     decides, and its refusal is translated by friendly().
     --------------------------------------------------------------------- */
  var captcha = (function () {
    var SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    var loading = null;

    function siteKey() {
      return String(cfg.TURNSTILE_SITE_KEY || '').trim();
    }

    function load() {
      if (loading) return loading;
      loading = new Promise(function (resolve, reject) {
        if (window.turnstile) return resolve(window.turnstile);
        var s = document.createElement('script');
        s.src = SCRIPT;
        s.async = true;
        s.onload = function () {
          if (window.turnstile) resolve(window.turnstile);
          else reject(new Error('turnstile unavailable'));
        };
        s.onerror = function () { reject(new Error('turnstile unavailable')); };
        document.head.appendChild(s);
      });
      return loading;
    }

    var OFF = {
      enabled: false,
      token: function () { return Promise.resolve(null); },
      reset: function () {},
    };

    function mount(el, action) {
      if (!siteKey() || !el) return OFF;

      var widgetId = null;
      var current = null;
      var failed = false;
      var waiters = [];

      function settle(token) {
        current = token || null;
        if (!current) return;
        var list = waiters;
        waiters = [];
        list.forEach(function (w) { w(current); });
      }

      el.hidden = false;
      load()
        .then(function (ts) {
          widgetId = ts.render(el, {
            sitekey: siteKey(),
            action: action || 'auth',
            theme: 'light',
            size: 'flexible',
            callback: settle,
            'expired-callback': function () { current = null; },
            'error-callback': function () { current = null; },
          });
        })
        .catch(function () {
          failed = true;
          el.hidden = true;
          var list = waiters;
          waiters = [];
          list.forEach(function (w) { w(null); });
        });

      return {
        enabled: true,
        token: function () {
          if (current) return Promise.resolve(current);
          if (failed) return Promise.resolve(null);
          return new Promise(function (resolve, reject) {
            var timer = setTimeout(function () {
              waiters = waiters.filter(function (w) { return w !== done; });
              reject(new Error('Complete the security check above, then try again.'));
            }, 12000);
            function done(token) {
              clearTimeout(timer);
              resolve(token);
            }
            waiters.push(done);
          });
        },
        reset: function () {
          current = null;
          try {
            if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
          } catch (e) {}
        },
      };
    }

    return { mount: mount, enabled: function () { return !!siteKey(); } };
  })();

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
  /* redirectTo still matters with the token-hash email template: it becomes
     {{ .RedirectTo }} and keeps the old {{ .ConfirmationURL }} form working
     as a fallback (same browser only — see otpReturn above). */
  function sendReset(email, captchaToken) {
    if (!db) return unavailable();
    var opts = { redirectTo: absolute('reset-password.html') };
    if (captchaToken) opts.captchaToken = captchaToken;
    return db.auth
      .resetPasswordForEmail(String(email || '').trim(), opts)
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

  /** Honour ?next=, but only for a page of THIS site.

      Both spellings are accepted, because the host (Cloudflare Pages) serves
      /dashboard for dashboard.html and requireSession() records whichever the
      visitor was on:   dashboard   dashboard.html   tenants?house=…
      What is accepted is still a bare page name — letters, digits, '-' and
      '_' — optionally '.html', optionally a query. No '/', '\', ':' or '.'
      can appear before the query, so it can never be '//evil.example',
      'https:…', 'javascript:…' or '../x': it always resolves to a page next
      to the current one, on this origin. */
  var SAFE_NEXT = /^[A-Za-z0-9_-]+(\.html)?(\?[^\s#]*)?$/;

  function nextTarget() {
    var next = new URLSearchParams(window.location.search).get('next');
    if (next && SAFE_NEXT.test(next)) return next;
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
    urlErrorMessage: urlErrorMessage,
    urlAuthError: function () { return _urlAuthError; },
    reveal: reveal,
    authSettings: authSettings,
    providerEnabled: providerEnabled,
    urlError: urlError,
    toErrorPage: toErrorPage,
    oauthReturn: oauthReturn,
    otpReturn: otpReturn,
    passwordProblem: passwordProblem,
    passwordScore: passwordScore,
    PASSWORD_HINT: PASSWORD_HINT,
    normalisePhone: normalisePhone,
    captcha: captcha,
  };
})();
