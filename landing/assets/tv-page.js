/* =========================================================================
   TENANT VISION — page lifecycle
   =========================================================================
   Every app page does the same four things: check there is a session, load the
   data, render, and show a retryable error if any of that fails. This holds
   that sequence in one place so the page scripts are only about their own
   content.

     TVPage.boot({
       render(data)          required — draw the page from a loaded snapshot
       onSearch(query, data) optional — react to the topbar search box
     })

     TVPage.reload()         re-fetch and re-render (call after any write)
     TVPage.data             the last loaded snapshot
   ========================================================================= */
(function () {
  'use strict';

  var state = { render: null, onSearch: null, data: null, query: '' };

  function main() {
    return document.querySelector('.page') || document.querySelector('.main');
  }

  function draw() {
    try {
      state.render(state.data);
      if (state.onSearch && state.query) state.onSearch(state.query, state.data);
    } catch (err) {
      console.error(err);
      TVUI.pageError(main(), err, function () {
        return reload();
      });
    }
  }

  /* Wrap a piece of rendering so one broken section cannot take the page with
     it. Used where a render draws several independent panels. */
  function section(name, fn) {
    try {
      fn();
    } catch (err) {
      console.error('[Tenant Vision] section "' + name + '" failed', err);
    }
  }

  function load(force) {
    return TVData.load(force)
      .then(function (data) {
        state.data = data;
        draw();
        return data;
      })
      .catch(function (err) {
        console.error(err);
        TVUI.pageError(main(), friendly(err), function () {
          return load(true).then(function () { return true; });
        });
        throw err;
      });
  }

  /* Database errors are not written for landlords. Translate the handful that
     can actually reach a user, and pass anything else through unchanged. */
  function friendly(err) {
    var msg = (err && err.message) || String(err);
    var rewritten = null;

    /* "JWT issued at future" is not an expiry and not a permissions problem, so
       it fell through to the raw GoTrue wording. It means the token was signed
       while this device's clock was ahead of the server's, so the server sees a
       token stamped in a future it has not reached yet. Waiting does fix it —
       the clock catches up — but signing in again mints a correctly stamped
       token immediately, and the real repair is the device clock. */
    if (/issued at future|iat.*future/i.test(msg)) {
      rewritten =
        "This device's clock is ahead of the server, so your sign-in looks " +
        'like it came from the future. Check the date and time settings, then ' +
        'sign in again.';
    } else if (/JWT expired|invalid claim|not authenticated/i.test(msg)) {
      rewritten = 'Your session has expired. Sign in again to continue.';
    } else if (/Failed to fetch|NetworkError|network/i.test(msg)) {
      rewritten = 'Could not reach the server. Check your internet connection.';
    } else if (/permission denied|row-level security/i.test(msg)) {
      rewritten = 'You do not have access to that. Try signing in again.';
    }

    if (!rewritten) return err;

    /* Carry the original stack across, so the banner can still say which file
       and line failed rather than pointing at this function. */
    var friendlier = new Error(rewritten);
    if (err && err.stack) friendlier.stack = err.stack;
    return friendlier;
  }

  function boot(opts) {
    state.render = opts.render;
    state.onSearch = opts.onSearch || null;

    if (opts.onSearch) {
      document.addEventListener('tv:search', function (e) {
        state.query = e.detail.query;
        if (state.data) opts.onSearch(state.query, state.data);
      });
    }

    return TVAuth.requireSession()
      .then(function () {
        return load(false);
      })
      .catch(function () {
        /* Already reported by load(); requireSession navigates away instead. */
      });
  }

  function reload() {
    return load(true).then(function (d) {
      if (window.TV && window.TV.refreshChrome) window.TV.refreshChrome();
      return d;
    });
  }

  window.TVPage = {
    boot: boot,
    reload: reload,
    friendly: friendly,
    section: section,
    get data() {
      return state.data;
    },
    get query() {
      return state.query;
    },
  };
})();
