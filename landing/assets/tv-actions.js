/* =========================================================================
   TENANT VISION — shared actions
   =========================================================================
   The dialogs and operations that more than one page needs: add/edit a
   property, add/edit a room, assign or vacate a tenant, record a payment, show
   and print a receipt, send a rent reminder.

   They live here rather than on a page because the dashboard's quick actions,
   the row menus and the page headers all raise the same ones — and because the
   Add-Tenant form has to behave identically whether it was opened from the
   Tenants page or from a vacant room on the Rooms page.

   Every one resolves to the created/updated row, or null when cancelled, so
   callers can simply:  TVActions.addProperty().then(r => r && TVPage.reload())
   ========================================================================= */
(function () {
  'use strict';

  var U = window.TVUI;

  var METHODS = [
    { value: 'cash', label: 'Cash' },
    { value: 'mpesa', label: 'M-Pesa (Vodacom)' },
    { value: 'tigopesa', label: 'Mixx by Yas (Tigo Pesa)' },
    { value: 'airtelmoney', label: 'Airtel Money' },
    { value: 'bank_transfer', label: 'Bank transfer' },
  ];

  var ROOM_STATUSES = [
    { value: 'vacant', label: 'Vacant' },
    { value: 'occupied', label: 'Occupied' },
    { value: 'maintenance', label: 'Under maintenance' },
    { value: 'reserved', label: 'Reserved' },
  ];

  var PAYMENT_TYPES = [
    { value: 'rent', label: 'Rent' },
    { value: 'deposit', label: 'Deposit' },
    { value: 'utility', label: 'Utility' },
    { value: 'penalty', label: 'Penalty' },
    { value: 'other', label: 'Other' },
  ];

  function todayInput() {
    return TVData.toDateInput(new Date());
  }

  function ordinal(n) {
    var suffix = ['th', 'st', 'nd', 'rd'];
    var v = n % 100;
    return n + (suffix[(v - 20) % 10] || suffix[v] || suffix[0]);
  }

  /**
   * How the rent due day reads back to the landlord. A tenancy starting after
   * the 28th has no matching day in every month, and billing falls back to the
   * last day — saying so here is cheaper than a support call in February.
   */
  function dueDayPhrase(day) {
    return 'the ' + ordinal(day) + ' of every month' +
      (day > 28 ? ' — the last day, in shorter months' : '');
  }

  /** Live (not archived) properties only — an archived one takes no new rooms or tenants. */
  function liveHouses(data) {
    return (data.houses || []).filter(function (h) { return !h.archived_at; });
  }

  function houseOptions(data) {
    return liveHouses(data).map(function (h) {
      return { value: h.id, label: h.name };
    });
  }

  function isLiveHouse(data, houseId) {
    return liveHouses(data).some(function (h) { return h.id === houseId; });
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : (many || one + 's'));
  }

  /** A small information dialog with nothing to submit. */
  function notice(title, text, extraHtml) {
    return U.modal({
      slim: true,
      title: title,
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
        U.esc(text) + '</p>' + (extraHtml || ''),
      submitLabel: false,
      cancelLabel: 'Close',
    }).then(function () { return null; });
  }

  /* ---------------------------------------------------------------------
     ERRORS
     New database and edge-function code raises the errors a landlord can
     meet as 'CODE: plain sentence' (PLAN_LIMIT, HAS_HISTORY, INVALID,
     SMS_QUOTA…). The code is for us to branch on, the sentence is for them,
     so everything this file shows goes through errorInfo() and a raw code
     never reaches the screen.
     --------------------------------------------------------------------- */
  var CODED = /^([A-Z][A-Z_]*):\s*([\s\S]+)$/;

  function errorInfo(err) {
    if (window.TVData && typeof TVData.errorInfo === 'function') {
      try {
        var given = TVData.errorInfo(err);
        if (given && given.message) return given;
      } catch (e) { /* fall back to reading it here */ }
    }
    var raw = typeof err === 'string'
      ? err
      : (err && (err.message || err.error_description || err.msg)) || '';
    var m = CODED.exec(String(raw).trim());
    if (m) return { code: m[1], message: m[2].trim() };
    /* Uncoded: let the page lifecycle translate the transport errors it
       already knows (an expired session, no network). */
    var friendly = window.TVPage && TVPage.friendly && err ? TVPage.friendly(err) : null;
    return {
      code: null,
      message: (friendly && friendly.message) || String(raw) || 'Something went wrong. Try again.',
    };
  }

  /** The same error with the code taken off its message, for a dialog to show. */
  function cleanError(err) {
    var info = errorInfo(err);
    var out = new Error(info.message);
    out.code = info.code;
    out.cause = err;
    return out;
  }

  function rethrowClean(err) {
    throw cleanError(err);
  }

  /* ---------------------------------------------------------------------
     PLANS
     Limits come from TV_PLANS (tv-config.js); the plan comes from the
     profile, but only while it is paid up — a Pro plan whose end date has
     passed is Free, whatever plan_type still says. The database applies the
     same rule (effective_plan(), migration 0023) and has the final word.
     Checking here first only means the landlord is told before filling in a
     form instead of after.
     --------------------------------------------------------------------- */
  var PAID_PLANS = ['basic', 'pro', 'enterprise'];

  function planList() {
    return window.TV_PLANS || [];
  }

  function planByKey(key) {
    var list = planList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i];
    }
    return list[0] || { key: 'free', name: 'Free', properties: 1, rooms: 5 };
  }

  function endDateOf(profile) {
    var raw = profile && profile.subscription_end_date;
    if (!raw) return null;
    var d = new Date(raw);
    return isNaN(d.getTime()) ? null : d;
  }

  function effectivePlanKey(profile) {
    if (window.TVData && typeof TVData.effectivePlan === 'function') {
      try {
        var r = TVData.effectivePlan(profile);
        var k = typeof r === 'string' ? r : r && (r.key || r.plan_type);
        if (k) return k;
      } catch (e) { /* use the rule below */ }
    }
    var p = profile || {};
    var end = endDateOf(p);
    return PAID_PLANS.indexOf(p.plan_type) !== -1 && end && end.getTime() > Date.now()
      ? p.plan_type
      : 'free';
  }

  /** Which plan this is, until when, and — if a paid plan ran out — which. */
  function planStatus(profile) {
    var key = effectivePlanKey(profile);
    var stored = profile && profile.plan_type;
    var lapsed = key === 'free' && PAID_PLANS.indexOf(stored) !== -1;
    return {
      key: key,
      plan: planByKey(key),
      expires: key !== 'free' ? endDateOf(profile) : null,
      lapsedPlan: lapsed ? planByKey(stored) : null,
      lapsedOn: lapsed ? endDateOf(profile) : null,
    };
  }

  /** What counts against the limits: properties that are not archived, and their rooms. */
  function planUsage(data) {
    var live = {};
    liveHouses(data || {}).forEach(function (h) { live[h.id] = true; });
    return {
      properties: Object.keys(live).length,
      rooms: ((data && data.rooms) || []).filter(function (r) {
        return live[r.house_id];
      }).length,
    };
  }

  function nounFor(what, n) {
    return what === 'rooms' ? plural(n, 'room') : plural(n, 'property', 'properties');
  }

  /* The same test the data layer applies before it will start a checkout:
     on only when tv-config.js says exactly true. */
  function paymentsOn() {
    if (window.TVData && typeof TVData.paymentsEnabled === 'function') {
      return !!TVData.paymentsEnabled();
    }
    return !!(window.TV_CONFIG && window.TV_CONFIG.PAYMENTS_ENABLED === true);
  }

  /**
   * Links that open a message to us with the plan and the account already in
   * it — WhatsApp first, email as the fallback. SUPPORT_WHATSAPP and
   * SUPPORT_EMAIL in tv-config.js are the only place contact details live.
   */
  function contactLinks(opts) {
    opts = opts || {};
    var cfg = window.TV_CONFIG || {};
    var user = window.TVAuth && TVAuth.getUser ? TVAuth.getUser() : null;
    var lines = [opts.intro || 'Hello Tenant Vision, I would like to upgrade my plan.'];
    if (user && user.email) lines.push('Account: ' + user.email);
    if (opts.current) lines.push('Current plan: ' + opts.current);
    if (opts.wanted) lines.push('Plan I want: ' + opts.wanted);
    if (opts.extra) lines.push(opts.extra);
    var text = lines.join('\n');
    var wa = String(cfg.SUPPORT_WHATSAPP || '').replace(/\D/g, '');
    return {
      text: text,
      whatsapp: wa ? 'https://wa.me/' + wa + '?text=' + encodeURIComponent(text) : null,
      email: cfg.SUPPORT_EMAIL
        ? 'mailto:' + cfg.SUPPORT_EMAIL +
          '?subject=' + encodeURIComponent(opts.subject || 'Upgrade my Tenant Vision plan') +
          '&body=' + encodeURIComponent(text)
        : null,
    };
  }

  /** The "Contact us to upgrade" button pair, as markup. */
  function contactButtonsHtml(opts) {
    opts = opts || {};
    var links = contactLinks(opts);
    var label = opts.label || 'Contact us to upgrade';
    var block = opts.block ? ' btn-block' : '';
    var out = '';
    if (links.whatsapp) {
      out += '<a class="btn btn-primary' + block + '" href="' + U.esc(links.whatsapp) + '" ' +
        'target="_blank" rel="noopener">' + U.icon('chat') + U.esc(label) + '</a>';
    }
    if (links.email) {
      out += '<a class="btn ' + (links.whatsapp ? 'btn-secondary' : 'btn-primary') + block +
        '" href="' + U.esc(links.email) + '">' + U.icon('mail') +
        U.esc(links.whatsapp ? 'Email us instead' : label) + '</a>';
    }
    return out;
  }

  /**
   * "Your Free plan allows 1 property", with the way up.
   * opts: { what: 'properties'|'rooms', used, adding, status } for a check
   * made here, or { message, status } for a PLAN_LIMIT the database raised.
   */
  function planLimitModal(opts) {
    opts = opts || {};
    var st = opts.status || planStatus(null);
    var plan = st.plan;
    var limit = opts.what ? Number(plan[opts.what]) : NaN;
    var title = limit >= 0
      ? 'Your ' + plan.name + ' plan allows ' + nounFor(opts.what, limit)
      : 'Plan limit reached';

    var lead = opts.message;
    if (!lead) {
      lead = opts.adding > 1
        ? 'This would add ' + nounFor(opts.what, opts.adding) + ', bringing you to ' +
          (opts.used + opts.adding) + '. The ' + plan.name + ' plan includes ' +
          nounFor(opts.what, limit) + '.'
        : opts.used > limit
          /* Over the limit rather than at it means sample data (loaded past
             the limits) or a paid plan that has ended. */
          ? 'You have ' + nounFor(opts.what, opts.used) + ', more than the ' + limit +
            ' the ' + plan.name + ' plan includes. If you loaded sample data, clearing it ' +
            'in Settings makes room.'
          : 'You already have ' + nounFor(opts.what, opts.used) + ', which is all the ' +
            plan.name + ' plan includes.';
      if (opts.what === 'properties') lead += ' Archived properties do not count.';
    }
    var how = paymentsOn()
      ? 'To add more, move up a plan from the plans page.'
      : 'To add more, move up a plan. Plans are switched on by our team once you have ' +
        'paid by M-Pesa or bank transfer — message us and we will take it from there.';

    return U.modal({
      slim: true,
      title: title,
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s3)">' +
          U.esc(lead) + '</p>' +
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
          U.esc(how) + '</p>' +
        (paymentsOn()
          ? ''
          : '<div style="display:flex;flex-direction:column;gap:var(--s2)">' +
              contactButtonsHtml({ block: true, current: plan.name }) +
            '</div>'),
      extraFoot: '<a class="btn btn-secondary" href="plans.html">See plans</a>',
      submitLabel: false,
      cancelLabel: 'Close',
    }).then(function () { return null; });
  }

  /** A PLAN_LIMIT from the database, shown the same way as one caught here. */
  function serverPlanLimit(message) {
    var profile = window.TVAuth ? TVAuth.getProfile() : Promise.resolve(null);
    return Promise.resolve(profile)
      .catch(function () { return null; })
      .then(function (p) {
        return planLimitModal({ message: message, status: planStatus(p) });
      });
  }

  /**
   * Resolves true while `adding` more properties or rooms still fit the plan;
   * otherwise explains the limit and resolves false. Not being able to read
   * the profile is not a refusal: the database checks again on insert.
   */
  function planAllows(what, adding, data) {
    var ready = data ? Promise.resolve(data) : TVData.load();
    /* A fresh profile: plans are granted by hand, possibly while this page is
       open, and refusing a landlord on a stale cached Free plan would be
       worse than one extra read. */
    return Promise.all([TVAuth.getProfile(true), ready])
      .then(function (parts) {
        var status = planStatus(parts[0]);
        var limit = Number(status.plan[what]);
        if (!(limit >= 0)) return true;                 /* -1 is unlimited */
        var used = planUsage(parts[1])[what];
        if (used + adding <= limit) return true;
        planLimitModal({ what: what, used: used, adding: adding, status: status });
        return false;
      })
      .catch(function () { return true; });
  }

  /** onSubmit's catch: a plan limit gets the upgrade dialog, the rest a plain sentence. */
  function saveFailed(err) {
    var info = errorInfo(err);
    if (info.code === 'PLAN_LIMIT') {
      serverPlanLimit(info.message);
      return false;          /* keep the form open, and what was typed in it */
    }
    throw cleanError(err);
  }

  /* ---------------------------------------------------------------------
     UTILITY SHARES
     A bill splits one meter reading between tenants: tenant_amounts holds
     each tenant's share and tenant_paid_status whether they have paid it,
     both keyed by tenant id.
     --------------------------------------------------------------------- */
  function utilityOwing(bills) {
    var out = {};
    (bills || []).forEach(function (bill) {
      var amounts = bill.tenant_amounts || {};
      var paid = bill.tenant_paid_status || {};
      Object.keys(amounts).forEach(function (tenantId) {
        var share = Number(amounts[tenantId] || 0);
        if (paid[tenantId] || !(share > 0)) return;
        var row = out[tenantId] || (out[tenantId] = { total: 0, count: 0 });
        row.total += share;
        row.count += 1;
      });
    });
    return out;
  }

  function utilityOwingFor(tenant) {
    return TVData.getUtilityBills(tenant.house_id).then(function (bills) {
      return utilityOwing(bills)[tenant.id] || { total: 0, count: 0 };
    });
  }

  /* ---------------------------------------------------------------------
     RENT COLLECTION
     Of the rent billed to current tenants so far, how much has arrived.
     Rent only: a deposit is held and handed back, and a utility share is
     somebody else's bill passing through — counting either would flatter
     the rate.
     --------------------------------------------------------------------- */
  function isRentPayment(p) {
    return p.status === 'completed' && (p.payment_type || 'rent') === 'rent';
  }

  function rentPaidBy(tenant) {
    return (tenant.payments || []).reduce(function (sum, p) {
      return isRentPayment(p) ? sum + Number(p.amount || 0) : sum;
    }, 0);
  }

  function rentCollection(data) {
    var billed = 0;
    var collected = 0;
    (data.activeTenants || []).forEach(function (t) {
      var due = Number(t.expectedRent || 0);
      /* Rent handed over at move-in, before the app knew the tenancy
         (rent_settled_through, 0018), was collected too. */
      var paid = rentPaidBy(t) + Number(t.settledCredit || 0);
      billed += due;
      /* Paying ahead is not collecting more than was billed: one tenant's
         prepayment must not hide another's arrears. */
      collected += Math.min(paid, due);
    });
    return {
      billed: billed,
      collected: collected,
      rate: billed > 0 ? (collected / billed) * 100 : 100,
    };
  }

  /* ---------------------------------------------------------------------
     PROPERTIES
     --------------------------------------------------------------------- */

  /* What create_property_with_rooms accepts (migration 0023 refuses more
     with TOO_MANY). */
  var MAX_FLOORS = 50;
  var MAX_PER_FLOOR = 200;
  var MAX_ROOMS = 2000;

  var PROPERTY_TYPES = [
    { value: 'storey', label: 'Storey building — units on several floors' },
    { value: 'single', label: 'Single house — several rentable rooms' },
    { value: 'whole_house', label: 'Whole house — let as one unit' },
  ];

  /**
   * Create a property together with its rentable spaces.
   *
   * A landlord does not think of a property as an empty shell to be filled in
   * one room at a time — they think "three floors, six units each". So the form
   * asks what the building is and how many rentable spaces it holds, and the
   * database provisions exactly that many vacant rooms in one call. Tenants are
   * then assigned into spaces that already exist.
   *
   * Every rentable space is a room, whatever it is physically: an apartment on
   * the second floor, a room in a ground-level house, or an entire house let to
   * one family. See architecture/sop_house_room_management.md §3.
   */
  var PRESET_HOUSE_PHOTOS = [
    { label: 'No photo', url: '', isNone: true },
    { label: 'Modern Estate', url: 'assets/real_house.jpg' },
    { label: 'Suburban Villa', url: 'assets/real_house2.jpg' },
    { label: 'City Storey Block', url: 'assets/real_house3.jpg' },
    { label: 'Gated Courtyard', url: 'assets/real_house4.jpg' },
    { label: 'Colonial Residence', url: 'assets/real_house5.jpg' },
    { label: 'Executive Apartments', url: 'assets/real_house6.jpg' },
  ];

  /** Only the real pictures — the first entry is the "no photo" opt-out. */
  function realPhotos() {
    return PRESET_HOUSE_PHOTOS.filter(function (p) { return !p.isNone; });
  }

  /**
   * The photo a property gets when the landlord does not choose one.
   *
   * Stepping through the presets by how many properties already exist means
   * consecutive properties do not all come out wearing the same picture, and
   * the same property always lands on the same one.
   */
  function autoPhotoUrl() {
    var cached = TVData.peek();
    var seed = (cached && cached.houses) ? cached.houses.length : 0;
    var list = realPhotos();
    return list[seed % list.length].url;
  }

  /**
   * The preset picker, appended straight into the form grid.
   *
   * It used to sit under a free-text URL field. Asking a landlord to paste an
   * asset path is asking them to know something about the filesystem, and the
   * field's own label carried the icon that had no CSS size and grew to fill
   * half the dialog. Both are gone: the picker IS the control now, and it owns
   * the chosen value rather than writing it into a hidden input.
   */
  function buildPhotoPicker(form, currentVal, onPick, afterField) {
    var container = document.createElement('div');
    container.className = 'field full';
    container.setAttribute('data-field', 'photo_presets');
    container.innerHTML =
      '<span class="field-label">Property photo</span>' +
      '<div class="photo-presets-grid"></div>' +
      '<p class="field-hint">Pick one, or choose “No photo”. ' +
        'One is selected for you so the property card is never blank.</p>';
    var grid = container.querySelector('.photo-presets-grid');
    PRESET_HOUSE_PHOTOS.forEach(function (preset) {
      var item = document.createElement('div');
      item.className = 'photo-preset-item' +
        (currentVal === preset.url ? ' is-selected' : '') +
        (preset.isNone ? ' is-none' : '');
      item.title = preset.label;
      if (preset.isNone) {
        item.innerHTML = U.icon('x') + '<span>No photo</span>';
      } else {
        item.innerHTML = '<img src="' + preset.url + '" alt="' + preset.label + '" loading="lazy">';
      }
      item.addEventListener('click', function () {
        grid.querySelectorAll('.photo-preset-item').forEach(function (i) { i.classList.remove('is-selected'); });
        item.classList.add('is-selected');
        onPick(preset.url);
      });
      grid.appendChild(item);
    });
    /* A photo is part of how a landlord recognises a property, so it belongs
       with the name and the address rather than trailing the dialog. */
    var anchor = afterField
      ? form.querySelector('[data-field="' + afterField + '"]')
      : null;
    if (anchor) anchor.insertAdjacentElement('afterend', container);
    else (form.querySelector('.form-grid') || form).appendChild(container);
  }

  /** Checked against the plan before the form opens, not after it is filled in. */
  function addProperty() {
    return planAllows('properties', 1).then(function (ok) {
      return ok ? addPropertyForm() : null;
    });
  }

  function addPropertyForm() {
    /* The picker owns this now that there is no input to read it back from. */
    var chosenPhoto = '';

    return U.modal({
      wide: true,
      title: 'Add a property',
      subtitle: 'Tell us what the building is and how many spaces you let. ' +
        'We will set those up as vacant rooms, ready for tenants. ' +
        'Rent is set per room, not here — rooms differ in price.',
      submitLabel: 'Create property',
      busyLabel: 'Creating…',
      fields: [
        { name: 'name', label: 'Property name', required: true, span: 'full',
          placeholder: 'e.g. Mikocheni House', icon: 'home' },
        { name: 'location', label: 'City / region', required: true,
          placeholder: 'e.g. Dar es Salaam' },
        { name: 'address', label: 'Street address', required: true,
          placeholder: 'e.g. Plot 12, Kinondoni Road' },
        /* No URL field. The picker below is the control — pasting an asset
           path was asking a landlord to know about the filesystem. */
        { name: 'property_type', label: 'What kind of property is this?',
          type: 'select', required: true, span: 'full',
          options: PROPERTY_TYPES, value: 'single' },
        { name: 'floor_count', label: 'How many floors?', type: 'number',
          min: 1, max: MAX_FLOORS, value: 3,
          hint: 'Count the ground floor as floor 1. Up to ' + MAX_FLOORS + ' floors.' },
        { name: 'total_units', label: 'How many rentable rooms?', type: 'number',
          min: 1, max: MAX_PER_FLOOR, value: 4,
          hint: 'Every space you let separately counts as one room. Up to ' +
            MAX_PER_FLOOR + '.' },
        /* No rent or deposit here on purpose. Rooms in the same building are
           not worth the same — a self-contained unit on the ground floor and a
           single room upstairs are different products — so one price for the
           whole property would be wrong for most of the rooms it stamped.
           Price is agreed per room, either when a tenant is assigned to it or
           by editing the room. See architecture/sop_house_room_management.md §3.3. */
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          placeholder: 'Anything worth remembering about this property.' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full',
          hint: 'Turn on to split water and electricity bills between tenants.' },
      ],

      onRender: function (form) {
        /* Selected up front rather than left blank, so the property card is
           never a grey box. The landlord sees which one it is and can change
           it, including to "No photo". */
        chosenPhoto = autoPhotoUrl();
        buildPhotoPicker(form, chosenPhoto, function (url) {
          chosenPhoto = url;
        }, 'address');

        var typeSel = form.querySelector('[name="property_type"]');
        var floorsInput = form.querySelector('[name="floor_count"]');
        var unitsInput = form.querySelector('[name="total_units"]');
        var floorsField = form.querySelector('[data-field="floor_count"]');
        var unitsField = form.querySelector('[data-field="total_units"]');

        /* The per-floor counts are built on the fly — a storey block does not
           have to be uniform, and a landlord with four units on the ground
           floor and six above needs to say so. */
        var perFloor = U.el(
          '<div class="field full" data-field="units_per_floor" style="display:none">' +
            '<span class="field-label">Rentable units on each floor</span>' +
            '<div data-floors style="display:grid;gap:8px;' +
              'grid-template-columns:repeat(auto-fill,minmax(150px,1fr))"></div>' +
            '<p class="field-hint">Floors can differ — set each one to what it ' +
              'actually holds.</p>' +
          '</div>'
        );
        floorsField.insertAdjacentElement('afterend', perFloor);

        var tally = U.el(
          '<div class="field full" data-field="capacity_summary">' +
            '<p style="font-size:13px;color:var(--text-2);margin:0"></p>' +
          '</div>'
        );
        form.querySelector('.form-grid').appendChild(tally);

        var floorsHost = perFloor.querySelector('[data-floors]');

        function floorInputs() {
          return Array.prototype.slice.call(floorsHost.querySelectorAll('input'));
        }

        function buildFloors() {
          var wanted = Math.max(1, Math.min(MAX_FLOORS, Number(floorsInput.value) || 1));
          /* Keep what has already been typed when the floor count changes. */
          var existing = floorInputs().map(function (i) { return i.value; });
          floorsHost.innerHTML = '';
          for (var f = 1; f <= wanted; f++) {
            var row = U.el(
              '<div class="field-input">' +
                '<input type="number" inputmode="numeric" min="1" max="' + MAX_PER_FLOOR + '" ' +
                  'data-floor="' + f + '" aria-label="Units on floor ' + f + '" ' +
                  'value="' + U.esc(existing[f - 1] || 4) + '">' +
                '<span class="suffix">Floor ' + f + '</span>' +
              '</div>'
            );
            row.querySelector('input').addEventListener('input', retally);
            floorsHost.appendChild(row);
          }
        }

        function plannedTotal() {
          var type = typeSel.value;
          if (type === 'whole_house') return 1;
          if (type === 'single') return Math.max(0, Number(unitsInput.value) || 0);
          return floorInputs().reduce(function (sum, i) {
            return sum + Math.max(0, Number(i.value) || 0);
          }, 0);
        }

        function retally() {
          var total = plannedTotal();
          var type = typeSel.value;
          var text;
          if (type === 'whole_house') {
            text = 'The whole house will be set up as a single rentable space. ' +
              'You set its rent when you add the tenant.';
          } else if (total < 1) {
            text = 'Set at least one rentable space.';
          } else {
            text = 'This creates ' + total + ' vacant ' +
              (total === 1 ? 'room' : 'rooms') +
              (type === 'storey'
                ? ' across ' + floorInputs().length + ' floors, numbered 101, 102, 201…'
                : ', numbered Room 1 to Room ' + total) +
              '. Each one starts unpriced — set its rent when you add a tenant, ' +
              'or price the rooms individually on the Rooms page.';
          }
          tally.querySelector('p').textContent = text;
        }

        function applyType() {
          var type = typeSel.value;
          floorsField.style.display = type === 'storey' ? '' : 'none';
          perFloor.style.display = type === 'storey' ? '' : 'none';
          unitsField.style.display = type === 'single' ? '' : 'none';
          retally();
        }

        typeSel.addEventListener('change', applyType);
        floorsInput.addEventListener('input', function () {
          buildFloors();
          retally();
        });
        unitsInput.addEventListener('input', retally);

        buildFloors();
        applyType();
      },

      onSubmit: function (v, api) {
        var type = v.property_type;
        var units;

        function whole(n) {
          return typeof n === 'number' && isFinite(n) && Math.floor(n) === n;
        }

        /* The same bounds create_property_with_rooms enforces (TOO_MANY,
           migration 0023) — said here first, in the landlord's terms, and
           never by quietly building fewer floors than were typed. */
        if (type === 'whole_house') {
          units = [1];
        } else if (type === 'single') {
          var count = v.total_units;
          if (!whole(count) || count < 1) {
            throw new Error('Say how many rentable rooms this house has, as a whole number.');
          }
          if (count > MAX_PER_FLOOR) {
            throw new Error('A single house can have at most ' + MAX_PER_FLOOR + ' rooms. ' +
              'For more, set it up as a storey building.');
          }
          units = [count];
        } else {
          if (whole(v.floor_count) && v.floor_count > MAX_FLOORS) {
            throw new Error('A building can have at most ' + MAX_FLOORS + ' floors.');
          }
          /* Read straight off the form: these inputs are built at render time,
             so they are not in the declared field list. */
          units = Array.prototype.slice
            .call(api.form.querySelectorAll('[data-floor]'))
            .map(function (i) { return i.value.trim() === '' ? 0 : Number(i.value); });
          if (!units.length) throw new Error('Say how many floors this building has.');
          for (var f = 0; f < units.length; f++) {
            if (!whole(units[f]) || units[f] < 1) {
              throw new Error('Floor ' + (f + 1) + ' needs at least one rentable unit, as a whole number.');
            }
            if (units[f] > MAX_PER_FLOOR) {
              throw new Error('Floor ' + (f + 1) + ' can have at most ' + MAX_PER_FLOOR + ' units.');
            }
          }
        }

        var planned = units.reduce(function (a, b) { return a + b; }, 0);
        if (planned > MAX_ROOMS) {
          throw new Error('A property can have at most ' + U.money(MAX_ROOMS) + ' rooms. ' +
            'Split it into more than one property.');
        }

        /* The rooms count against the plan too, and a property arrives with
           all of its rooms at once. */
        return planAllows('rooms', planned).then(function (fits) {
          if (!fits) return false;           /* the limit dialog explained; keep the form */
          return TVData.addHouse({
            name: v.name,
            location: v.location,
            address: v.address,
            image_url: chosenPhoto || null,
            description: v.description,
            has_utilities: v.has_utilities,
            property_type: type,
            units_per_floor: units,
          }).then(function (row) {
            var made = row.total_rooms || planned;
            U.tvOk(
              'Property "' + row.name + '" created with ' + made + ' vacant ' +
              (made === 1 ? 'room' : 'rooms') + '.'
            );
            /* The property exists; only its photo did not save. That is a
               note, not a failure — a failure here is what used to make
               landlords retry and create the property twice. */
            if (row.photoSaved === false && row.warning) {
              TVAlert.toast({ variant: 'warn', label: 'Photo not saved', message: row.warning });
            }
            return row;
          });
        }).catch(saveFailed);
      },
    });
  }

  function editProperty(house) {
    /* Whatever the property already wears, kept unless the landlord changes it.
       Editing must not silently swap a photo they picked on purpose. */
    var chosenPhoto = house.image_url || '';

    return U.modal({
      title: 'Edit property',
      subtitle: house.name,
      submitLabel: 'Save changes',
      fields: [
        { name: 'name', label: 'Property name', required: true, span: 'full', value: house.name },
        { name: 'location', label: 'City / region', required: true, value: house.location },
        { name: 'address', label: 'Street address', required: true, value: house.address },
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          value: house.description || '' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full', value: !!house.has_utilities },
      ],
      onRender: function (form) {
        buildPhotoPicker(form, chosenPhoto, function (url) {
          chosenPhoto = url;
        }, 'address');
      },
      onSubmit: function (v) {
        return TVData.updateHouse(house.id, {
          name: v.name,
          location: v.location,
          address: v.address,
          image_url: chosenPhoto || null,
          description: v.description,
          has_utilities: v.has_utilities,
        }).then(function (row) {
          U.tvOk('Property updated.');
          return row;
        }).catch(rethrowClean);
      },
    });
  }

  /**
   * Everything recorded against one property. Tenants and payments are
   * loaded whether or not their property is archived, so this works for an
   * archived property too.
   */
  function houseHistory(house, data) {
    data = data || (window.TVPage && TVPage.data) || TVData.peek() || {};
    var tenants = (data.tenants || []).filter(function (t) { return t.house_id === house.id; });
    var payments = (data.payments || []).filter(function (p) {
      return p.house_id === house.id || (p.tenant && p.tenant.house_id === house.id);
    });
    var rooms = (house.rooms && house.rooms.length)
      ? house.rooms
      : (data.rooms || []).filter(function (r) { return r.house_id === house.id; });
    return {
      tenants: tenants,
      active: tenants.filter(function (t) { return t.status === 'active'; }),
      payments: payments,
      rooms: rooms,
    };
  }

  /* archiveHouse / restoreHouse are the data layer's (contract, 0023). Until
     they land, the RPCs they wrap — archive_property / restore_property,
     migration 0018 — are called directly. */
  function archiveCall(id) {
    if (typeof TVData.archiveHouse === 'function') return TVData.archiveHouse(id);
    return window.TVDB.rpc('archive_property', { p_house_id: id }).then(function (res) {
      if (res.error) throw res.error;
      return res.data;
    });
  }

  function restoreCall(id) {
    if (typeof TVData.restoreHouse === 'function') return TVData.restoreHouse(id);
    return window.TVDB.rpc('restore_property', { p_house_id: id }).then(function (res) {
      if (res.error) throw res.error;
      return res.data;
    });
  }

  /**
   * Archive: the property leaves every list and the plan count, and every
   * record made in it is kept. This replaces delete as the normal way to be
   * done with a property — a deleted house took its tenants' payments and
   * receipts with it, and a receipt is a record a landlord may need for years.
   */
  function archiveProperty(house, data) {
    var hist = houseHistory(house, data);
    if (hist.active.length) {
      var names = hist.active.slice(0, 3).map(function (t) { return t.fullName; }).join(', ') +
        (hist.active.length > 3 ? ' and ' + (hist.active.length - 3) + ' more' : '');
      return notice(
        'Move the tenants out first',
        house.name + ' still has ' + plural(hist.active.length, 'tenant') + ' living there (' +
        names + '). Vacate them first: a property with sitting tenants cannot be archived, ' +
        'because their rent would disappear from view along with it.'
      );
    }
    return U.confirm({
      title: 'Archive ' + house.name + '?',
      message:
        'It leaves your property lists, the dashboard and your plan count. Its rooms, ' +
        'past tenants, payments, receipts, utility types and utility bills are all kept, ' +
        'and come back if you restore it from the Archived list on the Properties page.',
      confirmLabel: 'Archive property',
      busyLabel: 'Archiving…',
      danger: false,
      errorLabel: 'Could not archive',
      onConfirm: function () {
        return archiveCall(house.id).then(function () {
          U.tvOk(house.name + ' archived. Find it under Archived on the Properties page.', 'Archived');
        }).catch(rethrowClean);
      },
    });
  }

  /** Bring an archived property back. Restoring counts against the plan again. */
  function restoreProperty(house) {
    return restoreCall(house.id)
      .then(function (row) {
        U.tvOk(house.name + ' is back in your properties.', 'Restored');
        return row || true;
      })
      .catch(function (err) {
        var info = errorInfo(err);
        if (info.code === 'PLAN_LIMIT') {
          serverPlanLimit(info.message);
        } else {
          TVAlert.toast({ label: 'Could not restore', message: info.message, onDismiss: false });
        }
        return null;
      });
  }

  /**
   * A true delete, kept only for a property nothing ever happened in — one set
   * up by mistake. Anything with a tenant or a payment is archived instead,
   * and the database refuses the delete (HAS_HISTORY) if this check is ever
   * out of date.
   */
  /**
   * "This property has history" — and the way out of it, which is to archive.
   * Used both when the records are visible here and when the database refuses
   * the delete itself (HAS_HISTORY), so either way the landlord is offered
   * the thing they can do rather than only told what they cannot.
   */
  function offerArchive(house, data, reason) {
    var archived = !!house.archived_at;
    return U.modal({
      slim: true,
      title: 'This property has history',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
        U.esc(reason + ' ' +
          (archived
            ? 'It stays archived, out of your lists, with its records kept.'
            : 'Archive it instead: it leaves your lists and your plan count, and its ' +
              'records are kept.')) +
        '</p>',
      submitLabel: archived ? false : 'Archive instead',
      cancelLabel: 'Close',
      onSubmit: function () { return true; },
    }).then(function (r) {
      return r ? archiveProperty(house, data) : null;
    });
  }

  function deleteProperty(house, data) {
    var hist = houseHistory(house, data);
    if (hist.tenants.length || hist.payments.length) {
      return offerArchive(house, data,
        house.name + ' has ' + plural(hist.tenants.length, 'tenant') + ' and ' +
        plural(hist.payments.length, 'payment') + ' on record, so it cannot be ' +
        'deleted — that would destroy receipts.');
    }

    var rooms = hist.rooms.length;
    return U.modal({
      slim: true,
      title: 'Delete ' + house.name + ' permanently?',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
        U.esc('This removes the property' + (rooms ? ' and its ' + plural(rooms, 'room') : '') +
          ', together with its utility types and any utility bills recorded for it. ' +
          'No tenant or payment was ever recorded here, so no receipt is lost. ' +
          'This cannot be undone.') +
        '</p>',
      submitLabel: 'Delete permanently',
      busyLabel: 'Deleting…',
      danger: true,
      errorLabel: 'Could not delete',
      onSubmit: function () {
        return TVData.deleteHouse(house.id).then(function () {
          U.tvOk(house.name + ' deleted.', 'Deleted');
          return { deleted: true };
        }).catch(function (err) {
          var info = errorInfo(err);
          /* The database knows of a record this page did not: hand over to
             the archive offer instead of a dead end. */
          if (info.code === 'HAS_HISTORY') return { history: info.message };
          throw cleanError(err);
        });
      },
    }).then(function (r) {
      if (!r) return null;
      if (r.history) {
        return offerArchive(house, data, r.history + (/[.!?]$/.test(r.history) ? '' : '.'));
      }
      return true;
    });
  }

  /* ---------------------------------------------------------------------
     ROOMS
     --------------------------------------------------------------------- */
  function addRoom(data, houseId) {
    if (!liveHouses(data).length) return noPropertyYet();
    if (houseId && !isLiveHouse(data, houseId)) {
      return notice('Property not available',
        'That property is archived or no longer exists. Restore it from the Archived list ' +
        'on the Properties page before adding rooms to it.');
    }
    return planAllows('rooms', 1, data).then(function (ok) {
      return ok ? addRoomForm(data, houseId) : null;
    });
  }

  function addRoomForm(data, houseId) {
    return U.modal({
      title: 'Add a room',
      subtitle: 'Rooms are what you let. Each one has its own rent.',
      submitLabel: 'Save room',
      fields: [
        { name: 'house_id', label: 'Property', type: 'select', required: true,
          span: 'full', options: houseOptions(data), value: houseId || liveHouses(data)[0].id },
        { name: 'room_number', label: 'Room / unit number', required: true,
          placeholder: 'e.g. A-101' },
        { name: 'floor', label: 'Floor', placeholder: 'e.g. Ground' },
        { name: 'rent_amount', label: 'Monthly rent', type: 'money', required: true,
          placeholder: '280000', suffix: 'TZS' },
        { name: 'deposit_amount', label: 'Security deposit', type: 'money',
          placeholder: '280000', suffix: 'TZS' },
        { name: 'status', label: 'Status', type: 'select', options: ROOM_STATUSES, value: 'vacant' },
        { name: 'description', label: 'Features', placeholder: 'e.g. Self-contained, balcony' },
      ],
      onSubmit: function (v) {
        return TVData.addRoom(v).then(function (row) {
          U.tvOk('Room ' + row.room_number + ' added.');
          return row;
        }).catch(saveFailed);
      },
    });
  }

  function editRoom(data, room) {
    return U.modal({
      title: 'Edit room',
      subtitle: room.room_number + ' · ' + room.houseName,
      submitLabel: 'Save changes',
      fields: [
        { name: 'room_number', label: 'Room / unit number', required: true, value: room.room_number },
        { name: 'floor', label: 'Floor', value: room.floor || '' },
        { name: 'rent_amount', label: 'Monthly rent', type: 'money', required: true,
          value: Number(room.rent_amount || 0), suffix: 'TZS' },
        { name: 'deposit_amount', label: 'Security deposit', type: 'money',
          value: Number(room.deposit_amount || 0), suffix: 'TZS' },
        { name: 'status', label: 'Status', type: 'select', options: ROOM_STATUSES,
          value: room.status, span: 'full',
          hint: room.tenant
            ? 'This room has an active tenant. Vacate them before marking it vacant.'
            : '',
          validate: function (value) {
            if (room.tenant && value !== 'occupied') {
              return 'Vacate ' + room.tenant.fullName + ' before changing this.';
            }
            return null;
          } },
        { name: 'description', label: 'Features', span: 'full', value: room.description || '' },
      ],
      onSubmit: function (v) {
        return TVData.updateRoom(room.id, v).then(function (row) {
          U.tvOk('Room updated.');
          return row;
        }).catch(rethrowClean);
      },
    });
  }

  function deleteRoom(room) {
    if (room.tenant) {
      return U.modal({
        slim: true,
        title: 'Room is occupied',
        body:
          '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
          U.esc(room.tenant.fullName) +
          ' is currently living in ' + U.esc(room.room_number) +
          '. Vacate them first, then the room can be deleted.</p>',
        submitLabel: false,
        cancelLabel: 'Close',
      });
    }
    return U.confirm({
      title: 'Delete room ' + room.room_number + '?',
      message: 'This removes the room from ' + room.houseName + '. This cannot be undone.',
      confirmLabel: 'Delete room',
      busyLabel: 'Deleting…',
      onConfirm: function () {
        return TVData.deleteRoom(room.id).then(function () {
          U.tvOk('Room deleted.', 'Deleted');
        }).catch(rethrowClean);
      },
    });
  }

  /* ---------------------------------------------------------------------
     TENANTS
     --------------------------------------------------------------------- */
  function noPropertyYet() {
    return U.modal({
      slim: true,
      title: 'Add a property first',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
        'Rooms and tenants belong to a property, so start by adding one.</p>',
      submitLabel: 'Add a property',
      cancelLabel: 'Not now',
      onSubmit: function () {
        return true;
      },
    }).then(function (r) {
      return r ? addProperty() : null;
    });
  }

  /**
   * Assign a tenant to a vacant room.
   * The room dropdown repopulates when the property changes and auto-fills the
   * agreed rent from the room, which is what a landlord expects and what the
   * Flutter dialog does.
   */
  /** Rooms a tenant can be put into: vacant or reserved, nobody living there. */
  function lettableRooms(data, houseId) {
    return data.rooms.filter(function (r) {
      return r.house_id === houseId && !r.tenant &&
        (r.status === 'vacant' || r.status === 'reserved');
    });
  }

  /**
   * Why a particular room cannot take a tenant, as a dialog — or null when it
   * can. The room picker only lists lettable rooms, so a room handed in from a
   * card or a row menu that is not one of them would otherwise be swapped
   * silently for the first room in the list, and the tenant would be
   * assigned somewhere the landlord never chose.
   */
  function roomRefusal(data, room, opts) {
    if (!room) {
      return notice('Room not found',
        'That room no longer exists. Reload the page and try again.');
    }
    var name = 'Room ' + room.room_number;
    if (!isLiveHouse(data, room.house_id)) {
      return notice('Property archived',
        name + ' belongs to a property that is archived. Restore the property from the ' +
        'Archived list on the Properties page first.');
    }
    if (room.tenant) {
      return notice('Room is occupied',
        name + ' already has a tenant, ' + room.tenant.fullName + '. Vacate them first.');
    }
    if (room.status === 'occupied') {
      return notice('Room is marked occupied',
        name + ' is marked occupied. If nobody lives there, mark it vacant from the room ' +
        'menu first.');
    }
    if (room.status === 'maintenance') {
      return U.modal({
        slim: true,
        title: name + ' is under maintenance',
        body:
          '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
          'This room is under maintenance. Mark it vacant first.</p>',
        submitLabel: 'Mark vacant and continue',
        busyLabel: 'Updating…',
        cancelLabel: 'Close',
        onSubmit: function () {
          return TVData.updateRoom(room.id, { status: 'vacant' })
            .then(function () { return TVData.load(true); })
            .catch(rethrowClean);
        },
      }).then(function (fresh) {
        if (!fresh) return null;
        /* Carry on with the room the landlord picked, now that it is free.
           Resolve truthy even if they then cancel, so the page redraws the
           room's new status. */
        return assignTenant(fresh, opts).then(function (r) { return r || true; });
      });
    }
    return null;
  }

  function assignTenant(data, opts) {
    opts = opts || {};
    if (!liveHouses(data).length) return noPropertyYet();

    var vacantRoomsIn = function (houseId) { return lettableRooms(data, houseId); };

    var initialHouse = liveHouses(data)[0].id;
    var seed = null;
    if (opts.roomId) {
      seed = data.roomById[opts.roomId] || null;
      var refused = roomRefusal(data, seed, opts);
      if (refused) return refused;
      initialHouse = seed.house_id;
    } else if (opts.houseId) {
      var house = data.houseById[opts.houseId];
      if (!house || !isLiveHouse(data, opts.houseId)) {
        return notice('Property not available',
          'That property is archived or no longer exists. Restore it from the Archived ' +
          'list on the Properties page first.');
      }
      if (!vacantRoomsIn(opts.houseId).length) {
        /* Not quietly swapped for another property with space: the landlord
           asked for this one. */
        return U.modal({
          slim: true,
          title: 'No vacant rooms in ' + house.name,
          body:
            '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
            'Every room in ' + U.esc(house.name) + ' is occupied, reserved for someone or ' +
            'under maintenance. Add a room, or vacate a tenant, then try again.</p>',
          submitLabel: 'Add a room',
          cancelLabel: 'Close',
          onSubmit: function () { return true; },
        }).then(function (r) {
          return r ? addRoom(data, opts.houseId) : null;
        });
      }
      initialHouse = opts.houseId;
    }

    var available = vacantRoomsIn(initialHouse);
    if (!available.length && !seed) {
      var withVacancies = liveHouses(data).filter(function (h) {
        return vacantRoomsIn(h.id).length;
      });
      if (!withVacancies.length) {
        return U.modal({
          slim: true,
          title: 'No vacant rooms',
          body:
            '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
            'Every room is occupied, reserved or under maintenance. Add a room, ' +
            'or vacate an existing tenant, then try again.</p>',
          submitLabel: 'Add a room',
          cancelLabel: 'Close',
          onSubmit: function () { return true; },
        }).then(function (r) {
          return r ? addRoom(data) : null;
        });
      }
      initialHouse = withVacancies[0].id;
      available = vacantRoomsIn(initialHouse);
    }

    function roomOptions(rooms) {
      return rooms.map(function (r) {
        return {
          value: r.id,
          label: r.room_number +
            (Number(r.rent_amount) > 0 ? ' — ' + U.tzs(r.rent_amount) + '/month' : ' — rent not set') +
            (r.status === 'reserved' ? ' (reserved)' : ''),
        };
      });
    }

    var startRoom = (seed && seed.id) || (available[0] && available[0].id) || '';

    /* Rooms are provisioned unpriced, so a room's rent of 0 means "not set",
       not "free". Leave the field empty rather than pre-fill a 0 that would
       be accepted as the agreed rent. */
    function roomRent(room) {
      var rent = Number(room && room.rent_amount || 0);
      return rent > 0 ? rent : '';
    }
    var startRent = startRoom ? roomRent(data.roomById[startRoom]) : '';

    return U.modal({
      wide: true,
      title: 'Add a tenant',
      subtitle: 'Assign someone to a vacant room and start their rent clock.',
      submitLabel: 'Add tenant',
      busyLabel: 'Adding…',
      fields: [
        { name: 'house_id', label: 'Property', type: 'select', required: true,
          options: houseOptions(data), value: initialHouse },
        { name: 'room_id', label: 'Room', type: 'select', required: true,
          options: roomOptions(available), value: startRoom },
        { name: 'first_name', label: 'First name', required: true, placeholder: 'Asha' },
        { name: 'last_name', label: 'Last name', required: true, placeholder: 'Mwinyi' },
        { name: 'phone', label: 'Phone number', type: 'tel', placeholder: '0754 118 220',
          hint: 'Used for rent reminders by SMS and WhatsApp.' },
        { name: 'email', label: 'Email address', type: 'email', placeholder: 'asha@example.co.tz' },
        { name: 'monthly_rent', label: 'Agreed monthly rent', type: 'money', required: true,
          value: startRent, suffix: 'TZS',
          hint: 'What you agreed with this tenant. It cannot be changed once rent ' +
            'payments are recorded.',
          validate: function (v) {
            return Number(v) > 0 ? null : 'Enter the agreed monthly rent. It must be more than zero.';
          } },
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: todayInput(),
          hint: 'The day you hand over the room. Rent falls due on this same ' +
            'day every month.' },
        { name: 'due_day_preview', label: 'Rent will be due', type: 'static', value: '—' },
        { name: 'national_id', label: 'National ID', placeholder: 'Optional' },
        { name: 'emergency_contact', label: 'Emergency contact', placeholder: 'Name and phone' },
      ],
      onRender: function (form) {
        var houseSel = form.querySelector('[name="house_id"]');
        var roomSel = form.querySelector('[name="room_id"]');
        var rentInput = form.querySelector('[name="monthly_rent"]');
        var startInput = form.querySelector('[name="start_date"]');
        var duePreview = form.querySelector('[data-field="due_day_preview"] p');

        /* The due day is not a question — it is the start date read back, so
           the landlord can see the consequence of the date they picked before
           they commit to it. */
        function showDueDay() {
          var start = TVData.parseDate(startInput.value);
          duePreview.textContent = start ? dueDayPhrase(start.getDate()) : '—';
        }
        startInput.addEventListener('change', showDueDay);
        startInput.addEventListener('input', showDueDay);
        showDueDay();

        houseSel.addEventListener('change', function () {
          var rooms = vacantRoomsIn(houseSel.value);
          roomSel.innerHTML = rooms.length
            ? roomOptions(rooms)
                .map(function (o) {
                  return '<option value="' + U.esc(o.value) + '">' + U.esc(o.label) + '</option>';
                })
                .join('')
            : '<option value="">No vacant rooms in this property</option>';
          roomSel.dispatchEvent(new Event('change'));
        });

        roomSel.addEventListener('change', function () {
          var room = data.roomById[roomSel.value];
          /* Only overwrite the rent while the landlord has not typed their own. */
          if (room && (!rentInput.value || rentInput.dataset.auto !== 'no')) {
            rentInput.value = roomRent(room);
          }
        });
        rentInput.addEventListener('input', function () {
          rentInput.dataset.auto = 'no';
        });

        /* Belt and braces: the room handed in must be the room selected. */
        if (seed && roomSel.value !== String(seed.id)) roomSel.value = seed.id;
      },
      onSubmit: function (v) {
        var room = data.roomById[v.room_id];
        if (!room) throw new Error('Choose a room for this tenant.');
        if (room.house_id !== v.house_id) {
          throw new Error('That room is not in the property you chose. Pick the room again.');
        }
        if (!(Number(v.monthly_rent) > 0)) {
          throw new Error('Enter the agreed monthly rent. It must be more than zero.');
        }
        return TVData.assignTenant(v).then(function (row) {
          U.tvOk(row.first_name + ' ' + row.last_name + ' added.');
          return row;
        }).catch(rethrowClean);
      },
    });
  }

  /** Has any rent been recorded against this tenancy? Then its rent is fixed. */
  function hasRentPayments(tenant) {
    return (tenant.payments || []).some(isRentPayment);
  }

  function editTenant(tenant) {
    /* Rent is not stored per month: every month of the tenancy is billed at
       today's monthly_rent. Changing it after payments exist would re-price
       months already paid for, and a tenant who is up to date would suddenly
       read as months behind. Until rent periods exist, it stays put. */
    var rentLocked = hasRentPayments(tenant);

    return U.modal({
      wide: true,
      title: 'Edit tenant',
      subtitle: tenant.fullName + ' · ' + tenant.roomNumber,
      submitLabel: 'Save changes',
      fields: [
        { name: 'first_name', label: 'First name', required: true, value: tenant.first_name },
        { name: 'last_name', label: 'Last name', required: true, value: tenant.last_name },
        { name: 'phone', label: 'Phone number', type: 'tel', value: tenant.phone || '' },
        { name: 'email', label: 'Email address', type: 'email', value: tenant.email || '' },
        { name: 'monthly_rent', label: 'Monthly rent', type: 'money', required: !rentLocked,
          value: Number(tenant.monthly_rent || 0) || '', suffix: 'TZS',
          disabled: rentLocked,
          hint: rentLocked
            ? 'Rent can\'t be changed after payments are recorded, because it would ' +
              're-price past months. To change it, vacate and re-assign the tenant at ' +
              'the new rent.'
            : '',
          validate: function (v) {
            if (rentLocked) return null;
            return Number(v) > 0 ? null : 'Enter the monthly rent. It must be more than zero.';
          } },
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: TVData.toDateInput(tenant.start_date),
          hint: 'Changing this changes both how much rent is owed and the day ' +
            'it falls due.' },
        { name: 'due_day_preview', label: 'Rent is due', type: 'static',
          value: dueDayPhrase(tenant.rentDueDay || tenant.rent_due_day || 1) },
        { name: 'paid_through_preview', label: 'Rent paid through', type: 'static',
          value: tenant.paidThrough
            ? U.date(tenant.paidThrough) + ' · ' + tenant.monthsPaid +
              (tenant.monthsPaid === 1 ? ' month paid' : ' months paid')
            : '—' },
        { name: 'national_id', label: 'National ID', value: tenant.national_id || '' },
        { name: 'emergency_contact', label: 'Emergency contact',
          value: tenant.emergency_contact || '' },
      ],
      onRender: function (form) {
        var startInput = form.querySelector('[name="start_date"]');
        var duePreview = form.querySelector('[data-field="due_day_preview"] p');

        startInput.addEventListener('input', function () {
          var start = TVData.parseDate(startInput.value);
          duePreview.textContent = start ? dueDayPhrase(start.getDate()) : '—';
        });
      },
      onSubmit: function (v) {
        /* rent_due_day is derived from start_date by the tenants_sync_due_day
           trigger (migration 0011), and lease_end_date belongs to vacating, not
           to editing — neither is ours to send. A locked rent is not sent at
           all, so nothing can re-price the tenancy by accident. */
        if (rentLocked) delete v.monthly_rent;
        return TVData.updateTenant(tenant.id, v).then(function (row) {
          U.tvOk('Tenant updated.');
          return row;
        }).catch(rethrowClean);
      },
    });
  }

  /**
   * Vacating ends the rent clock; it does not end what is owed. Rent arrears
   * are on the tenant's own record, but utility shares live on the bills, so
   * they are looked up here — this is the last moment the landlord is
   * guaranteed to be looking.
   */
  function vacateTenant(tenant) {
    var owing = tenant.balanceDue;
    var lead =
      'Room ' + tenant.roomNumber + ' becomes vacant and can be let again. ' +
      'Their payment history is kept.' +
      (owing > 0
        ? ' Note they still owe ' + U.tzs(owing) + ' in rent — that balance stays on record.'
        : '');

    return U.modal({
      slim: true,
      title: 'Vacate ' + tenant.fullName + '?',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' + U.esc(lead) + '</p>' +
        '<p data-utility style="font-size:13px;color:var(--text-3);line-height:1.55;' +
          'margin-top:var(--s3)">Checking their utility bills…</p>',
      submitLabel: 'Vacate tenant',
      busyLabel: 'Vacating…',
      danger: true,
      errorLabel: 'Could not vacate',
      onRender: function (form, api) {
        var line = form.querySelector('[data-utility]');
        var btn = api.submitBtn;
        var answered = false;
        /* Held until the check answers, so the warning is read before the
           click rather than after it. */
        if (btn) btn.disabled = true;

        function enable() {
          if (btn && btn.getAttribute('aria-busy') !== 'true') btn.disabled = false;
        }

        function show(text, warn) {
          answered = true;
          enable();
          if (!line || !line.isConnected) return;
          if (!text) { line.remove(); return; }
          line.textContent = text;
          line.style.color = warn ? 'var(--danger)' : 'var(--text-3)';
        }

        /* Never hold the button hostage to a slow network. */
        setTimeout(function () {
          if (answered) return;
          enable();
          if (line && line.isConnected) line.textContent = 'Still checking their utility bills…';
        }, 6000);

        utilityOwingFor(tenant)
          .then(function (info) {
            show(info.total > 0
              ? 'They also have ' + plural(info.count, 'unpaid utility share') +
                ' totalling ' + U.tzs(info.total) + '. Those stay on the bills after ' +
                'they move out — collect them before they go.'
              : '', true);
          })
          .catch(function () {
            show('Could not check their utility bills just now.', false);
          });
      },
      onSubmit: function () {
        return TVData.vacateTenant(tenant.id).then(function () {
          U.tvOk(tenant.fullName + ' vacated. Room ' + tenant.roomNumber + ' is now free.');
          return true;
        }).catch(rethrowClean);
      },
    }).then(function (r) {
      return r !== null;
    });
  }

  /* ---------------------------------------------------------------------
     PAYMENTS
     --------------------------------------------------------------------- */
  /** "Asha Mwinyi — 104 (owes TZS 280,000)", or "(moved out …)" for a past tenant. */
  function tenantOptionLabel(t) {
    var room = t.roomNumber && t.roomNumber !== '—' ? ' — ' + t.roomNumber : '';
    var owes = t.balanceDue > 0 ? 'owes ' + U.tzs(t.balanceDue) : '';
    if (t.status !== 'active') {
      return t.fullName + room + ' (moved out' + (owes ? ', ' + owes : '') + ')';
    }
    return t.fullName + room + (owes ? ' (' + owes + ')' : ' (up to date)');
  }

  /**
   * Record a payment against one tenant.
   *
   * record_payment (migration 0007) takes any of the landlord's tenants,
   * moved out or not, which is what lets arrears be collected after someone
   * has left. So a tenant handed in by a row menu is always one of the
   * options — even when they are no longer active — and the dialog never
   * substitutes somebody else. It used to: the options held active tenants
   * only, the browser fell back to the first of them, and the payment and its
   * receipt went to the wrong person.
   */
  function recordPayment(data, opts) {
    opts = opts || {};
    var preset = opts.tenantId ? data.tenantById[opts.tenantId] : null;
    if (opts.tenantId && !preset) {
      return notice('Tenant not found',
        'We could not find that tenant. Reload the page and try again.');
    }

    var candidates = data.activeTenants.slice();
    if (preset && !candidates.some(function (t) { return t.id === preset.id; })) {
      candidates.unshift(preset);
    }

    if (!candidates.length) {
      return U.modal({
        slim: true,
        title: 'No active tenants',
        body:
          '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
          'Add a tenant to a room before recording rent.</p>',
        submitLabel: 'Add a tenant',
        cancelLabel: 'Close',
        onSubmit: function () { return true; },
      }).then(function (r) {
        return r ? assignTenant(data) : null;
      });
    }

    var tenant = preset || candidates[0];
    var selected = tenant.id;
    var movedOut = tenant.status !== 'active';

    function amountFor(t) {
      /* Default to what they owe; if they are square, default to one month —
         unless they have moved out, when there is no next month to pay. */
      if (t.balanceDue > 0) return t.balanceDue;
      return t.status === 'active' && Number(t.monthly_rent) > 0 ? Number(t.monthly_rent) : '';
    }

    return U.modal({
      title: 'Record a payment',
      subtitle: movedOut
        ? tenant.fullName + ' has moved out. Record what they paid towards what they owe.'
        : 'Issues a numbered receipt you can print or share.',
      submitLabel: 'Record & issue receipt',
      busyLabel: 'Recording…',
      fields: [
        { name: 'tenant_id', label: 'Tenant', type: 'select', required: true, span: 'full',
          value: selected,
          options: candidates.map(function (t) {
            return { value: t.id, label: tenantOptionLabel(t) };
          }) },
        { name: 'amount', label: 'Amount paid', type: 'money', required: true,
          value: amountFor(tenant), suffix: 'TZS',
          validate: function (v) {
            return Number(v) > 0 ? null : 'Enter an amount greater than zero.';
          } },
        { name: 'payment_method', label: 'Paid by', type: 'select', required: true,
          options: METHODS, value: 'cash' },
        { name: 'payment_type', label: 'This payment is for', type: 'select',
          options: PAYMENT_TYPES, value: 'rent' },
        { name: 'payment_date', label: 'Date received', type: 'date', value: todayInput() },
        { name: 'reference', label: 'Reference', span: 'full',
          placeholder: 'e.g. MPESA-QW892 or bank slip number' },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 'full',
          placeholder: 'e.g. Rent for October 2026' },
      ],
      onRender: function (form) {
        var tenantSel = form.querySelector('[name="tenant_id"]');
        var amountInput = form.querySelector('[name="amount"]');
        /* The tenant handed in is the tenant selected — never a fallback. */
        if (tenantSel.value !== String(selected)) tenantSel.value = selected;
        tenantSel.addEventListener('change', function () {
          var t = data.tenantById[tenantSel.value];
          if (t && amountInput.dataset.auto !== 'no') amountInput.value = amountFor(t);
        });
        amountInput.addEventListener('input', function () {
          amountInput.dataset.auto = 'no';
        });
      },
      onSubmit: function (v) {
        if (!v.tenant_id || !data.tenantById[v.tenant_id]) {
          throw new Error('Choose the tenant this payment is from.');
        }
        v.payment_date = v.payment_date
          ? new Date(v.payment_date + 'T12:00:00').toISOString()
          : new Date().toISOString();
        return TVData.recordPayment(v).then(function (row) {
          U.tvOk('Payment recorded. Receipt ' + row.receipt_number + '.');
          return row;
        }).catch(rethrowClean);
      },
    }).then(function (payment) {
      if (!payment) return null;
      /* Show the receipt straight away — that is the point of recording it.
         This is also the one moment the rent balance after this payment is
         certainly known: it is the balance right now. */
      return TVData.load(true).then(function (fresh) {
        var shown = fresh.payments.find(function (p) { return p.id === payment.id; }) || payment;
        var payer = fresh.tenantById[payment.tenant_id];
        var after = payer && (payment.payment_type || 'rent') === 'rent'
          ? Number(payer.balanceDue || 0)
          : null;
        return showReceipt(shown, { balanceAfter: after })
          .then(function () { return payment; });
      }, function () {
        /* The payment is saved; a failed refresh must not hide its receipt. */
        return showReceipt(payment).then(function () { return payment; });
      });
    });
  }

  /**
   * The amount written out in words, the way a rent receipt in Tanzania is
   * expected to carry it. It is not decoration: the figure can be altered with
   * a pen on a printed copy, the words are much harder to change, which is the
   * whole reason receipts have carried both for a century.
   */
  var ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
    'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy',
    'eighty', 'ninety'];

  function under1000(x) {
    var out = '';
    if (x >= 100) {
      out += ONES[Math.floor(x / 100)] + ' hundred';
      x %= 100;
      if (x) out += ' and ';
    }
    if (x >= 20) {
      out += TENS[Math.floor(x / 10)];
      x %= 10;
      if (x) out += '-' + ONES[x];
    } else if (x > 0) {
      out += ONES[x];
    }
    return out;
  }

  function amountInWords(value) {
    var total = Math.abs(Number(value) || 0);
    var whole = Math.floor(total);
    /* Round the cents rather than truncate, so 0.999 does not read as 99/100. */
    var cents = Math.round((total - whole) * 100);
    if (cents === 100) { whole += 1; cents = 0; }

    var parts = [];
    var scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
    var rest = whole;
    for (var i = 0; i < scales.length; i++) {
      var count = Math.floor(rest / scales[i][0]);
      if (count) {
        parts.push(under1000(count) + ' ' + scales[i][1]);
        rest %= scales[i][0];
      }
    }
    if (rest) parts.push(under1000(rest));

    var words = parts.length ? parts.join(' ') : 'zero';
    /* "One shillings only" on a document someone keeps is the kind of detail
       that makes the whole thing look automated and careless. */
    words += (whole === 1 && !cents) ? ' shilling' : ' shillings';
    if (cents) words += ' and ' + cents + '/100';
    words = words.charAt(0).toUpperCase() + words.slice(1) + ' only';
    return words;
  }

  /* -------------------------------------------------------------------
     CODE 128B — a real barcode, not a picture of one.

     The receipt used to carry a hardcoded run of pipe characters that was
     identical on every receipt and scannable by nothing. The thermal-receipt
     look wants a barcode at the foot, so this encodes the actual receipt
     number: point a scanner at a printed receipt and it reads back
     "REC-20260915-0007".

     Code set B covers ASCII 32-126, which is everything a receipt number uses.
     Each value is six alternating bar/space widths (the stop code has seven),
     and the check character is (104 + sum of position x value) mod 103.
     ------------------------------------------------------------------- */
  var CODE128 = (
    '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
    '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
    '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112'
  ).split(' ');

  var CODE128_START_B = 104;
  var CODE128_STOP = 106;

  /** The bar/space widths for one string, start and check character included. */
  function code128Widths(text) {
    var values = [CODE128_START_B];
    var sum = CODE128_START_B;
    for (var i = 0; i < text.length; i++) {
      var v = text.charCodeAt(i) - 32;
      if (v < 0 || v > 94) v = 0; /* outside set B — print a space rather than fail */
      values.push(v);
      sum += v * (i + 1);
    }
    values.push(sum % 103);
    values.push(CODE128_STOP);

    var widths = [];
    values.forEach(function (v) {
      CODE128[v].split('').forEach(function (d) { widths.push(Number(d)); });
    });
    return widths;
  }

  /**
   * The barcode as inline SVG — crisp at any size, and it survives a printer's
   * "ignore background colours" setting because the bars are filled shapes
   * rather than a background image.
   */
  function barcodeSvg(text, moduleWidth, height) {
    var m = moduleWidth || 1.4;
    var h = height || 44;
    var widths = code128Widths(text);
    var x = 0;
    var rects = '';
    for (var i = 0; i < widths.length; i++) {
      var w = widths[i] * m;
      if (i % 2 === 0) {           /* even index = bar, odd = space */
        rects += '<rect x="' + x.toFixed(2) + '" y="0" width="' + w.toFixed(2) +
          '" height="' + h + '"/>';
      }
      x += w;
    }
    return (
      '<svg class="rc-barcode-svg" viewBox="0 0 ' + x.toFixed(2) + ' ' + h + '" ' +
        'width="' + x.toFixed(2) + '" height="' + h + '" ' +
        'preserveAspectRatio="xMidYMid meet" role="img" ' +
        'aria-label="Barcode for receipt ' + U.esc(text) + '">' +
        '<rect x="0" y="0" width="' + x.toFixed(2) + '" height="' + h + '" fill="#fff"/>' +
        '<g fill="currentColor">' + rects + '</g>' +
      '</svg>'
    );
  }

  /**
   * The receipt a tenant is handed or sent.
   *
   * Two things drive this layout. First, the issuer is the LANDLORD, not us —
   * the letterhead is the property, and Tenant Vision appears once at the foot
   * as the system that recorded it. A tenant receiving a receipt branded by
   * their landlord's software would have no idea who it was from.
   *
   * Second, every fact appears exactly once. The previous version stated the
   * status twice, the payment method twice, the amount twice and the payment
   * type twice across six stacked coloured boxes, which is what made it read
   * as a form rather than a document. Here one number is large and everything
   * else is a quiet row beneath it.
   *
   * Printing is isolated by the @media print rules in tv.css.
   */
  /**
   * The tenant's rent balance after a receipt reopened later — but only when
   * it can be known, which is when this is their latest rent payment and no
   * rent has fallen due since it was made. Then today's balance IS the balance
   * after this payment. Anything else would print a figure that was never
   * true on the day, so the line is left off instead.
   */
  function knownRentBalanceAfter(payment) {
    var t = payment.tenant;
    if (!t || t.status !== 'active' || !isRentPayment(payment)) return null;
    if (typeof TVData.dueDayOf !== 'function' || typeof TVData.effectiveDueDay !== 'function') {
      return null;
    }

    var latest = (t.payments || []).filter(isRentPayment).sort(function (a, b) {
      var d = new Date(b.payment_date) - new Date(a.payment_date);
      return d || (new Date(b.created_at || 0) - new Date(a.created_at || 0));
    })[0];
    if (!latest || latest.id !== payment.id) return null;

    /* The most recent due date on or before today. */
    var now = new Date();
    var dueDay = TVData.dueDayOf(t);
    var y = now.getFullYear();
    var m = now.getMonth();
    if (now.getDate() < TVData.effectiveDueDay(dueDay, y, m)) {
      m -= 1;
      if (m < 0) { m = 11; y -= 1; }
    }
    var lastDue = new Date(y, m, TVData.effectiveDueDay(dueDay, y, m));
    var paidOn = TVData.parseDate(payment.payment_date);
    if (!paidOn || paidOn < lastDue) return null;

    return Number(t.balanceDue || 0);
  }

  function showReceipt(payment, opts) {
    opts = opts || {};
    var status = payment.status || 'completed';
    var isVoid = status === 'cancelled';
    var isRent = (payment.payment_type || 'rent') === 'rent';
    var balanceAfter = null;
    if (isRent && status === 'completed') {
      balanceAfter = opts.balanceAfter != null ? opts.balanceAfter : knownRentBalanceAfter(payment);
    }
    var receiptNo = payment.receipt_number || ('REC-' + String(payment.id || '').replace(/-/g, '').slice(0, 8).toUpperCase());
    var paymentDate = payment.payment_date ? new Date(payment.payment_date) : new Date();
    var dateFormatted = U.date(paymentDate);
    var timeFormatted = !isNaN(paymentDate.getTime())
      ? paymentDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    var tenantName = payment.tenantName || (payment.tenant ? payment.tenant.fullName : 'Valued Tenant');
    var tenantPhone = (payment.tenant && payment.tenant.phone) || '—';
    /* The receipt describes where the money was paid: the payment's own
       house and room first, never wherever the tenant happens to be now — a
       vacated tenant has no room at all. */
    var house = payment.house || (payment.tenant && payment.tenant.house) || null;
    var houseName = payment.houseName && payment.houseName !== '—'
      ? payment.houseName
      : (house && house.name) || 'Property';
    var roomNo = payment.roomNumber && payment.roomNumber !== '—'
      ? 'Room ' + payment.roomNumber
      : 'Premises';
    var propertyLoc = (house && (house.location || house.address)) || 'Tanzania';
    var methodLabel = U.label(payment.payment_method || 'cash');
    var typeLabel = U.label(payment.payment_type || 'rent');
    var amountFormatted = U.tzs(payment.amount);
    var propertyAddress = (house && house.address) || '';

    /* One printed ledger row: label left, value right, dot leaders between —
       the line a cash register prints. Only for facts that exist; an empty
       "Reference" label with a dash beside it is noise on a document someone
       keeps. */
    function fact(label, value) {
      if (!value) return '';
      return (
        '<div class="rc-line">' +
          '<span class="rc-k">' + U.esc(label) + '</span>' +
          '<span class="rc-dots" aria-hidden="true"></span>' +
          '<span class="rc-v">' + value + '</span>' +
        '</div>'
      );
    }

    var receiptHtml =
      '<div class="receipt-paper">' +
      '<div class="receipt">' +

        /* Letterhead, centred the way a till prints it. The property is the
           issuer — this is a document from a landlord to their tenant, not
           from us to either of them. */
        '<header class="rc-head">' +
          '<h3>' + U.esc(houseName) + '</h3>' +
          (propertyAddress ? '<p>' + U.esc(propertyAddress) + '</p>' : '') +
          (propertyLoc && propertyLoc !== propertyAddress
            ? '<p>' + U.esc(propertyLoc) + '</p>' : '') +
        '</header>' +

        '<div class="rc-rule"></div>' +

        '<div class="rc-block">' +
          fact('Receipt', '<span class="rc-mono">' + U.esc(receiptNo) + '</span>') +
          fact('Date', U.esc(dateFormatted) +
            (timeFormatted ? ' ' + U.esc(timeFormatted) : '')) +
        '</div>' +

        '<div class="rc-rule"></div>' +

        /* The kind of payment heads the document: a deposit receipt and a
           rent receipt are not the same promise. */
        '<p class="rc-doctype">' + U.esc(typeLabel) + ' receipt</p>' +

        '<div class="rc-rule"></div>' +

        '<div class="rc-block">' +
          fact('Received from', U.esc(tenantName)) +
          fact('For', U.esc(typeLabel) + ' &middot; ' + U.esc(roomNo)) +
          fact('Method', U.esc(methodLabel)) +
          fact('Reference', payment.reference
            ? '<span class="rc-mono">' + U.esc(payment.reference) + '</span>' : '') +
          fact('Contact', tenantPhone && tenantPhone !== '—'
            ? U.esc(U.phone(tenantPhone)) : '') +
        '</div>' +

        (payment.notes
          ? '<div class="rc-rule"></div>' +
            '<p class="rc-note">' + U.esc(payment.notes) + '</p>'
          : '') +

        /* The total, under the double rule a receipt always puts above it. */
        '<div class="rc-total">' +
          '<div class="rc-total-line">' +
            '<span>' + (isVoid ? 'Amount (void)' : 'Total paid') + '</span>' +
            '<span class="rc-amount">' +
              '<span class="cur">TZS</span>' + U.money(payment.amount) +
            '</span>' +
          '</div>' +
          '<p class="rc-words">' + U.esc(amountInWords(payment.amount)) + '</p>' +
        '</div>' +

        (balanceAfter != null
          ? '<div class="rc-block" style="margin-top:10px">' +
              fact('Balance after this payment', U.esc(U.tzs(balanceAfter))) +
            '</div>'
          : '') +

        /* It records money received — not that the tenant owes nothing. A
           part payment is still a payment, and saying "paid in full" on it
           was a promise the receipt could not keep. */
        (isVoid
          ? '<p class="rc-stamp" style="border-color:var(--danger);color:var(--danger)">' +
              'Void — payment cancelled</p>'
          : '<p class="rc-stamp">' +
              (status === 'completed' ? 'Payment received' : U.esc(U.label(status))) + '</p>') +

        '<div class="rc-sign">' +
          '<span class="rc-sign-rule"></span>' +
          '<span class="rc-sign-label">For and on behalf of ' +
            U.esc(houseName) + '</span>' +
        '</div>' +

        /* A scannable Code 128 of the receipt number, not decoration. */
        '<div class="rc-barcode">' +
          barcodeSvg(receiptNo) +
          '<span class="rc-barcode-text">' + U.esc(receiptNo) + '</span>' +
        '</div>' +

        '<p class="rc-colophon">Recorded in Tenant Vision</p>' +
      '</div>' +
      '</div>';

    return U.modal({
      wide: true,
      title: isVoid ? 'Void receipt' : typeLabel + ' receipt',
      subtitle: (isVoid ? 'Cancelled payment from ' : 'Official record for ') +
        tenantName + ' · ' + amountFormatted,
      submitLabel: false,
      cancelLabel: 'Close',
      extraFoot:
        '<button class="btn btn-primary" type="button" data-print>' +
        U.icon('printer') + 'Print receipt</button>' +
        '<button class="btn btn-secondary" type="button" data-share>' +
        U.icon('chat') + 'Send to tenant</button>',
      body: receiptHtml,
      onRender: function (form, api) {
        var root = api.form.closest('.modal');

        root.querySelector('[data-print]').addEventListener('click', function () {
          document.body.classList.add('tv-printing-receipt');
          window.print();
          setTimeout(function () {
            document.body.classList.remove('tv-printing-receipt');
          }, 1000);
        });

        window.addEventListener('afterprint', function () {
          document.body.classList.remove('tv-printing-receipt');
        });

        root.querySelector('[data-share]').addEventListener('click', function () {
          var t = payment.tenant;
          var lines = [
            (isVoid ? 'VOID — ' : '') + typeLabel + ' receipt #' + receiptNo,
            'Amount: ' + amountFormatted,
            'For: ' + typeLabel + ' (' + roomNo + ')',
            'Date: ' + dateFormatted,
            'Premises: ' + houseName,
            isVoid
              ? 'Status: Void — this payment was cancelled'
              : 'Status: Payment received',
          ];
          if (balanceAfter != null) {
            lines.push('Balance after this payment: ' + U.tzs(balanceAfter));
          }
          lines.push('');
          lines.push(isVoid
            ? 'This receipt no longer counts as a payment. — ' + houseName
            : 'Thank you for your payment. — ' + houseName);
          var text = lines.join('\n');
          if (t && t.phone) {
            window.open(
              'https://wa.me/' + U.intlPhone(t.phone) + '?text=' + encodeURIComponent(text),
              '_blank',
              'noopener'
            );
          } else {
            api.error(new Error('This tenant has no phone number saved. Add one to send receipts.'));
          }
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     REMINDERS
     Same URL-scheme approach as the legacy sms_service.dart — it hands off to
     the device's own SMS / WhatsApp / mail app, so there is no gateway to pay
     for. The difference is that each send is now logged, so "last reminder"
     and the monthly count are real.
     --------------------------------------------------------------------- */
  function reminderText(tenant) {
    return (
      'Hello ' + tenant.first_name + ', this is a reminder that rent of ' +
      U.tzs(tenant.balanceDue) + ' for room ' + tenant.roomNumber +
      ' is outstanding' +
      (tenant.daysLate > 0 ? ' (' + tenant.daysLate + ' days overdue)' : '') +
      '. Please pay when you can. Thank you.'
    );
  }

  function sendReminder(tenant, channel) {
    var text = reminderText(tenant);
    var opened = false;

    if (channel === 'whatsapp' && tenant.phone) {
      window.open(
        'https://wa.me/' + U.intlPhone(tenant.phone) + '?text=' + encodeURIComponent(text),
        '_blank',
        'noopener'
      );
      opened = true;
    } else if (channel === 'sms' && tenant.phone) {
      window.location.href = 'sms:' + tenant.phone + '?body=' + encodeURIComponent(text);
      opened = true;
    } else if (channel === 'email' && tenant.email) {
      window.location.href =
        'mailto:' + tenant.email +
        '?subject=' + encodeURIComponent('Rent reminder — room ' + tenant.roomNumber) +
        '&body=' + encodeURIComponent(text);
      opened = true;
    }

    if (!opened) {
      TVAlert.toast({
        label: 'Cannot send',
        message:
          tenant.fullName + ' has no ' +
          (channel === 'email' ? 'email address' : 'phone number') +
          ' saved. Add one from the row menu on the Tenants page.',
        onDismiss: false,
      });
      return Promise.resolve(false);
    }

    return TVData.logReminder({
      tenant_id: tenant.id,
      house_id: tenant.house_id,
      channel: channel,
      message: text,
      amount_due: tenant.balanceDue,
    })
      .then(function () { return true; })
      .catch(function () {
        /* The reminder did go out; only the audit record failed. Don't claim
           otherwise, but don't block the landlord either. */
        return true;
      });
  }

  /* ---------------------------------------------------------------------
     WHAT AN SMS COSTS
     Copied from pages/sms.js (shape / gsmClean), which matches sms_shape()
     and sms_gsm_clean() in migration 0024 and smsShape() in sms-dispatch:
     GSM-7 holds 160 characters (153 a part once split), Unicode 70 (67),
     and a single emoji or curly letter makes the whole message Unicode.
     Written as \u escapes so no invisible character can be lost in a copy.
     --------------------------------------------------------------------- */
  var GSM7 =
    '@£$¥èéùìòÇ\nØø\rÅå' +
    'Δ_ΦΓΛΩΠΨΣΘΞÆæßÉ' +
    ' !"#¤%&\'()*+,-./0123456789:;<=>?' +
    '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§' +
    '¿abcdefghijklmnopqrstuvwxyzäöñüà';
  var GSM7_EXT = '\f^{}\\[~]|€';

  /* The server swaps phone punctuation for plain characters before
     measuring, so the counter does too. */
  var CLEAN_FROM = '‘’‚‛′“”„″' +
    '–—−‐‑   \t•';
  var CLEAN_TO = "'''''" + '""""' + '-----' + '    ' + '-';

  /* An announcement is at most 2 SMS (sms_shape() segments, 0024). */
  var MAX_ANNOUNCEMENT_SMS = 2;

  function gsmClean(text) {
    var s = String(text || '');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var k = CLEAN_FROM.indexOf(s.charAt(i));
      out += k === -1 ? s.charAt(i) : CLEAN_TO.charAt(k);
    }
    return out.replace(/…/g, '...').replace(/[​‌﻿]/g, '');
  }

  function codePoints(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          out.push(s.substr(i, 2));
          i++;
          continue;
        }
      }
      out.push(s.charAt(i));
    }
    return out;
  }

  function shape(text) {
    var chars = codePoints(gsmClean(text));
    var gsm = chars.every(function (c) {
      return GSM7.indexOf(c) !== -1 || GSM7_EXT.indexOf(c) !== -1;
    });
    var cap = gsm ? 153 : 67;
    var units = 0;
    var used = 0;
    var segments = chars.length ? 1 : 0;
    chars.forEach(function (c) {
      var w = gsm ? (GSM7_EXT.indexOf(c) !== -1 ? 2 : 1) : (c.length > 1 ? 2 : 1);
      units += w;
      if (used + w > cap) {
        segments++;
        used = 0;
      }
      used += w;
    });
    if (units <= (gsm ? 160 : 70)) segments = Math.min(segments, 1);
    return { encoding: gsm ? 'gsm' : 'unicode', units: units, segments: segments };
  }

  /** What the landlord sees after sms-send answered: sent, or only queued. */
  function smsSentToast(res, tenant) {
    /* 202 {ok, queued}: accepted, but the gateway has not taken it yet. The
       five-minute run retries it, so it is on its way — not yet sent. */
    if (res && res.queued) {
      U.tvOk('Queued — it will go out shortly.', 'Queued');
    } else {
      U.tvOk('Sent to ' + (tenant.first_name || tenant.fullName) + '.', 'Sent');
    }
  }

  /** The note a Free landlord gets instead of a message box. */
  function ownWordingNote() {
    return U.modal({
      slim: true,
      title: 'Your own wording needs Basic or above',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        'On the Free plan, tenants get SMS in the standard wording — rent reminders ' +
        'and receipts. Writing your own messages and announcements comes with Basic ' +
        'and above.</p>' +
        (paymentsOn()
          ? ''
          : '<div style="display:flex;flex-direction:column;gap:var(--s2)">' +
              contactButtonsHtml({ block: true, current: 'Free', wanted: 'Basic',
                extra: 'About: writing my own SMS to tenants.' }) +
            '</div>'),
      extraFoot: '<a class="btn btn-secondary" href="plans.html">See plans</a>',
      submitLabel: false,
      cancelLabel: 'Close',
    }).then(function () { return null; });
  }

  /**
   * Write something and send it to one tenant.
   *
   * The one message with no template behind it: a burst pipe, a gate code, a
   * visit on Thursday. Templates cover what recurs; this covers what does not.
   *
   * Capped at 2 SMS, measured the way the gateway measures it — 306
   * characters, or 134 once an emoji or a letter outside the GSM alphabet
   * makes it Unicode. Long enough for anything worth saying, short enough
   * that nobody sends themselves a bill for a novel.
   */
  function messageTenant(tenant) {
    if (!tenant.phone) {
      return TVAlert.toast({
        label: 'No phone number',
        message: (tenant.first_name || tenant.fullName) + ' has no number on file.',
        onDismiss: false,
      });
    }

    /* Writing your own SMS comes with Basic and above; Free sends the
       standard wording only. On Free there is no message box at all — the
       gateway would only answer SMS_PLAN — just the note and the way up. A
       profile that cannot be read is not a refusal: the server decides. */
    var profile = window.TVAuth ? TVAuth.getProfile() : Promise.resolve(null);
    return Promise.resolve(profile)
      .catch(function () { return null; })
      .then(function (p) {
        if (p && planStatus(p).key === 'free') return ownWordingNote();
        return messageForm(tenant);
      });
  }

  function messageForm(tenant) {
    var LIMIT_GSM = 153 * MAX_ANNOUNCEMENT_SMS;      /* 306 */
    var LIMIT_UNICODE = 67 * MAX_ANNOUNCEMENT_SMS;   /* 134 */
    var TOO_LONG = 'Keep the message to ' + MAX_ANNOUNCEMENT_SMS + ' SMS: ' + LIMIT_GSM +
      ' characters, or ' + LIMIT_UNICODE + ' if it has emoji or letters outside the ' +
      'basic alphabet.';

    return U.modal({
      title: 'Message ' + tenant.fullName,
      subtitle: 'Goes to ' + U.phone(tenant.phone) + ' from TENANCY.',
      submitLabel: 'Send',
      busyLabel: 'Sending…',
      errorLabel: 'Could not send',
      body:
        '<div class="field">' +
          '<div class="field-input is-area">' +
            /* No message of 2 SMS can be longer than 306 code units, so the
               browser may stop the typing there; the counter does the rest. */
            '<textarea id="annText" rows="4" maxlength="' + LIMIT_GSM + '" ' +
              'placeholder="Water will be off on Thursday morning…"></textarea>' +
          '</div>' +
          '<p class="field-hint" id="annCount"></p>' +
        '</div>',

      onRender: function (form, api) {
        var area = form.querySelector('#annText');
        var count = form.querySelector('#annCount');
        function refresh() {
          var s = shape(area.value.trim());
          var gsm = s.encoding === 'gsm';
          var limit = gsm ? LIMIT_GSM : LIMIT_UNICODE;
          var over = s.segments > MAX_ANNOUNCEMENT_SMS;
          var parts = Math.max(1, s.segments);
          count.innerHTML =
            s.units + ' / ' + limit + ' · ' +
            (gsm ? '' : 'Unicode (emoji or special letters) · ') +
            (over
              ? '<b style="color:var(--danger)">Too long — keep it to ' +
                MAX_ANNOUNCEMENT_SMS + ' SMS</b>'
              : parts <= 1
                ? '1 SMS'
                : '<b style="color:var(--warn)">' + parts + ' SMS — costs ' + parts +
                  '&times;</b>');
          if (api.submitBtn && api.submitBtn.getAttribute('aria-busy') !== 'true') {
            api.submitBtn.disabled = over;
          }
        }
        area.addEventListener('input', refresh);
        area.focus();
        refresh();
      },

      onSubmit: function (values, api) {
        var text = (api.form.querySelector('#annText').value || '').trim();
        if (!text) throw new Error('Write the message first.');
        if (shape(text).segments > MAX_ANNOUNCEMENT_SMS) throw new Error(TOO_LONG);

        return TVData.sendSms({
          tenant_id: tenant.id,
          kind: 'announcement',
          message: text,
        }).then(function (res) {
          smsSentToast(res, tenant);
          return true;
        }).catch(function (err) {
          smsFailed(err, api);
          return false;
        });
      },
    });
  }

  /**
   * An SMS the gateway refused. Running out of the plan's allowance, or
   * writing your own wording on Free, are reasons to upgrade — so those two
   * come with the way to do it.
   */
  function smsFailed(err, api) {
    var info = errorInfo(err);
    api.error(new Error(info.message));
    if ((info.code === 'SMS_QUOTA' || info.code === 'SMS_PLAN') && api.slot) {
      api.slot.insertAdjacentHTML('beforeend',
        '<div style="display:flex;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s2)">' +
          (paymentsOn()
            ? '<a class="btn btn-secondary btn-sm" href="plans.html">See plans</a>'
            : contactButtonsHtml({ extra: 'About: SMS. ' + info.message })) +
        '</div>');
    }
  }

  function remindTenant(tenant) {
    return U.modal({
      slim: true,
      title: 'Remind ' + tenant.fullName,
      subtitle: U.tzs(tenant.balanceDue) + ' outstanding · room ' + tenant.roomNumber,
      submitLabel: false,
      cancelLabel: 'Close',
      body:
        '<p style="font-size:13px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        U.esc(reminderText(tenant)) + '</p>' +
        '<div style="display:flex;flex-direction:column;gap:var(--s2)">' +
          /* Through the gateway: goes out from TENANCY whether or not this
             browser stays open, and is logged with a delivery report. The
             three below open the landlord's own apps instead — free, but
             only while they are sitting here. */
          '<button class="btn btn-primary btn-block" type="button" data-gw="rent_overdue"' +
            (tenant.phone ? '' : ' disabled') + '>' + U.icon('bell') +
            'Send by SMS from TENANCY</button>' +
          '<p class="field-hint" style="margin:0 0 var(--s2)">' +
            'Sent for you and logged. Counts towards your plan\'s monthly SMS allowance.</p>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="whatsapp"' +
            (tenant.phone ? '' : ' disabled') + '>' + U.icon('chat') + 'Open WhatsApp</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="sms"' +
            (tenant.phone ? '' : ' disabled') + '>' + U.icon('phone') + 'Open my SMS app</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="email"' +
            (tenant.email ? '' : ' disabled') + '>' + U.icon('mail') + 'Open my mail</button>' +
        '</div>' +
        (!tenant.phone && !tenant.email
          ? '<p class="field-hint" style="margin-top:var(--s3)">No phone or email saved for this tenant.</p>'
          : ''),
      onRender: function (form, api) {
        var modal = api.form.closest('.modal');

        modal.querySelectorAll('[data-ch]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendReminder(tenant, btn.dataset.ch).then(function (sent) {
              if (sent) api.close(true);
            });
          });
        });

        modal.querySelectorAll('[data-gw]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            btn.disabled = true;
            var was = btn.innerHTML;
            btn.textContent = 'Sending…';
            TVData.sendSms({ tenant_id: tenant.id, kind: btn.dataset.gw })
              .then(function (res) {
                smsSentToast(res, tenant);
                api.close(true);
              })
              .catch(function (err) {
                btn.disabled = false;
                btn.innerHTML = was;
                smsFailed(err, api);
              });
          });
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     Demo data — the database starts empty, so give landlords a way in.
     --------------------------------------------------------------------- */
  /* What seed_demo_data() creates (0005/0010). It is loaded past the plan
     limits, so on a small plan it uses up the whole allowance. */
  var SAMPLE = { properties: 3, rooms: 17 };

  function loadDemoData() {
    var profile = window.TVAuth ? TVAuth.getProfile() : Promise.resolve(null);
    return Promise.resolve(profile)
      .catch(function () { return null; })
      .then(function (p) {
        var plan = planStatus(p).plan;
        var props = Number(plan.properties);
        var rooms = Number(plan.rooms);
        var fills = (props >= 0 && SAMPLE.properties >= props) || (rooms >= 0 && SAMPLE.rooms >= rooms);
        return U.confirm({
          title: 'Load sample data?',
          message:
            'Adds three example properties with rooms, tenants and payment history ' +
            'so you can see how everything fits together. ' +
            (fills
              ? 'Sample data fills your ' + plan.name + ' plan; clear it before adding your ' +
                'real properties (Settings, then "Clear all my data").'
              : 'You can clear it later from Settings.'),
          confirmLabel: 'Load sample data',
          busyLabel: 'Loading…',
          danger: false,
          onConfirm: function () {
            return TVData.seedDemoData().then(function (message) {
              U.tvOk(String(message || 'Sample data loaded.'), 'Ready');
            }).catch(rethrowClean);
          },
        });
      });
  }

  /* ---------------------------------------------------------------------
     VOIDING A PAYMENT
     A receipt is a numbered record, so a mistaken payment is voided rather
     than deleted: its status becomes 'cancelled' (payments_status_check,
     migration 0001, allows it), it stops counting towards any balance in
     either app, and its receipt number stays used instead of leaving a hole
     in the sequence that nobody can explain later.
     --------------------------------------------------------------------- */
  function voidCall(id) {
    if (typeof TVData.voidPayment === 'function') return TVData.voidPayment(id);
    return window.TVDB.from('payments')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .select()
      .single()
      .then(function (res) {
        if (res.error) throw res.error;
        return res.data;
      });
  }

  function voidPayment(payment) {
    if (payment.status === 'cancelled') {
      return notice('Already void', 'Receipt ' + (payment.receipt_number || '') +
        ' was voided earlier. It no longer counts as a payment.');
    }
    return U.confirm({
      title: 'Void receipt ' + (payment.receipt_number || '') + '?',
      message:
        'The ' + U.tzs(payment.amount) + ' ' + U.label(payment.payment_type || 'rent').toLowerCase() +
        ' payment from ' + payment.tenantName + ' is marked void and stops counting ' +
        'towards their balance, which goes up by that amount. The receipt stays on ' +
        'record, marked void, and its number is never reused. Do this only for a ' +
        'payment recorded by mistake.',
      confirmLabel: 'Void payment',
      busyLabel: 'Voiding…',
      errorLabel: 'Could not void',
      onConfirm: function () {
        return voidCall(payment.id).then(function () {
          U.tvOk('Receipt ' + (payment.receipt_number || '') + ' voided.', 'Voided');
        }).catch(rethrowClean);
      },
    });
  }

  window.TVActions = {
    addProperty: addProperty,
    editProperty: editProperty,
    archiveProperty: archiveProperty,
    restoreProperty: restoreProperty,
    deleteProperty: deleteProperty,
    houseHistory: houseHistory,
    addRoom: addRoom,
    editRoom: editRoom,
    deleteRoom: deleteRoom,
    assignTenant: assignTenant,
    editTenant: editTenant,
    vacateTenant: vacateTenant,
    recordPayment: recordPayment,
    voidPayment: voidPayment,
    showReceipt: showReceipt,
    remindTenant: remindTenant,
    messageTenant: messageTenant,
    sendReminder: sendReminder,
    reminderText: reminderText,
    loadDemoData: loadDemoData,

    /* shared helpers the pages lean on */
    errorInfo: errorInfo,
    cleanError: cleanError,
    planByKey: planByKey,
    planStatus: planStatus,
    planUsage: planUsage,
    effectivePlanKey: effectivePlanKey,
    planAllows: planAllows,
    planLimitModal: planLimitModal,
    paymentsOn: paymentsOn,
    contactLinks: contactLinks,
    contactButtonsHtml: contactButtonsHtml,
    utilityOwing: utilityOwing,
    rentCollection: rentCollection,
    rentPaidBy: rentPaidBy,
    isRentPayment: isRentPayment,

    METHODS: METHODS,
    ROOM_STATUSES: ROOM_STATUSES,
    PAYMENT_TYPES: PAYMENT_TYPES,
  };
})();
