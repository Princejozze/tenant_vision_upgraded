/* ==========================================================================
   TENANT VISION — SHARED APP SHELL
   Injects the sidebar + topbar into every app page so navigation and chrome
   live in exactly one place.

   Usage in a page:
     <body data-page="payments" data-title="Payments" data-section="Money">
     ...content...
     <script src="assets/tv-shell.js"></script>

   Everything in the chrome is now live: the user chip shows the signed-in
   landlord and opens a menu with Sign out, the bell carries the real overdue
   count, the promo card counts real properties, and the search box filters the
   current page by broadcasting a `tv:search` event.
   ========================================================================== */
(function () {
  "use strict";

  /* ---- icons (monoline, 24px grid, stroke inherits currentColor) ---- */
  var I = {
    dashboard: '<path d="M3 3h7v8H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 15h7v6H3z"/>',
    properties: '<path d="M3 10 12 3l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    rooms: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
    utilities: '<path d="M12 3s6 5.7 6 10a6 6 0 0 1-12 0c0-4.3 6-10 6-10z"/>',
    tenants: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20c0-3.6 3-5.6 6.5-5.6s6.5 2 6.5 5.6"/><path d="M17 4.2a3.2 3.2 0 0 1 0 7.6"/><path d="M18.5 14.6c2 .7 3.5 2.4 3.5 5.4"/>',
    history: '<path d="M3 12a9 9 0 1 0 2.6-6.4"/><path d="M3 4v5h5"/><path d="M12 8v4.5l3 1.8"/>',
    payments: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>',
    overdue: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/>',
    reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2a3 3 0 0 1 5.6 1c0 2-2.8 2.2-2.8 4"/><path d="M12 17.5h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    user: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.8 3.2-6 7-6s7 2.2 7 6"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'
  };

  function svg(path, cls) {
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---- navigation model — mirrors the real app screens ---- */
  var NAV = [
    { label: 'Overview', items: [
      { id: 'dashboard', name: 'Dashboard', href: 'dashboard.html', icon: I.dashboard }
    ]},
    { label: 'Property', items: [
      { id: 'properties', name: 'Properties', href: 'properties.html', icon: I.properties },
      { id: 'rooms', name: 'Rooms', href: 'rooms.html', icon: I.rooms },
      { id: 'utilities', name: 'Utilities', href: 'utilities.html', icon: I.utilities }
    ]},
    { label: 'People', items: [
      { id: 'tenants', name: 'Tenants', href: 'tenants.html', icon: I.tenants },
      { id: 'history', name: 'Tenant history', href: 'tenant-history.html', icon: I.history }
    ]},
    { label: 'Money', items: [
      { id: 'payments', name: 'Payments', href: 'payments.html', icon: I.payments },
      { id: 'overdue', name: 'Overdue', href: 'overdue.html', icon: I.overdue, badge: 'overdue' },
      { id: 'reports', name: 'Reports', href: 'reports.html', icon: I.reports }
    ]}
  ];

  var page = document.body.dataset.page || '';
  var title = document.body.dataset.title || '';
  var section = document.body.dataset.section || '';

  /* ---- sidebar ---- */
  var nav = '';
  NAV.forEach(function (group) {
    nav += '<div class="nav-group"><p class="nav-group-label">' + group.label + '</p>';
    group.items.forEach(function (it) {
      var active = it.id === page;
      nav += '<a class="nav-item' + (active ? ' active' : '') + '" href="' + it.href + '"' +
             (active ? ' aria-current="page"' : '') + '>' +
             svg(it.icon) + '<span>' + it.name + '</span>' +
             (it.badge ? '<span class="count" data-count="' + it.badge + '" hidden></span>' : '') +
             '</a>';
    });
    nav += '</div>';
  });

  var sidebar =
    '<aside class="sidebar" id="tvSidebar">' +
      '<a class="sidebar-brand" href="dashboard.html">' +
        /* Sized for the 24-26px they are drawn at (2x for sharp screens),
           rather than the 900px originals every app page used to download. */
        '<img class="logo-lockup" src="assets/img/logo_wordmark-64.png" alt="Tenant Vision" ' +
          'width="282" height="64">' +
        '<img class="logo-mark" src="assets/img/logo_icon-128.png" alt="Tenant Vision" ' +
          'width="128" height="128">' +
      '</a>' +
      '<div class="sidebar-scroll">' + nav + '</div>' +
      '<div class="promo" id="tvPromo" hidden>' +
        '<h4 data-promo-plan>Free plan</h4>' +
        '<p data-promo-text></p>' +
        '<div class="bar"><i data-promo-bar style="width:0%"></i></div>' +
        '<a class="btn btn-primary btn-sm btn-block" href="plans.html">See plans</a>' +
      '</div>' +
      '<div class="sidebar-foot">' +
        '<a class="nav-item' + (page === 'settings' ? ' active' : '') + '" href="settings.html">' +
          svg(I.settings) + '<span>Settings</span></a>' +
        '<a class="nav-item' + (page === 'sms' ? ' active' : '') + '" href="sms.html">' +
          svg(I.bell) + '<span>SMS to tenants</span></a>' +
        '<a class="nav-item' + (page === 'support' ? ' active' : '') + '" href="support.html">' +
          svg(I.help) + '<span>Help &amp; Support</span></a>' +
      '</div>' +
    '</aside>';

  /* ---- topbar ---- */
  var topbar =
    '<header class="topbar">' +
      '<button class="icon-btn hamburger" id="tvBurger" type="button" aria-label="Open navigation" aria-expanded="false">' + svg(I.menu) + '</button>' +
      '<nav class="crumb" aria-label="Breadcrumb">' +
        '<span class="crumb-root">' + esc(section || 'Tenant Vision') + '</span>' +
        svg(I.chevron) +
        '<b>' + esc(title) + '</b>' +
      '</nav>' +
      '<div class="search">' +
        svg(I.search) +
        '<input type="search" id="tvSearch" placeholder="Search this page" aria-label="Search this page">' +
        '<kbd>/</kbd>' +
      '</div>' +
      '<div class="topbar-actions">' +
        '<a class="icon-btn" id="tvBell" href="overdue.html" aria-label="Overdue tenants">' +
          svg(I.bell) + '<span class="dot" hidden></span></a>' +
        '<button class="user-chip" id="tvUser" type="button" aria-haspopup="menu">' +
          '<span id="tvAvatarSlot"><span class="avatar" data-initials>&nbsp;</span></span>' +
          '<span class="who"><b data-name>&nbsp;</b><span data-role>&nbsp;</span></span>' +
        '</button>' +
      '</div>' +
    '</header>';

  /* ---- mount ---- */
  var main = document.querySelector('.main');
  if (!main) return;
  main.insertAdjacentHTML('afterbegin', topbar);
  document.querySelector('.app').insertAdjacentHTML('afterbegin', sidebar);

  if (!document.getElementById('tvOverlay')) {
    document.body.insertAdjacentHTML('beforeend', '<div class="overlay" id="tvOverlay"></div>');
  }

  /* ---- mobile drawer nav ---- */
  var sb = document.getElementById('tvSidebar');
  var burger = document.getElementById('tvBurger');
  var overlay = document.getElementById('tvOverlay');

  function closeNav() {
    sb.classList.remove('open');
    overlay.classList.remove('show');
    burger.setAttribute('aria-expanded', 'false');
  }
  burger.addEventListener('click', function () {
    var open = sb.classList.toggle('open');
    overlay.classList.toggle('show', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  overlay.addEventListener('click', function () {
    closeNav();
    window.TV && window.TV.closeDrawer && window.TV.closeDrawer();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeNav();
      window.TV && window.TV.closeDrawer && window.TV.closeDrawer();
    }
  });
  window.addEventListener('resize', function () {
    if (window.innerWidth > 900) closeNav();
  });

  /* ---- page search: "/" focuses it, typing broadcasts tv:search ---- */
  var searchInput = document.getElementById('tvSearch');
  if (searchInput) {
    var emit = window.TVUI
      ? window.TVUI.debounce(function () {
          document.dispatchEvent(
            new CustomEvent('tv:search', { detail: { query: searchInput.value.trim() } })
          );
        }, 180)
      : function () {};
    searchInput.addEventListener('input', emit);
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        searchInput.value = '';
        emit();
        searchInput.blur();
      }
    });
    document.addEventListener('keydown', function (e) {
      var typingElsewhere = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ''));
      if (e.key === '/' && !typingElsewhere) {
        e.preventDefault();
        searchInput.focus();
      }
    });
  }

  /* ---- user chip menu ---- */
  var userChip = document.getElementById('tvUser');
  if (userChip) {
    userChip.addEventListener('click', function () {
      if (!window.TVUI) return;
      window.TVUI.menu(userChip, [
        { label: 'Profile & settings', icon: 'settings', onClick: function () {
            window.location.href = 'settings.html';
          } },
        { label: 'Help & support', icon: 'help', onClick: function () {
            window.location.href = 'support.html';
          } },
        'divider',
        { label: 'Sign out', icon: 'logout', danger: true, onClick: function () {
            window.TVAuth.signOut();
          } }
      ]);
    });
  }

  /* ---- fill the live chrome once the session and data are known ---- */
  function setText(sel, value) {
    var node = document.querySelector(sel);
    if (node) node.textContent = value;
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Fills the name, role and avatar from a profile row. Exported as
     TV.refreshUserChip so Settings can call it the instant a photo is
     uploaded or removed, rather than only on the next page load — this is
     also what was missing before: the topbar chip's markup never had an <img>
     branch at all, so a saved photo_url had nowhere to render. */
  function renderUserChip(profile) {
    var name = (profile && profile.full_name) || 'Landlord';
    var role = (profile && profile.role) || 'Landlord';
    setText('#tvUser [data-name]', name);
    setText('#tvUser [data-role]', role);

    var slot = document.getElementById('tvAvatarSlot');
    if (slot) {
      var photo = profile && profile.photo_url;
      if (photo) {
        slot.innerHTML = '<img class="avatar" src="' + escHtml(photo) + '" alt="">';
      } else {
        var initials = name.split(/\s+/).slice(0, 2).map(function (w) { return w[0] || ''; }).join('');
        slot.innerHTML = '<span class="avatar" data-initials>' + escHtml(initials.toUpperCase() || 'TV') + '</span>';
      }
    }
  }

  /* ---- plan usage ----
     The limits are TV_PLANS' (tv-config.js), not a second copy kept here, and
     the plan is the EFFECTIVE one: a paid plan whose end date has passed is
     Free, whatever plan_type still says — the same rule the database applies
     (effective_plan(), migration 0023). TVActions owns that rule; the copy
     below only covers a page that does not load tv-actions.js. */
  function effectivePlanKey(profile) {
    if (window.TVActions && window.TVActions.effectivePlanKey) {
      return window.TVActions.effectivePlanKey(profile);
    }
    if (window.TVData && typeof window.TVData.effectivePlan === 'function') {
      var r = window.TVData.effectivePlan(profile);
      var k = typeof r === 'string' ? r : r && (r.key || r.plan_type);
      if (k) return k;
    }
    var p = profile || {};
    var end = p.subscription_end_date ? new Date(p.subscription_end_date) : null;
    return ['basic', 'pro', 'enterprise'].indexOf(p.plan_type) !== -1 &&
      end && end.getTime() > Date.now() ? p.plan_type : 'free';
  }

  function planFor(key) {
    var list = window.TV_PLANS || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i];
    }
    return list[0] || { key: 'free', name: 'Free', properties: 1, rooms: 5 };
  }

  function renderPromo(profile, d) {
    var promo = document.getElementById('tvPromo');
    if (!promo) return;

    var plan = planFor(effectivePlanKey(profile));
    /* Only what counts against the plan: properties that are not archived,
       and the rooms inside them. */
    var live = {};
    (d.houses || []).forEach(function (h) { if (!h.archived_at) live[h.id] = true; });
    var props = Object.keys(live).length;
    var rooms = (d.rooms || []).filter(function (r) { return live[r.house_id]; }).length;
    var maxProps = Number(plan.properties);
    var maxRooms = Number(plan.rooms);

    function part(used, limit, one, many) {
      return limit < 0
        ? used + ' ' + (used === 1 ? one : many)
        : used + ' of ' + limit + ' ' + (limit === 1 ? one : many);
    }

    var full = (maxProps >= 0 && props >= maxProps) || (maxRooms >= 0 && rooms >= maxRooms);
    var unlimited = maxProps < 0 && maxRooms < 0;

    promo.querySelector('[data-promo-plan]').textContent = plan.name + ' plan';
    promo.querySelector('[data-promo-text]').textContent =
      unlimited
        ? part(props, -1, 'property', 'properties') + ' managed. Unlimited on your plan.'
        : part(props, maxProps, 'property', 'properties') + ' and ' +
          part(rooms, maxRooms, 'room', 'rooms') + ' used.' +
          (full ? ' Upgrade to add more.' : '');

    /* The bar shows whichever limit is closer. */
    var ratio = Math.max(
      maxProps > 0 ? props / maxProps : 0,
      maxRooms > 0 ? rooms / maxRooms : 0
    );
    promo.querySelector('[data-promo-bar]').style.width =
      (unlimited ? 8 : Math.min(100, ratio * 100)) + '%';
    promo.hidden = false;
  }

  if (window.TVAuth) {
    window.TVAuth.getProfile().then(function (profile) {
      renderUserChip(profile);

      /* Plan usage — real counts, replacing the hard-coded "1 of 1 property". */
      if (window.TVData) {
        window.TVData.load().then(function (d) {
          renderPromo(profile, d);
        }).catch(function () { /* the page itself reports load failures */ });
      }
    }).catch(function () {
      renderUserChip(null);
    });
  }

  /* Overdue count on the bell and the nav badge. */
  if (window.TVData) {
    window.TVData.load().then(function (d) {
      var n = d.overdueTenants.length;
      document.querySelectorAll('[data-count="overdue"]').forEach(function (badge) {
        badge.textContent = n;
        badge.hidden = n === 0;
      });
      var dot = document.querySelector('#tvBell .dot');
      if (dot) dot.hidden = n === 0;
      var bell = document.getElementById('tvBell');
      if (bell) {
        bell.setAttribute(
          'aria-label',
          n === 0 ? 'No overdue tenants' : n + ' overdue tenant' + (n === 1 ? '' : 's')
        );
      }
    }).catch(function () {});
  }

  /* ---- side drawer helper: any [data-drawer] opens #tvDrawer ---- */
  window.TV = {
    openDrawer: function () {
      var d = document.getElementById('tvDrawer');
      if (!d) return;
      d.classList.add('open');
      overlay.classList.add('show');
    },
    closeDrawer: function () {
      var d = document.getElementById('tvDrawer');
      if (d) d.classList.remove('open');
      if (!sb.classList.contains('open')) overlay.classList.remove('show');
    },
    /** Let pages refresh the chrome counts after a write. */
    refreshChrome: function () {
      if (!window.TVData) return;
      window.TVData.load().then(function (d) {
        var n = d.overdueTenants.length;
        document.querySelectorAll('[data-count="overdue"]').forEach(function (b) {
          b.textContent = n;
          b.hidden = n === 0;
        });
        var dot = document.querySelector('#tvBell .dot');
        if (dot) dot.hidden = n === 0;

        /* A property added, archived or restored moves the plan usage too. */
        if (window.TVAuth) {
          window.TVAuth.getProfile().then(function (profile) {
            renderPromo(profile, d);
          }).catch(function () {});
        }
      }).catch(function () {});
    },
    /** Re-fill the name/role/avatar in the topbar from a profile row, without
        a page reload. Settings calls this right after saving the profile form
        and right after a photo upload or removal. */
    refreshUserChip: function (profile) {
      renderUserChip(profile);
    }
  };
  document.addEventListener('click', function (e) {
    var opener = e.target.closest('[data-drawer]');
    if (opener) { e.preventDefault(); window.TV.openDrawer(); }
    if (e.target.closest('[data-drawer-close]')) { e.preventDefault(); window.TV.closeDrawer(); }
  });
})();
