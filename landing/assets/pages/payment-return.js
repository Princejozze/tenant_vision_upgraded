/* Where the landlord waits for a payment to be confirmed.
 *
 * This page decides NOTHING. Arriving here is not proof of payment — a person
 * can reach it by pressing back, by closing a window, or by typing the URL.
 * What grants a plan is the gateway callback (azampay-callback, or pesapal-ipn
 * for the older flow), which asks the gateway directly whether money arrived.
 *
 * With AzamPay there is no redirect at all: the payment is a push to the
 * handset, so the landlord lands here immediately and waits while they approve
 * it on their phone. That makes the waiting state the NORMAL state here rather
 * than an edge case, which is why it names what to do next.
 *
 * So all this does is watch the order row and report what the callback wrote.
 * If it has not landed yet, it says so and keeps looking rather than guessing. */
(function () {
  'use strict';

  var U = window.TVUI;

  /* `ref` is ours — the AzamPay push navigates here itself, because a push
     flow has no gateway redirect to carry anything back. `OrderMerchantReference`
     is what Pesapal appends. sessionStorage is the fallback for a browser that
     dropped the query string. */
  var params = new URLSearchParams(window.location.search);
  var reference = params.get('ref') || params.get('OrderMerchantReference') || '';
  if (!reference) {
    try { reference = sessionStorage.getItem('tv_pending_order') || ''; } catch (e) { /* private window */ }
  }

  var TIMEOUT_MS = 90000;   /* how long to keep watching before handing over */
  var startedAt = Date.now();
  var timer = null;

  function stop() {
    if (timer) { clearTimeout(timer); timer = null; }
  }

  function setHead(title, sub) {
    document.getElementById('payTitle').textContent = title;
    document.getElementById('paySub').textContent = sub;
  }

  function planName(key) {
    var found = (window.TV_PLANS || []).filter(function (p) { return p.key === key; })[0];
    return found ? found.name : key;
  }

  function row(label, value) {
    return (
      '<div class="rc-line" style="font-family:inherit;font-size:13px;margin-bottom:8px">' +
        '<span class="rc-k" style="color:var(--text-3)">' + U.esc(label) + '</span>' +
        '<span class="rc-dots"></span>' +
        '<span class="rc-v">' + value + '</span>' +
      '</div>'
    );
  }

  function details(order) {
    return (
      row('Plan', U.esc(planName(order.plan_type))) +
      row('Billing', order.billing_period === 'yearly' ? 'Yearly' : 'Monthly') +
      row('Amount', U.tzs(order.amount)) +
      row('Reference', '<span class="mono">' + U.esc(order.merchant_reference) + '</span>') +
      (order.environment === 'sandbox'
        ? '<div class="err is-warn" role="status" style="margin-top:var(--s4)">' +
            U.icon('alert') +
            '<div class="err-text"><b>Test mode:</b> this order went through the payment ' +
            'gateway\'s sandbox. No real money moved.</div></div>'
        : '')
    );
  }

  /**
   * "Contact us" with the order reference already in the message, so whoever
   * answers can find the payment without asking for it.
   */
  function contactRow(order, why) {
    var buttons = window.TVActions && TVActions.contactButtonsHtml
      ? TVActions.contactButtonsHtml({
          label: 'Contact us',
          intro: 'Hello Tenant Vision, I need help with a plan payment.',
          wanted: order ? planName(order.plan_type) : '',
          extra: (reference ? 'Reference: ' + reference : '') + (why ? '\n' + why : ''),
          subject: 'Plan payment' + (reference ? ' ' + reference : ''),
        })
      : '';
    return (
      '<div style="display:flex;gap:var(--s3);margin-top:var(--s5);flex-wrap:wrap">' +
        (buttons || '<a class="btn btn-primary" href="support.html">Contact support</a>') +
        '<a class="btn btn-secondary" href="dashboard.html">Back to the dashboard</a>' +
      '</div>'
    );
  }

  function done(order) {
    stop();
    setHead('Payment received',
      'You are now on the ' + planName(order.plan_type) + ' plan.');
    document.getElementById('payBody').innerHTML =
      '<div class="err is-ok" role="status" style="margin-bottom:var(--s5)">' +
        U.icon('check') +
        '<div class="err-text"><b>Payment confirmed.</b> Your plan is active ' +
        'right away.</div>' +
      '</div>' +
      details(order) +
      '<div style="display:flex;gap:var(--s3);margin-top:var(--s5);flex-wrap:wrap">' +
        '<a class="btn btn-primary" href="dashboard.html">Back to the dashboard</a>' +
        '<a class="btn btn-secondary" href="plans.html">View plans</a>' +
      '</div>';
  }

  /** The gateway said no, or the request lapsed: nothing was taken. */
  function failed(order) {
    stop();
    var lapsed = order && order.status === 'cancelled';
    setHead(lapsed ? 'Payment request closed' : 'Payment not completed',
      'Nothing was charged. You are still on your current plan.');
    document.getElementById('payBody').innerHTML =
      '<div class="err" role="status" style="margin-bottom:var(--s5)">' +
        U.icon('alert') +
        '<div class="err-text"><b>' +
          (lapsed
            ? 'This payment request was not approved in time and has been closed.'
            : 'The payment was not completed.') +
        '</b> ' +
        (order && order.gateway_note ? U.esc(order.gateway_note) : 'You can try again.') +
        '</div>' +
      '</div>' +
      (order ? details(order) : '') +
      '<div style="display:flex;gap:var(--s3);margin-top:var(--s5);flex-wrap:wrap">' +
        '<a class="btn btn-primary" href="plans.html">Try again</a>' +
        '<a class="btn btn-secondary" href="support.html">Contact support</a>' +
      '</div>';
  }

  /**
   * Money arrived that does not match the order — the wrong amount, or a
   * confirmation that failed its checks. Something WAS paid, so the page
   * must not say "nothing was charged": it says what happened and how to get
   * it sorted, with the reference in the message.
   */
  function unmatched(order) {
    stop();
    setHead('We need to check this payment',
      'Your plan has not changed yet. We will sort it out with you.');
    document.getElementById('payBody').innerHTML =
      '<div class="err is-warn" role="status" style="margin-bottom:var(--s5)">' +
        U.icon('alert') +
        '<div class="err-text"><b>We received a payment we couldn\'t match to your order.</b> ' +
        'Contact us and we\'ll sort it out.</div>' +
      '</div>' +
      (order ? details(order) : '') +
      contactRow(order, 'The payment page said it could not match my payment to the order.');
  }

  /** Still waiting on the notification. Honest about not knowing yet. */
  function waiting(order, elapsed) {
    var slow = elapsed > 20000;
    setHead('Confirming your payment…',
      slow
        ? 'Still waiting. You can leave this page — your plan will update on ' +
          'its own once the payment clears.'
        : 'Check your phone and approve the request with your mobile money PIN.');
    document.getElementById('payBody').innerHTML =
      '<div class="err is-info" role="status" style="margin-bottom:var(--s5)">' +
        U.icon('clock') +
        '<div class="err-text"><b>Waiting for confirmation.</b> Your plan changes ' +
        'the moment the payment clears, whether or not you stay here.</div>' +
      '</div>' +
      (order ? details(order) : '') +
      (slow
        ? '<div style="display:flex;gap:var(--s3);margin-top:var(--s5);flex-wrap:wrap">' +
            '<a class="btn btn-secondary" href="dashboard.html">Back to the dashboard</a>' +
            '<a class="btn btn-secondary" href="support.html">Contact support</a>' +
          '</div>'
        : '');
  }

  /**
   * Ninety seconds and no answer. The callback may still arrive — the plan
   * updates on its own when it does — but a landlord who has paid and is
   * staring at a spinner deserves a person to talk to.
   */
  function timedOut(order) {
    stop();
    setHead('Still waiting for confirmation',
      'Your plan will update by itself once the payment clears.');
    document.getElementById('payBody').innerHTML =
      '<div class="err is-info" role="status" style="margin-bottom:var(--s5)">' +
        U.icon('clock') +
        '<div class="err-text"><b>This is taking longer than usual.</b> If you approved ' +
        'the payment and your plan has not changed within a few minutes, contact us ' +
        'with the reference below and we will check it for you.</div>' +
      '</div>' +
      (order ? details(order) : '') +
      contactRow(order, 'The payment page was still waiting for confirmation after 90 seconds.');
  }

  function noReference() {
    stop();
    setHead('Nothing to confirm', 'This page confirms a plan payment after you make one.');
    document.getElementById('payBody').innerHTML =
      '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s5)">' +
        'We could not tell which payment you came back from. If you have just ' +
        'paid, your plan will still update on its own — the confirmation does ' +
        'not depend on this page.' +
      '</p>' +
      '<a class="btn btn-primary" href="plans.html">Go to plans</a>';
  }

  /* Poll rather than subscribe: the row is written by the IPN, which may arrive
     before or after the landlord gets back here, and a couple of seconds of
     polling is simpler to reason about than a realtime channel that has to be
     torn down. Backs off as it goes. */
  function watch() {
    var elapsed = Date.now() - startedAt;

    TVData.getOrder(reference).then(function (order) {
      if (!order) {
        if (elapsed > 15000) return noReference();
      } else if (order.status === 'completed') {
        return done(order);
      } else if (order.status === 'invalid') {
        /* Not "failed": money did arrive, it just did not match. */
        return unmatched(order);
      } else if (order.status === 'failed' || order.status === 'cancelled') {
        return failed(order);
      } else {
        waiting(order, elapsed);
      }

      if (elapsed > TIMEOUT_MS) {
        return timedOut(order);
      }
      timer = setTimeout(watch, elapsed < 15000 ? 2000 : 5000);
    }).catch(function (err) {
      stop();
      setHead('Could not check the payment', 'Your plan will still update on its own.');
      var shown = window.TVActions && TVActions.cleanError ? TVActions.cleanError(err) : err;
      U.pageError(document.getElementById('payBody'), shown, function () {
        startedAt = Date.now();
        watch();
        return Promise.resolve(true);
      });
    });
  }

  TVPage.boot({
    render: function () {
      if (!reference) return noReference();
      waiting(null, 0);
      watch();
    },
  });
})();
