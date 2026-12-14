/* Plans — what each plan allows, what this landlord is actually using, and how
   to change plan.

   This page exists because "See plans" in the sidebar used to drop the landlord
   on settings.html#plan, a single card in the middle of an account page that
   showed their current limits and nothing to compare them against. A plan
   button should open the plans.

   Two ways to move up, chosen by TV_CONFIG.PAYMENTS_ENABLED:
     - off (the launch setting): nothing here starts a checkout. Every paid
       plan offers "Contact us to upgrade" — WhatsApp with the plan and the
       account already in the message, email as the fallback — and the plan is
       switched on by hand once the landlord has paid by M-Pesa or bank.
     - on: the AzamPay push checkout below, unchanged, for the day the live
       gateway is ready. `choose()` is that path. */
(function () {
  'use strict';

  var U = window.TVUI;
  var PLANS = window.TV_PLANS || [];

  var profile = null;
  /* Monthly or yearly. The charged amount always comes from the server; this
     only decides which figure the card shows and which period is requested. */
  var period = 'monthly';
  /* Learnt from the gateway, never assumed: the checkout reply says whether it
     ran against the sandbox, and only then is a test-mode banner shown. */
  var lastEnvironment = null;

  /* One test for "are payments on", shared with the data layer, which
     refuses to start a checkout otherwise. */
  function paymentsOn() {
    return TVActions.paymentsOn();
  }

  function limitText(n) {
    return Number(n) < 0 ? 'Unlimited' : String(n);
  }

  /** The plan the landlord is actually on: a paid plan counts until its end date. */
  function status() {
    return TVActions.planStatus(profile);
  }

  function currentKey() {
    return status().key;
  }

  function indexOfKey(key) {
    for (var i = 0; i < PLANS.length; i++) {
      if (PLANS[i].key === key) return i;
    }
    return 0;
  }

  function periodName() {
    return period === 'yearly' ? 'yearly' : 'monthly';
  }

  /* ---- usage against the current plan ---- */
  function renderUsage(data) {
    var st = status();
    var plan = PLANS[indexOfKey(st.key)] || st.plan;
    var used = TVActions.planUsage(data);

    function bar(label, count, limit) {
      limit = Number(limit);
      var unlimited = limit < 0;
      var pct = unlimited ? 4 : (limit ? Math.min(100, (count / limit) * 100) : 0);
      var over = !unlimited && count >= limit;
      return (
        '<div class="plan-usage-row">' +
          '<div class="plan-usage-head">' +
            '<span>' + U.esc(label) + '</span>' +
            '<span class="mono tnum" style="color:' +
              (over ? 'var(--danger)' : 'var(--text)') + '">' +
              count + ' / ' + limitText(limit) + '</span>' +
          '</div>' +
          '<span class="prog"><span class="track">' +
            '<i class="' + (over ? 'danger' : '') + '" style="width:' + pct + '%"></i>' +
          '</span></span>' +
        '</div>'
      );
    }

    var overProps = Number(plan.properties) >= 0 && used.properties >= Number(plan.properties);
    var overRooms = Number(plan.rooms) >= 0 && used.rooms >= Number(plan.rooms);

    var standing;
    if (st.expires) {
      standing = ' · active until ' + U.date(st.expires);
    } else if (plan.price) {
      standing = ' · ' + U.tzs(plan.price) + ' per month';
    } else {
      standing = ' · free forever';
    }

    document.getElementById('usageBody').innerHTML =
      '<p class="plan-current">' +
        'You are on the <b>' + U.esc(plan.name) + '</b> plan' + U.esc(standing) +
      '</p>' +
      (st.lapsedPlan
        ? '<p style="font-size:12.5px;color:var(--text-3);margin:0 0 var(--s3)">' +
            U.esc('Your ' + st.lapsedPlan.name + ' plan ended' +
              (st.lapsedOn ? ' on ' + U.date(st.lapsedOn) : '') + '.') + '</p>'
        : '') +
      bar('Properties', used.properties, plan.properties) +
      bar('Rooms', used.rooms, plan.rooms) +
      (Number(plan.sms_monthly) > 0
        ? '<p style="font-size:12.5px;color:var(--text-2);margin-top:var(--s2)">' +
            U.esc(U.money(plan.sms_monthly) + ' SMS a month to your tenants') + '</p>'
        : '') +
      (overProps || overRooms
        ? '<div class="err is-warn" role="status" style="margin-top:var(--s3)">' +
            U.icon('alert') +
            '<div class="err-text"><b>At the limit:</b> you have used every ' +
            (overProps && overRooms ? 'property and room' : overProps ? 'property' : 'room') +
            ' this plan allows. ' +
            (paymentsOn() ? 'Move up a plan to add more.' : 'Contact us to move up a plan.') +
            '</div>' +
          '</div>'
        : '');

    document.getElementById('pageSub').textContent =
      'You are on the ' + plan.name + ' plan' +
      (st.expires ? ' until ' + U.date(st.expires) : '') + ', using ' +
      used.properties + (used.properties === 1 ? ' property' : ' properties') +
      ' and ' + used.rooms + (used.rooms === 1 ? ' room' : ' rooms') + '.';
  }

  /* ---- the plans themselves ---- */
  function upgradeAction(plan) {
    if (paymentsOn()) {
      return (
        '<button type="button" class="btn ' +
          (plan.featured ? 'btn-primary' : 'btn-secondary') + ' btn-block" ' +
          'data-choose="' + U.esc(plan.key) + '">' +
          'Move up to ' + U.esc(plan.name) +
        '</button>'
      );
    }

    /* Payments are off: the button is a message to us, with the plan, the
       billing period and the account already written into it. */
    var links = TVActions.contactLinks({
      current: status().plan.name,
      wanted: plan.name + ' (' + periodName() + ')',
    });
    var primary = links.whatsapp || links.email;
    if (!primary) {
      return '<a class="btn btn-secondary btn-block" href="support.html">Contact us to upgrade</a>';
    }
    return (
      '<a class="btn ' + (plan.featured ? 'btn-primary' : 'btn-secondary') + ' btn-block" ' +
        'href="' + U.esc(primary) + '"' +
        (links.whatsapp ? ' target="_blank" rel="noopener"' : '') + '>' +
        U.icon(links.whatsapp ? 'chat' : 'mail') + 'Contact us to upgrade' +
      '</a>' +
      (links.whatsapp && links.email
        ? '<a class="link" href="' + U.esc(links.email) + '" ' +
            'style="display:block;text-align:center;margin-top:var(--s2);font-size:12px">' +
            'or email us</a>'
        : '')
    );
  }

  function cardMarkup(plan, i, currentIdx) {
    var isCurrent = i === currentIdx;
    var isBelow = i < currentIdx;
    var st = status();

    var action;
    if (isCurrent) {
      action = '<span class="plan-btn is-current">Your plan' +
        (st.expires ? ' until ' + U.esc(U.date(st.expires)) : '') + '</span>';
    } else if (isBelow) {
      /* Not sold here — see the note under the grid. A button that could
         only fail, or that sold a smaller plan on top of a paid one, is
         worse than none. */
      action = '<p style="text-align:center;font-size:12px;color:var(--text-3);margin:0">' +
        'Smaller than your current plan</p>';
    } else {
      action = upgradeAction(plan);
    }

    return (
      /* `featured` is emphasis only — a stronger border and button. There is
         no "Most chosen" badge: nothing measures what is chosen most. */
      '<article class="plan-card' + (plan.featured ? ' is-featured' : '') +
        (isCurrent ? ' is-current' : '') + '">' +
        (isCurrent ? '<span class="plan-flag is-current">Current</span>' : '') +
        '<h3>' + U.esc(plan.name) + '</h3>' +
        '<p class="plan-tagline">' + U.esc(plan.tagline) + '</p>' +
        '<p class="plan-price">' +
          (plan.price
            ? '<span class="cur">TZS</span>' +
              U.money(period === 'yearly' ? plan.price_yearly : plan.price)
            : 'Free') +
        '</p>' +
        '<p class="plan-per">' +
          (plan.price
            ? (period === 'yearly'
                ? 'per year · two months free'
                : 'per month')
            : 'forever') +
        '</p>' +
        '<ul class="plan-limits">' +
          '<li><b>' + limitText(plan.properties) + '</b> ' +
            (Number(plan.properties) === 1 ? 'property' : 'properties') + '</li>' +
          '<li><b>' + limitText(plan.rooms) + '</b> rooms</li>' +
          (Number(plan.sms_monthly) > 0
            ? '<li><b>' + U.money(plan.sms_monthly) + '</b> SMS a month</li>'
            : '') +
        '</ul>' +
        '<ul class="plan-features">' +
          (plan.features || []).map(function (f) {
            return '<li>' + U.icon('check') + '<span>' + U.esc(f) + '</span></li>';
          }).join('') +
        '</ul>' +
        action +
      '</article>'
    );
  }

  /**
   * Buying a plan online — used only while TV_CONFIG.PAYMENTS_ENABLED is on.
   *
   * The browser never sees the gateway credentials and never decides the
   * price: it asks the azampay-checkout edge function for a plan by name, and
   * the function reads the amount from public.plans and pushes a payment
   * request to the landlord's phone. The plan is granted by the gateway
   * callback — not by this page, and not by the landlord arriving back on the
   * return page.
   */
  /* The networks AzamPay can push to, spelled the way its API wants them.
     Azampesa is first because it is AzamPay's own wallet and settles most
     reliably in the sandbox. */
  var NETWORKS = [
    { value: 'Azampesa', label: 'Azam Pesa' },
    { value: 'Mpesa', label: 'M-Pesa' },
    { value: 'Tigo', label: 'Mixx by Yas (Tigo Pesa)' },
    { value: 'Airtel', label: 'Airtel Money' },
    { value: 'Halopesa', label: 'HaloPesa' },
  ];

  /* Which network a Tanzanian prefix normally belongs to.
     Vodacom 074/075/076 · Airtel 068/069/078 · Yas (Tigo) 065/067/071 ·
     Halotel 061/062. TTCL (073) and Zantel (077) are left out because AzamPay
     does not take them.

     This is a HINT, never a rule. Tanzania has number portability, so a 069
     number may genuinely sit on Vodacom today; and Azam Pesa is a wallet rather
     than a SIM, so it is valid on any prefix. Blocking a mismatch would refuse
     real customers — the gateway itself does not enforce it either. */
  var PREFIX_NETWORK = {
    '074': 'Mpesa', '075': 'Mpesa', '076': 'Mpesa',
    '068': 'Airtel', '069': 'Airtel', '078': 'Airtel',
    '065': 'Tigo', '067': 'Tigo', '071': 'Tigo',
    '061': 'Halopesa', '062': 'Halopesa',
  };

  function labelOf(value) {
    for (var i = 0; i < NETWORKS.length; i++) {
      if (NETWORKS[i].value === value) return NETWORKS[i].label;
    }
    return value;
  }

  /** The network a typed number looks like it belongs to, or '' if unclear. */
  function inferNetwork(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (/^255/.test(d)) d = '0' + d.slice(3);
    else if (/^\d{9}$/.test(d)) d = '0' + d;
    return PREFIX_NETWORK[d.slice(0, 3)] || '';
  }

  function choose(plan) {
    /* Belt and braces: with payments off there is no checkout to start. */
    if (!paymentsOn()) return null;

    var current = status().plan;
    var amount = period === 'yearly' ? plan.price_yearly : plan.price;
    var each = period === 'yearly' ? 'per year' : 'per month';

    var netOptions = NETWORKS.map(function (n) {
      return '<option value="' + U.esc(n.value) + '">' + U.esc(n.label) + '</option>';
    }).join('');

    return U.modal({
      title: 'Move to ' + plan.name + '?',
      subtitle: U.tzs(amount) + ' ' + each + ' · ' +
        limitText(plan.properties) + ' properties, ' + limitText(plan.rooms) + ' rooms',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
          'We will send a payment request to your phone. Approve it with your ' +
          'mobile money PIN and your plan changes from <b>' + U.esc(current.name) +
          '</b> to <b>' + U.esc(plan.name) + '</b> as soon as it is confirmed.' +
        '</p>' +
        '<div class="field">' +
          '<label class="field-label" for="pay-phone">Phone number</label>' +
          '<div class="field-input">' +
            '<input id="pay-phone" type="tel" inputmode="numeric" autocomplete="tel" ' +
              'placeholder="0748 100 100">' +
          '</div>' +
          '<p class="field-hint">The number that will receive the payment request.</p>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field-label" for="pay-net">Mobile network</label>' +
          '<div class="field-input"><select id="pay-net">' + netOptions + '</select></div>' +
          '<p class="field-hint" id="pay-net-hint" hidden></p>' +
        '</div>' +
        /* Only when the gateway itself has said it is the sandbox. */
        (lastEnvironment === 'sandbox'
          ? '<div class="err is-warn" role="status" style="margin-top:var(--s4)">' +
              U.icon('alert') +
              '<div class="err-text"><b>Test mode:</b> the payment gateway is in its ' +
              'sandbox. No real money moves.</div></div>'
          : ''),
      submitLabel: 'Send payment request',
      busyLabel: 'Sending…',
      cancelLabel: 'Not now',
      errorLabel: 'Could not start the payment',

      /* The number is asked for first and the network follows from it, because
         the prefix already says which network it is. Leaving the dropdown on
         its default while typing a number from another network is the easiest
         mistake to make here, and the gateway will not catch it: AzamPay's
         sandbox accepts every combination, and on live the push simply goes
         nowhere. So the number drives the dropdown, and the landlord is only
         warned — never blocked — if they deliberately disagree with it. */
      onRender: function (form) {
        var tel = form.querySelector('#pay-phone');
        var net = form.querySelector('#pay-net');
        var hint = form.querySelector('#pay-net-hint');
        if (!tel || !net || !hint) return;

        var touched = false;   /* did they pick a network by hand? */
        net.addEventListener('change', function () { touched = true; sync(); });
        tel.addEventListener('input', sync);

        function sync() {
          var guess = inferNetwork(tel.value);

          /* Follow the number until they overrule it. */
          if (guess && !touched && net.value !== guess) net.value = guess;

          /* Azam Pesa is a wallet, not a SIM, so it is never wrong for a
             prefix — warning about it would be noise. */
          if (!guess || net.value === guess || net.value === 'Azampesa') {
            hint.hidden = true;
            hint.textContent = '';
            return;
          }
          hint.hidden = false;
          hint.textContent = 'That number usually belongs to ' + labelOf(guess) +
            '. If it has been moved to ' + labelOf(net.value) + ', carry on.';
        }
      },
      onSubmit: function () {
        var net = document.getElementById('pay-net');
        var tel = document.getElementById('pay-phone');
        var phone = (tel && tel.value || '').trim();

        /* Checked here only to save a round trip and give the field focus back.
           The edge function validates both again, and its answer is the one
           that decides — a check that lives only in the browser is decoration. */
        if (!/^(\+?255|0)?[67]\d{8}$/.test(phone.replace(/\D/g, '').replace(/^255/, '0'))) {
          if (tel) tel.focus();
          throw new Error('Enter a valid Tanzanian mobile number, for example 0748 100 100.');
        }

        return TVData.startCheckout({
          plan_type: plan.key,
          billing_period: period,
          provider: net ? net.value : 'Azampesa',
          phone: phone,
        }).then(function (res) {
          if (res && res.environment) lastEnvironment = res.environment;
          if (!res || !res.merchant_reference) {
            throw new Error('The payment gateway did not accept the request. Try again.');
          }
          /* There is no redirect in a push flow, so the reference has to travel
             in the URL we navigate to ourselves. sessionStorage is the fallback
             for a browser that drops the query string. */
          try {
            sessionStorage.setItem('tv_pending_order', res.merchant_reference);
          } catch (e) { /* private window — the URL still carries it */ }

          window.location.href = 'payment-return.html?ref=' +
            encodeURIComponent(res.merchant_reference);
          return true;
        }).catch(function (err) {
          throw TVActions.cleanError(err);
        });
      },
    });
  }

  function render(data) {
    /* plan_type lives on the profile, not in the portfolio load, so the page
       draws once the profile is in — same pattern settings.js uses. Without it
       every landlord would read as Free. */
    TVAuth.getProfile(true)
      .then(function (p) {
        profile = p || {};
        draw(data);
      })
      .catch(function (err) {
        U.pageError(document.querySelector('.page'), TVActions.cleanError(err), function () {
          return TVPage.reload();
        });
      });
  }

  function draw(data) {
    renderUsage(data);

    var currentIdx = indexOfKey(currentKey());

    var toggle = document.getElementById('periodToggle');
    toggle.innerHTML = ['monthly', 'yearly'].map(function (p) {
      return '<button type="button" role="radio" aria-checked="' + (period === p) + '" ' +
        'class="period-btn' + (period === p ? ' is-active' : '') + '" data-period="' + p + '">' +
        (p === 'monthly' ? 'Monthly' : 'Yearly') +
        (p === 'yearly' ? '<span class="period-save">2 months free</span>' : '') +
        '</button>';
    }).join('');
    toggle.querySelectorAll('[data-period]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (period === btn.dataset.period) return;
        period = btn.dataset.period;
        draw(data);
      });
    });

    var grid = document.getElementById('planGrid');
    grid.innerHTML = PLANS.map(function (plan, i) {
      return cardMarkup(plan, i, currentIdx);
    }).join('');

    grid.querySelectorAll('[data-choose]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var plan = PLANS[indexOfKey(btn.dataset.choose)];
        if (plan) choose(plan);
      });
    });

    var how = paymentsOn()
      ? '<b>How payment works:</b> we send a payment request to your phone. Approve ' +
        'it with your mobile money PIN and your plan changes as soon as the payment ' +
        'is confirmed. We never see your PIN.'
      : '<b>How upgrading works:</b> message us with the plan you want and we will ' +
        'send M-Pesa or bank details. Plans are activated manually by our team once ' +
        'the payment arrives — nothing is charged online.';

    document.getElementById('planNote').innerHTML =
      '<div class="err is-info" role="status">' +
        U.icon('alert') +
        '<div class="err-text">' + how + '</div>' +
      '</div>' +
      (currentIdx > 0
        ? '<p style="font-size:12.5px;color:var(--text-3);line-height:1.55;margin-top:var(--s3)">' +
            'Smaller plans are not sold here. When your paid plan ends, your account ' +
            'moves to Free on its own and nothing is deleted. To switch to a smaller ' +
            'paid plan instead, contact us before it ends.</p>'
        : '');
  }

  TVPage.boot({ render: render });
})();
