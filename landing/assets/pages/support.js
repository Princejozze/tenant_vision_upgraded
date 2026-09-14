/* Help & Support — ported from the legacy support_screen.dart.
   The inquiry form now actually records the message (public.support_inquiries)
   instead of only opening the user's mail client and losing it. */
(function () {
  'use strict';

  var U = window.TVUI;
  var cfg = window.TV_CONFIG;

  var FAQ = [
    ['How does Tenant Vision work out what a tenant owes?',
     'Rent is charged from the tenancy start date, one month at a time, on the ' +
     'due day you set. Everything you record as paid is subtracted. The balance ' +
     'is the difference, and it never goes below zero — paying ahead is not a debt.'],
    ['Why does a tenant show as overdue on the day rent is due?',
     'A month becomes payable on its due day, not the day after. If rent falls ' +
     'due on the 1st, the 1st is the day it is owed. Record the payment and the ' +
     'balance clears immediately.'],
    ['Can I change a tenancy start date later?',
     'Yes — open the tenant and edit it. Be aware it changes how much rent has ' +
     'been billed to date, so balances will move.'],
    ['What happens to a tenant when I vacate them?',
     'They keep their full payment history and stay searchable, but they release ' +
     'the room so you can let it again. Any balance they still owe stays on record.'],
    ['How do rent reminders get sent?',
     'Tenant Vision opens WhatsApp, your SMS app or your mail app with the ' +
     'message and the tenant’s own balance already filled in. Nothing is sent ' +
     'without you pressing send, and there is no SMS bundle to buy.'],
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
    var items = [
      { icon: 'mail', title: 'Email', sub: cfg.SUPPORT_EMAIL,
        href: 'mailto:' + cfg.SUPPORT_EMAIL, action: 'Email us' },
      { icon: 'chat', title: 'WhatsApp', sub: '+255 658 599 929',
        href: 'https://wa.me/' + cfg.SUPPORT_WHATSAPP, action: 'Message us', blank: true },
      { icon: 'phone', title: 'Phone', sub: '+255 658 599 929',
        href: 'tel:+255658599929', action: 'Call us' },
    ];

    document.getElementById('contactList').innerHTML = items
      .map(function (i) {
        return (
          '<div class="list-row">' +
            '<span class="lead">' + U.icon(i.icon) + '</span>' +
            '<span class="body"><b>' + U.esc(i.title) + '</b><span>' + U.esc(i.sub) + '</span></span>' +
            '<span class="tail"><a class="btn btn-secondary btn-sm" href="' + i.href + '"' +
              (i.blank ? ' target="_blank" rel="noopener"' : '') + '>' + U.esc(i.action) + '</a></span>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderAbout(data) {
    var user = TVAuth.getUser();
    var rows = [
      ['App version', cfg.APP_VERSION],
      ['Signed in as', (user && user.email) || '—'],
      ['Properties', String(data.houses.length)],
      ['Privacy', '<a class="link" href="#privacy">Privacy policy</a>'],
      ['Terms', '<a class="link" href="#terms">Terms of service</a>'],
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
            message: TVPage.friendly(err).message,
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
