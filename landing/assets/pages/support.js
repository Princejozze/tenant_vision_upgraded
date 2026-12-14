/* Help & Support — ported from the legacy support_screen.dart.
   The inquiry form now actually records the message (public.support_inquiries)
   instead of only opening the user's mail client and losing it. */
(function () {
  'use strict';

  var U = window.TVUI;
  var cfg = window.TV_CONFIG || {};

  /* Contact details come from tv-config.js and nowhere else, so changing the
     support number is a one-line edit rather than a search. */
  var WA_DIGITS = String(cfg.SUPPORT_WHATSAPP || '').replace(/\D/g, '');

  /** 2557XXXXXXXX -> "+255 7XX XXX XXX", for reading rather than dialling. */
  function displayNumber(digits) {
    if (/^255\d{9}$/.test(digits)) {
      return '+255 ' + digits.slice(3, 6) + ' ' + digits.slice(6, 9) + ' ' + digits.slice(9);
    }
    return digits ? '+' + digits : '';
  }

  /** "Free 30, Basic 150, Pro 600 and Enterprise 3,000" from TV_PLANS. */
  function smsAllowances() {
    var parts = (window.TV_PLANS || [])
      .filter(function (p) { return Number(p.sms_monthly) > 0; })
      .map(function (p) { return p.name + ' ' + U.money(p.sms_monthly); });
    if (!parts.length) return '';
    return parts.length === 1
      ? parts[0]
      : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  }

  function smsAnswer() {
    var allowances = smsAllowances();
    return (
      'Two ways. "Send by SMS from TENANCY" sends the text for you, from our ' +
      'sender name, and logs whether it was delivered. Those messages come out of ' +
      'your plan\'s monthly SMS allowance' +
      (allowances ? ' (' + allowances + ' messages a month)' : '') +
      ', and on the Free plan they use the standard wording. Or open WhatsApp, ' +
      'your own SMS app or your mail app with the message and the tenant’s ' +
      'balance already filled in; those go from your own phone, cost nothing ' +
      'from your allowance, and nothing is sent until you press send.'
    );
  }

  var FAQ = [
    ['How does Tenant Vision work out what a tenant owes?',
     'Rent is charged from the tenancy start date, one month at a time, on the ' +
     'due day you set. Every rent payment you record is subtracted. The balance ' +
     'is the difference, and it never goes below zero — paying ahead is not a debt. ' +
     'Deposits and utility payments are recorded too, but they are not rent, so ' +
     'they do not change the rent balance.'],
    ['Why does a tenant show as overdue on the day rent is due?',
     'A month becomes payable on its due day, not the day after. If rent falls ' +
     'due on the 1st, the 1st is the day it is owed. Record the payment and the ' +
     'balance clears immediately.'],
    ['Can I change a tenancy start date later?',
     'Yes — open the tenant and edit it. Be aware it changes how much rent has ' +
     'been billed to date, so balances will move.'],
    ['Why can\'t I change a tenant\'s rent?',
     'Once a rent payment is recorded, the rent is fixed: every month of the ' +
     'tenancy is billed at the same figure, so changing it would re-price months ' +
     'already paid for. To agree a new rent, vacate the tenant and assign them ' +
     'again at the new figure — their old payments stay on their record.'],
    ['What happens to a tenant when I vacate them?',
     'They keep their full payment history and stay searchable, but they release ' +
     'the room so you can let it again. Any balance they still owe stays on record, ' +
     'and you can still record payments from them.'],
    ['How do I remove a property I no longer manage?',
     'Archive it from its menu on the Properties page. It leaves your lists and ' +
     'stops counting towards your plan, and its rooms, past tenants, payments, ' +
     'receipts and utility bills are all kept. You can restore it at any time. ' +
     'A property with nothing ever recorded in it can be deleted outright.'],
    ['How do rent reminders get sent?', smsAnswer()],
    ['How do I upgrade my plan?',
     cfg.PAYMENTS_ENABLED === true
       ? 'Open Plans from the sidebar and choose one. A payment request goes to ' +
         'your phone; approve it with your mobile money PIN and the plan changes ' +
         'as soon as the payment is confirmed.'
       : 'Message us on WhatsApp or by email with the plan you want. We send ' +
         'M-Pesa or bank details, and switch your plan on by hand as soon as the ' +
         'payment arrives.'],
    ['Where are receipt numbers from?',
     'Each payment gets the next number for that day, in the form ' +
     'REC-YYYYMMDD-0001. They are issued by the database, so two devices ' +
     'recording at once can never produce the same number.'],
    ['Can other people see my data?',
     'No. Every table is protected by row-level security keyed to your account, ' +
     'so a request that is not signed in as you returns nothing at all.'],
    ['Does the Android app show the same figures?',
     'Yes. Both apps read the same database and use the same calculation, so a ' +
     'payment recorded on your phone appears on the web immediately, and the ' +
     'balances match.'],
  ];

  var FIELDS = [
    { name: 'subject', label: 'Subject', required: true, span: 'full',
      placeholder: 'What is this about?' },
    { name: 'description', label: 'Message', type: 'textarea', required: true, span: 'full',
      rows: 5, placeholder: 'Tell us what happened, and what you expected instead.' },
  ];

  function render(data) {
    renderFaq();
    renderContact();
    renderAbout(data);
    document.getElementById('inquiryFields').innerHTML =
      FIELDS.map(U.fieldMarkup).join('');
  }

  function renderFaq() {
    var host = document.getElementById('faqList');
    host.innerHTML = FAQ.map(function (item, i) {
      return (
        '<div class="list-row" style="align-items:flex-start;cursor:pointer" data-faq="' + i + '">' +
          '<span class="lead">' + U.icon('help') + '</span>' +
          '<span class="body">' +
            '<b>' + U.esc(item[0]) + '</b>' +
            '<span data-answer hidden style="margin-top:6px;line-height:1.55;color:var(--text-2);white-space:normal">' +
              U.esc(item[1]) + '</span>' +
          '</span>' +
          '<span class="tail" data-chev>' + U.icon('chevronRight') + '</span>' +
        '</div>'
      );
    }).join('');

    host.querySelectorAll('[data-faq]').forEach(function (row) {
      row.addEventListener('click', function () {
        var answer = row.querySelector('[data-answer]');
        answer.hidden = !answer.hidden;
        row.querySelector('[data-chev]').style.transform =
          answer.hidden ? '' : 'rotate(90deg)';
      });
    });
  }

  function renderContact() {
    var items = [];
    if (cfg.SUPPORT_EMAIL) {
      items.push({ icon: 'mail', title: 'Email', sub: cfg.SUPPORT_EMAIL,
        href: 'mailto:' + cfg.SUPPORT_EMAIL, action: 'Email us' });
    }
    if (WA_DIGITS) {
      items.push({ icon: 'chat', title: 'WhatsApp', sub: displayNumber(WA_DIGITS),
        href: 'https://wa.me/' + WA_DIGITS, action: 'Message us', blank: true });
      items.push({ icon: 'phone', title: 'Phone', sub: displayNumber(WA_DIGITS),
        href: 'tel:+' + WA_DIGITS, action: 'Call us' });
    }

    document.getElementById('contactList').innerHTML = items
      .map(function (i) {
        return (
          '<div class="list-row">' +
            '<span class="lead">' + U.icon(i.icon) + '</span>' +
            '<span class="body"><b>' + U.esc(i.title) + '</b><span>' + U.esc(i.sub) + '</span></span>' +
            '<span class="tail"><a class="btn btn-secondary btn-sm" href="' + U.esc(i.href) + '"' +
              (i.blank ? ' target="_blank" rel="noopener"' : '') + '>' + U.esc(i.action) + '</a></span>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderAbout(data) {
    var user = TVAuth.getUser();
    var live = data.houses.filter(function (h) { return !h.archived_at; }).length;
    var rows = [
      ['App version', U.esc(cfg.APP_VERSION || '—')],
      ['Signed in as', U.esc((user && user.email) || '—')],
      ['Properties', U.esc(String(live))],
      ['Privacy', '<a class="link" href="privacy.html">Privacy policy</a>'],
      ['Terms', '<a class="link" href="terms.html">Terms of service</a>'],
      ['Refunds', '<a class="link" href="refund.html">Refund policy</a>'],
    ];
    document.getElementById('aboutList').innerHTML = rows
      .map(function (r) {
        return '<div class="dl-row"><dt>' + U.esc(r[0]) + '</dt><dd>' + r[1] + '</dd></div>';
      })
      .join('');
  }

  document.getElementById('inquiryForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target;
    var slot = document.getElementById('formSlot');
    slot.innerHTML = '';

    var values = U.readForm(form, FIELDS);
    if (!U.validate(form, FIELDS, values)) return;

    U.busy(document.getElementById('sendBtn'), 'Sending…', function () {
      return TVData.addInquiry(values)
        .then(function () {
          form.reset();
          document.getElementById('inquiryFields').innerHTML = FIELDS.map(U.fieldMarkup).join('');
          U.tvOk('Message sent. We will reply within two working days.', 'Thank you');
        })
        .catch(function (err) {
          TVAlert.error(slot, {
            label: 'Could not send',
            message: TVActions.errorInfo(err).message,
            onRetry: function () {
              return TVData.addInquiry(values);
            },
            onDismiss: false,
          });
        });
    });
  });

  TVPage.boot({ render: render });
})();
